"""Control panel: seeded load generator, autoscaler and measurements for one run at a time."""
import asyncio
from collections import deque
from contextlib import asynccontextmanager
import json
import logging
from pathlib import Path
import random
import time
import uuid

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from lab import config as c
from lab import flow
from lab.wire import request

RECORDING = Path(__file__).resolve().parents[1] / "flow" / "flow.json"


def arrivals(cfg):
    """Seeded Poisson arrivals. Runs with the same rate share the same schedule."""
    rng = random.Random(c.SEED)
    t, result = 0.0, []
    end = c.duration_ms(cfg)
    while True:
        t += rng.expovariate(c.rate_at(cfg, t) / 1000)
        if t >= end:
            return result
        result.append(t)


async def call(service, path, body, timeout=2.0):
    status, reply = await request(service, "POST", path, body, timeout=timeout)
    if status == 409 and reply.get("error") == "old epoch":
        raise RuntimeError(f"{service} has another epoch")
    return status, reply


class Panel:
    def __init__(self):
        self.lock = asyncio.Lock()
        self.task = None
        self.current = None
        self.preset = None
        self.flow_runs = {}
        self.finished = {}      # completed FlowRun objects, to pick the same requests in runs with the same arrivals
        self.recording = {}
        self.error = None
        self.epoch = None
        self.settings = dict(c.DEFAULTS)

    async def reset(self, settings, preset=None):
        if self.task and not self.task.done():
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
        self.epoch = uuid.uuid4().hex
        self.settings = settings
        self.preset = preset
        self.error = None
        # Traffic starts a moment later, after every process has its new clock.
        self.start = time.monotonic() + .3
        body = dict(epoch=self.epoch, start=self.start, algorithm=settings["algorithm"])
        replies = await asyncio.gather(*(call(name, "/reset", body) for name in c.NAMES))
        replies.append(await call("balancer", "/reset", body))
        for name, (status, reply) in zip((*c.NAMES, "balancer"), replies):
            if status != 200 or reply.get("epoch") != self.epoch:
                raise RuntimeError(f"{name} did not acknowledge the reset")
        self.current = flow.FlowRun(preset, settings)

    def now_ms(self):
        return round((time.monotonic() - self.start) * 1000)

    async def client(self, run, serial, sent_t):
        run.send()
        try:
            status, reply = await request("balancer", "POST", "/request", dict(epoch=self.epoch),
                                          timeout=c.TIMEOUT_MS / 1000 + 1)
        except (OSError, TimeoutError, ValueError) as exc:
            logging.warning("Request %s failed at the client: %s", serial, exc)
            status, reply = 502, dict(events=[dict(t=self.now_ms(), type="no_reply", at="balancer",
                                                   to="clients", end=True)])
        if status == 409:
            return
        run.finish(serial, sent_t, status, reply)

    async def readings(self):
        replies = await asyncio.gather(
            *(request(name, "GET", "/stats", dict(epoch=self.epoch), timeout=1) for name in c.NAMES),
            request("balancer", "GET", "/stats", dict(epoch=self.epoch), timeout=1))
        if any(status != 200 for status, _ in replies):
            raise RuntimeError("A service did not return its readings")
        return [reply for _, reply in replies[:-1]], replies[-1][1]

    async def sampler(self, run, latest):
        while True:
            t = self.now_ms()
            backends, balancer = await self.readings()
            latest[:] = [t, backends]
            run.sample(t, backends, balancer, c.rate_at(self.settings, t))
            await asyncio.sleep(max(0, c.SAMPLE_MS / 1000 - (self.now_ms() - t) / 1000))

    async def autoscaler(self, run, latest):
        """Add a backend when the line stays long; remove one after a cooldown of low load.

        Three clocks, kept apart: when the line became long (breach), when it became short
        again (low load), and when the pool last changed size.
        """
        history = deque()                   # (t, busy %) over the last COOLDOWN_MS
        breach_since = low_since = last_out = last_change = None
        pool = None                         # backends in the balancer pool at the last tick
        tick = None
        while True:
            await asyncio.sleep(c.SCALE_EVERY_MS / 1000)
            now = self.now_ms()
            if tick is not None:
                run.tick_gap_ms = max(run.tick_gap_ms, now - tick)
            tick = now
            if not latest:
                continue
            t, backends = latest
            ready = [i for i, s in enumerate(backends, 1) if s["status"] == "ready"]
            warming = [i for i, s in enumerate(backends, 1) if s["status"] == "warming"]
            standby = [i for i, s in enumerate(backends, 1) if s["status"] == "standby"]
            if not ready:
                continue
            if pool is not None and tuple(ready) != pool:
                last_change = t     # the pool itself changed: a backend joined or left it
            pool = tuple(ready)
            waiting = sum(backends[i - 1]["waiting"] for i in ready) / len(ready)
            busy = 100 * sum(backends[i - 1]["busy"] for i in ready) / (c.SLOTS * len(ready))
            history.append((t, busy))
            while history and history[0][0] <= t - c.COOLDOWN_MS:
                history.popleft()
            if waiting >= c.SCALE_OUT_QUEUE:
                breach_since = t if breach_since is None else breach_since
                low_since = None
            else:
                breach_since = None
                low_since = t if low_since is None else low_since
            long_line = breach_since is not None and t - breach_since >= c.SCALE_OUT_FOR_MS
            settled = last_change is None or now - last_change >= c.COOLDOWN_MS
            quiet = (low_since is not None and t - low_since >= c.COOLDOWN_MS and settled
                     and sum(h[1] for h in history) / len(history) < c.SCALE_IN_BUSY)
            if long_line and standby and (last_out is None or now - last_out >= c.SCALE_OUT_STEP_MS):
                index = standby[0]
                status, reply = await call(f"backend{index}", "/boot", dict(epoch=self.epoch))
                if status == 200:
                    # The decision time is when the backend started booting, not the time of the reading.
                    at = reply["boot_ms"]
                    run.actions.append((at, "out", index))
                    last_out = at
            elif quiet and not warming and len(ready) > c.START:
                index = ready[-1]
                status, _ = await call("balancer", "/remove", dict(epoch=self.epoch, backend=index))
                if status == 200:
                    at = self.now_ms()
                    run.actions.append((at, "in", index))
                    run.low_since.append(low_since)
                    last_change = at

    async def traffic(self):
        run = self.current
        latest = []
        await asyncio.sleep(max(0, self.start - time.monotonic()))
        helpers = [asyncio.create_task(self.sampler(run, latest))]
        if self.settings["autoscale"]:
            helpers.append(asyncio.create_task(self.autoscaler(run, latest)))
        jobs = set()

        def check_helpers():
            # The sampler and the autoscaler run until cancelled. If one stopped, the run is broken.
            for helper in helpers:
                if helper.done():
                    raise RuntimeError("Readings or the autoscaler stopped") from helper.exception()

        try:
            for serial, when in enumerate(arrivals(self.settings)):
                due = self.start + when / 1000
                await asyncio.sleep(max(0, due - time.monotonic()))
                run.lag_ms = max(run.lag_ms, round((time.monotonic() - due) * 1000))
                check_helpers()
                job = asyncio.create_task(self.client(run, serial, round(when)))
                jobs.add(job)
                job.add_done_callback(jobs.discard)
            while jobs:
                await asyncio.gather(*list(jobs))
            await asyncio.sleep(c.SAMPLE_MS / 1000)
            check_helpers()
            for helper in helpers:
                helper.cancel()
            await asyncio.gather(*helpers, return_exceptions=True)
            backends, balancer = await self.readings()
            run.sample(self.now_ms(), backends, balancer, c.rate_at(self.settings, self.now_ms()))
            problem = run.incomplete()
            if problem:
                raise RuntimeError(problem)
            run.ended = True
            self.finished[run.id] = run
            # Runs with the same arrivals trace the same requests, so a request can be followed across them.
            for other in self.finished.values():
                if other.cfg["spike"] == run.cfg["spike"]:
                    self.flow_runs[other.id] = other.view(peers=self.finished.values())
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logging.exception("Experiment failed")
            self.error = str(exc) or type(exc).__name__
        finally:
            for task in (*helpers, *jobs):
                task.cancel()
            await asyncio.gather(*helpers, *jobs, return_exceptions=True)

    def flow_state(self, run_id=None):
        runs = {run["id"]: run for run in self.recording.get("runs", [])}
        runs.update(self.flow_runs)
        if self.task and not self.task.done() and not self.error and self.current:
            runs[self.current.id] = self.current.view(live=True)
        order = [*c.RECORDED, *(k for k in runs if k not in c.RECORDED)]
        selected = [runs[k] for k in order if k in runs and (run_id is None or k == run_id)]
        return flow.document(selected, source="panel", recorded=self.recording.get("recorded"))

    def state(self):
        run = self.current
        running = bool(self.task and not self.task.done())
        history = []
        if run:
            for s in run.samples:
                history.append(dict(
                    t=s["t"], p50=s["series"]["p50"], p99=s["series"]["p99"], errors=s["series"]["errors"],
                    ready=s["series"]["ready"], waiting=s["series"]["waiting"], rate=s["nodes"]["clients"]["rate"],
                    backends=[s["nodes"][f"backend-{i}"]["waiting"] for i in range(1, c.BACKENDS + 1)]))
        totals = run.totals() if run and run.records else {}
        return dict(running=running, error=self.error, epoch=self.epoch, preset=self.preset,
                    timing=run.timing() if run else None,
                    settings=self.settings, duration=run.duration if run else 0,
                    trigger=(c.RAMP_AT_MS if self.settings["spike"] else c.NEIGHBOUR_AT_MS),
                    history=history, totals=totals, finished=bool(run and run.ended),
                    actions=[dict(t=t, kind=kind, backend=i) for t, kind, i in (run.actions if run else [])],
                    limits=dict(timeout_ms=c.TIMEOUT_MS, scale_out_queue=c.SCALE_OUT_QUEUE, backends=c.BACKENDS))


panel = Panel()


@asynccontextmanager
async def lifespan(app):
    if RECORDING.exists():
        panel.recording = json.loads(RECORDING.read_text(encoding="utf-8"))
    async with asyncio.timeout(15):
        for name in c.SERVICES:
            while True:
                try:
                    await request(name, "GET", "/ping")
                    break
                except OSError:
                    await asyncio.sleep(.05)
        await panel.reset(c.DEFAULTS)
    yield
    if panel.task:
        panel.task.cancel()
        await asyncio.gather(panel.task, return_exceptions=True)


app = FastAPI(lifespan=lifespan)
GUIDE = Path(__file__).resolve().parents[2] / "guide"
app.mount("/guide", StaticFiles(directory=GUIDE), name="guide")


@app.get("/")
async def index():
    return FileResponse(Path(__file__).with_name("index.html"))


@app.get("/api/state")
async def state():
    if panel.lock.locked():
        return {"resetting": True}
    return panel.state()


@app.get("/trace")
def trace_page():
    return FileResponse(GUIDE / "flow" / "trace.html")


@app.get("/flow/recording.json")
def flow_recording():
    if not RECORDING.is_file():
        raise HTTPException(404, "Flow recording is unavailable")
    return FileResponse(RECORDING, media_type="application/json")


@app.get("/api/flow")
async def lab_flow(run: str | None = None):
    return JSONResponse(panel.flow_state(run))


@app.post("/api/control")
async def control(payload: dict):
    if panel.lock.locked() or (panel.task and not panel.task.done()):
        raise HTTPException(409, "An experiment is already running")
    action = payload.get("action")
    try:
        if action not in ("run", "reset") or payload.keys() - {"action", "preset", "settings"}:
            raise ValueError("Unknown action or field")
        if "preset" in payload and "settings" in payload:
            raise ValueError("Choose a preset or settings")
        preset = payload.get("preset")
        settings = c.settings(c.PRESETS[preset] if preset else payload.get("settings", {}))
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(422, f"Invalid settings: {exc}") from exc

    async with panel.lock:
        try:
            await panel.reset(settings, preset if action == "run" else None)
        except Exception as exc:
            logging.exception("Reset failed")
            panel.error = f"Reset failed: {exc}"
            raise HTTPException(503, panel.error) from exc
        if action == "run":
            panel.task = asyncio.create_task(panel.traffic())
        else:
            panel.current = None
        return panel.state()
