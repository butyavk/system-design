"""Run reproducible traffic against isolated service processes."""

import asyncio
from contextlib import asynccontextmanager, suppress
import json
from pathlib import Path
import shutil
import sys
import tempfile
import time
from uuid import uuid4

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from lab.api import request_status
from lab.config import CAPACITY, PRESETS, SERVICE_TIME, configure
from lab.flow_trace import watched
from lab.wire import Disconnected, call
from panel import flow

CHART_KEYS = ("depth", "outstanding", "oldest", "p50", "p99", "throughput", "capacity", "errors",
              "rejected", "expired", "retries", "dlq", "duplicates")
DURATIONS = {"load": 10, "saturation": 5, "poison": 3, "mixed": 3, "slow": 1.2, "crash": 3}


class Experiment:
    def __init__(self, config, preset):
        self.config = config
        self.preset = preset
        self.directory = Path(tempfile.mkdtemp(prefix="queues-", dir="/tmp"))
        self.processes = []
        self.task = None
        self.status = "starting"
        self.error = ""
        self.history = []
        self.stats = {}
        self.offered = {}
        self.trigger = None
        self.redriven = False
        self.crashes = 0
        self.flow = flow.Run(preset, config)

    async def rpc(self, service, op, **fields):
        return await call(self.directory, service, op, **fields)

    async def spawn(self, name):
        process = await asyncio.create_subprocess_exec(
            sys.executable, "-m", "lab.services", str(self.directory), name)
        self.processes.append((name, process))
        return process

    async def start(self):
        (self.directory / "config.json").write_text(json.dumps(self.config))
        async with asyncio.timeout(8):
            for name in ("broker", "renderer", "api"):
                process = await self.spawn(name)
                while True:
                    if process.returncode is not None:
                        raise RuntimeError(f"{name} exited ({process.returncode})")
                    try:
                        if name == "api":
                            if await request_status(self.directory) != 204:
                                raise RuntimeError("API health check failed")
                        else:
                            await self.rpc(name, "ping")
                        break
                    except (FileNotFoundError, ConnectionRefusedError):
                        await asyncio.sleep(.02)
            for _ in range(self.config["workers"]):
                await self.spawn("worker")
        self.trigger = time.monotonic() + .60
        self.flow.start = self.trigger
        self.task = asyncio.create_task(self.run())

    async def stop(self):
        if self.task:
            self.task.cancel()
            with suppress(asyncio.CancelledError):
                await self.task
        for _, process in self.processes:
            if process.returncode is None:
                with suppress(ProcessLookupError):
                    process.kill()
        await asyncio.wait_for(asyncio.gather(*(p.wait() for _, p in self.processes)), 4)
        shutil.rmtree(self.directory)

    async def submit(self, job, *, kind="normal", group="A"):
        if watched(job):
            self.flow.sent[job] = time.monotonic()
        code = await request_status(self.directory, dict(job=job, kind=kind, group=group))
        if code not in (202, 429):
            raise RuntimeError(f"Unexpected API status: {code}")

    async def traffic(self):
        await asyncio.sleep(max(0, self.trigger - time.monotonic()))
        scenario = self.config["scenario"]
        if scenario in ("load", "saturation"):
            rate = 42 if scenario == "load" else 48
            for offset in range(rate * 5):
                await asyncio.sleep(max(0, self.trigger + offset / rate - time.monotonic()))
                await self.submit(offset + 1, group=str(offset % 12))
        elif scenario == "poison":
            await self.submit(1, kind="poison")
            for job in range(2, 18):
                await self.submit(job, group="A" if job <= 9 else "B")
        elif scenario == "mixed":
            await self.submit(1, kind="poison")
            await self.submit(2, kind="transient", group="B")
        else:
            await self.submit(1, kind=scenario)

    async def sample(self):
        crashes = 0
        for name, process in self.processes:
            code = process.returncode
            if code == 42 and name == "worker" and self.config["scenario"] == "crash":
                crashes += 1
            elif code is not None:
                raise RuntimeError(f"{name} exited ({code})")
        self.crashes = crashes
        broker, renderer = await asyncio.gather(self.rpc("broker", "stats"), self.rpc("renderer", "stats"))
        self.stats = broker | renderer | {"capacity": round(CAPACITY / SERVICE_TIME), "crashes": crashes}
        t = time.monotonic() - self.trigger
        self.history.append(dict(t=round(t, 3), **{key: self.stats[key] for key in CHART_KEYS}))
        if not self.offered and t >= 5 and self.config["scenario"] in ("load", "saturation"):
            self.offered = {key: self.stats[key] for key in (*CHART_KEYS, "completed", "accepted")}

    async def run(self, redrive=False):
        self.status = "running"
        self.flow.live = True
        sampler = asyncio.create_task(self.record_samples())
        try:
            async with asyncio.TaskGroup() as group:
                if not redrive:
                    group.create_task(self.traffic())
                finish = (time.monotonic() + 1.8 if redrive
                          else self.trigger + DURATIONS[self.config["scenario"]])
                while time.monotonic() < finish:
                    await self.sample()
                    await asyncio.sleep(.12)
            await self.rpc("broker", "pause")
            await self.sample()
            await self.stop_recording(sampler)
            await self.sample_flow()
            self.flow.totals["p99_ms"] = round(self.stats["p99"] * 1000)
            self.status = "complete"
        except Exception as exc:
            self.error = repr(exc)
            self.status = "failed"
        finally:
            await self.stop_recording(sampler)
            self.flow.live = False

    async def stop_recording(self, sampler):
        sampler.cancel()
        with suppress(asyncio.CancelledError):
            await sampler

    async def record_samples(self):
        await self.sample_flow()
        await asyncio.sleep(max(0, self.trigger - time.monotonic()))
        while True:
            await asyncio.sleep(flow.SAMPLE_INTERVAL)
            await self.sample_flow()

    async def sample_flow(self):
        try:
            broker, renderer = await asyncio.gather(self.rpc("broker", "flow"), self.rpc("renderer", "stats"))
        except (Disconnected, OSError, TimeoutError):
            return  # A telemetry read can be retried at the next sample.
        self.flow.jobs = broker.pop("jobs")
        self.flow.observe(time.monotonic(), broker, renderer, self.crashes)

    def snapshot(self):
        stats = {key: value for key, value in self.stats.items() if key not in ("outcomes", "attempts")}
        outcomes = self.stats.get("outcomes", {})
        attempts = self.stats.get("attempts", {})
        scenario = self.config["scenario"]
        # Show a late accepted job for the overload experiment and the affected job for each fault.
        job = 1
        if scenario in ("load", "saturation") and outcomes:
            job = max(outcomes, key=lambda key: outcomes[key]["seconds"])
        example = dict(job=job, attempts=attempts.get(str(job), 0), **outcomes.get(str(job), {}))
        return dict(state=self.status, error=self.error, preset=self.preset, config=self.config,
                    history=self.history, summary=stats, offered=self.offered, example=example,
                    outcomes=outcomes, attempts=attempts, redriven=self.redriven)


current = None
flow_runs = {}
epoch = uuid4().hex
lock = asyncio.Lock()


@asynccontextmanager
async def lifespan(app):
    try:
        yield
    finally:
        if current:
            await current.stop()


app = FastAPI(lifespan=lifespan)
GUIDE = Path(__file__).resolve().parents[2] / "guide"
app.mount("/guide", StaticFiles(directory=GUIDE), name="guide")


@app.get("/")
async def index():
    return FileResponse(Path(__file__).with_name("index.html"))


@app.get("/api/state")
async def state():
    if lock.locked():
        return dict(epoch=epoch, state="starting")
    return snapshot()


@app.get("/trace")
def trace_page():
    return FileResponse(GUIDE / "flow" / "trace.html")


@app.get("/flow/recording.json")
def flow_recording():
    return FileResponse(flow.RECORDING, media_type="application/json")


@app.get("/api/flow")
async def flow_document(run: str | None = None):
    return flow.live_document(flow_runs, time.monotonic(), run)


def snapshot():
    return dict(epoch=epoch, **(current.snapshot() if current else dict(state="idle")))


@app.post("/api/control")
async def control(body: dict):
    global current, epoch
    action, preset, overrides = body.get("action"), body.get("preset"), body.get("settings", {})
    if action not in ("run", "reset", "redrive") or not isinstance(overrides, dict):
        raise HTTPException(422, "Invalid control")
    if preset is not None and (not isinstance(preset, str) or preset not in PRESETS):
        raise HTTPException(422, "Unknown preset")
    if preset is not None and overrides:
        raise HTTPException(422, "Choose a preset or custom settings")
    try:
        config = configure(preset, overrides)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc

    if lock.locked() or body.get("epoch") != epoch:
        raise HTTPException(409, "Experiment changed. Refresh before retrying.")
    async with lock:
        if action != "reset" and current and current.status in ("starting", "running"):
            raise HTTPException(409, "An experiment is already running.")
        if action == "redrive" and (
            not current or current.status != "complete" or not current.stats.get("dlq")
        ):
            raise HTTPException(409, "No completed run with dead letters to redrive.")
        epoch = uuid4().hex
        try:
            if action == "redrive":
                await current.rpc("broker", "redrive")
                current.redriven = True
                current.status = "running"
                current.task = asyncio.create_task(current.run(redrive=True))
            else:
                if current:
                    await current.stop()
                    current = None
                if action == "run":
                    current = Experiment(config, preset)
                    await current.start()
                    flow_runs[current.flow.id] = current.flow
        except Exception as exc:
            if current:
                current.status = "failed"
                current.error = str(exc)
            raise HTTPException(500, f"Could not {action}: {exc}") from exc
        return snapshot()
