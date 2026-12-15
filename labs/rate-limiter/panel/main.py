"""Run a fixed synthetic workload and expose the panel and its measurements."""
import asyncio
from collections import Counter, defaultdict
from contextlib import asynccontextmanager
import json
import logging
import math
from pathlib import Path
import time
import uuid

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from lab import config as c
from lab import flow
from lab.services import DIRECTORY
from lab.wire import call

RECORDING = Path(__file__).resolve().parents[1] / "flow" / "flow.json"


def quantile(values, fraction):
    if not values:
        return None
    return round(sorted(values)[math.ceil(len(values) * fraction) - 1], 1)


def workload(event):
    # Integer milliseconds keep window boundaries and 100 ms bins unambiguous.
    arrivals = [(tick, "ordinary", f"ordinary-{key}")
                for tick in range(40, c.DURATION * 1000, 250) for key in range(8)]
    if event == "boundary":
        bot = [(1930, 24), (2030, 24)]
        arrivals += [(2650, "app", "app")] * c.BURST
    elif event == "batch":
        bot = [(2050, 48)]
    else:
        bot = [(2000 + i * 1000 // 240, 1) for i in range((c.DURATION - c.TRIGGER) * 240)]
    arrivals += [(tick, "bot", "bot") for tick, count in bot for _ in range(count)]
    return sorted(arrivals)


def summarize(rows):
    totals = {}
    for kind in c.KINDS:
        cohort = [r for r in rows if r["kind"] == kind]
        ms = [r["ms"] for r in cohort]
        totals[kind] = dict(admitted=sum(r["status"] in (200, 503) for r in cohort),
                            rejected=sum(r["status"] == 429 for r in cohort),
                            errors=sum(r["status"] == 503 for r in cohort),
                            p50=quantile(ms, .50), p99=quantile(ms, .99))
    return totals


class Panel:
    def __init__(self):
        self.lock = asyncio.Lock()
        self.task = None
        self.flow_runs = {}
        self.current_flow = None
        self.recording = {}

    async def rpc(self, name, op, **values):
        result = await call(DIRECTORY, name, op, epoch=self.epoch, **values)
        if result.get("stale"):
            raise RuntimeError(f"Unexpected epoch at {name}")
        return result

    async def reset(self, settings):
        self.epoch = uuid.uuid4().hex
        self.settings = settings
        self.history, self.rows = [], []
        self.error = None
        results = await asyncio.gather(
            *(self.rpc(name, "reset", settings=settings) for name in c.SERVICES),
            return_exceptions=True,
        )
        for name, result in zip(c.SERVICES, results):
            if isinstance(result, BaseException) or result.get("epoch") != self.epoch:
                raise RuntimeError(f"{name} did not acknowledge reset: {result}")

    async def request(self, serial, arrival, kind, key, gateway, traced):
        current = self.current_flow
        current.sent += 1
        send = None
        fields = {}
        if traced:
            fields["trace_start"] = current.start
            send = flow.event(current.start, "send", "clients", to=flow.GATEWAY,
                              via=f"gateway-{gateway + 1}", data={"gateway": gateway + 1})
        start = time.monotonic()
        reply = await self.rpc(f"gateway{gateway}", "request", key=key, arrival=arrival, **fields)
        ms = (time.monotonic() - start) * 1000
        current.reply(serial, arrival, kind, gateway, reply, send)
        reply.pop("trace", None)
        self.rows.append(reply | dict(t=arrival, kind=kind, ms=ms))

    async def measure(self, elapsed):
        names = ("backend", "store")
        if self.settings["scope"] == "local" or self.settings["fallback"] == "local":
            names += c.SERVICES[2:]
        backend, store, *gateways = await asyncio.gather(
            *(self.rpc(name, "sample", arrival=elapsed) for name in names))
        self.current_flow.sample(elapsed, backend, store, gateways)
        return backend, store, gateways

    async def sample(self, elapsed, previous):
        backend, store, gateways = await self.measure(elapsed)
        last_t, last_ops = previous
        rate = (store["ops"] - last_ops) / max(elapsed - last_t, .001)
        self.history.append(dict(active=backend["active"], queue=backend["queue"],
                                 t=elapsed, ops=round(rate, 1),
                                 state=store["state"] + sum(g["state"] for g in gateways)))
        return elapsed, store["ops"]

    async def traffic(self):
        start = time.monotonic()
        self.current_flow.start = start
        event = self.settings["event"]
        arrivals = workload(event)
        traced = flow.trace_serials(arrivals, event)
        available = iter(enumerate(arrivals))
        pending = next(available, None)
        jobs = set()
        next_sample = 0
        previous = (0, 0)
        fired = False
        try:
            while pending is not None or jobs or next_sample < c.DURATION:
                elapsed = time.monotonic() - start
                if not fired and elapsed >= c.TRIGGER:
                    if event in ("slow", "down"):
                        await self.rpc("store", "fault", fault=event)
                    fired = True
                while pending is not None and pending[1][0] <= elapsed * 1000:
                    serial, (tick, kind, key) = pending
                    jobs.add(asyncio.create_task(
                        self.request(serial, tick / 1000, kind, key, serial % c.GATEWAYS, serial in traced)
                    ))
                    pending = next(available, None)
                # Let launched requests reach the backend before sampling its queue.
                if elapsed >= next_sample:
                    previous = await self.sample(time.monotonic() - start, previous)
                    next_sample = elapsed + .05
                done = {job for job in jobs if job.done()}
                jobs.difference_update(done)
                for job in done:
                    job.result()
                await asyncio.sleep(.004)
            # Capture final counters after every reply without changing the existing panel history.
            await self.measure(time.monotonic() - start)
            run = self.current_flow.run
            self.flow_runs[run["id"]] = run
        except Exception as exc:
            logging.exception("Experiment failed")
            self.error = str(exc) or type(exc).__name__
        finally:
            for job in jobs:
                job.cancel()
            await asyncio.gather(*jobs, return_exceptions=True)

    def flow_state(self):
        runs = {run["id"]: run for run in self.recording.get("runs", [])}
        runs.update(self.flow_runs)
        active = None
        if self.task and not self.task.done() and not self.error:
            run = self.current_flow.run
            active = run["id"]
            now = run["samples"][-1]["t"] if run["samples"] else 0
            runs[active] = dict(run, live=True, now=now)
        return flow.document(list(runs.values()), source="panel",
                             recorded=self.recording.get("recorded"), active=active)

    def state(self):
        # The boundary pair spans the trigger. Compare its bot traffic together.
        event = self.settings["event"]
        begin = 1.9 if event == "boundary" else c.TRIGGER
        before = [r for r in self.rows if r["t"] < begin]
        after = [r for r in self.rows if r["t"] >= begin]
        windows = Counter(int(r["t"]) for r in after if r["kind"] == "bot" and r["status"] != 429)
        grouped = defaultdict(list)
        for row in self.rows:
            grouped[int(round(row["t"] * 1000)) // 100].append(row)
        bins = {}
        cumulative = 0
        bot_admitted = {}
        rolling = []
        for slot in range(c.DURATION * 10):
            rows = grouped.get(slot)
            if rows:
                values = summarize(rows)
                excess = max(0, cumulative + values["bot"]["admitted"] - c.LIMIT) - max(0, cumulative - c.LIMIT)
                cumulative += values["bot"]["admitted"]
                bot_admitted[slot] = values["bot"]["admitted"]
                bins[slot] = dict(cohorts=values, over=excess,
                                  decision=quantile([r["decision"] for r in rows], .99))
            # Bot admissions in the trailing second (this bin and the nine before it),
            # so a burst across a window boundary shows up as one number.
            rolling.append(sum(bot_admitted.get(s, 0) for s in range(slot - 9, slot + 1)))
            if slot % 10 == 9:
                cumulative = 0
        return dict(running=bool(self.task and not self.task.done()), error=self.error,
                    epoch=self.epoch, settings=self.settings, limit=c.LIMIT, trigger=c.TRIGGER,
                    duration=c.DURATION, capacity=c.SLOTS, history=self.history, bins=bins,
                    before=summarize(before), after=summarize(after),
                    decision=quantile([r["decision"] for r in after], .99),
                    over=sum(max(0, count - c.LIMIT) for count in windows.values()),
                    rolling=rolling, peak_rolling=max(rolling, default=0),
                    peak_state=max((p["state"] for p in self.history), default=0),
                    queue=max((p["queue"] for p in self.history), default=0),
                    degraded=sum(r["degraded"] for r in after))


panel = Panel()


@asynccontextmanager
async def lifespan(app):
    if RECORDING.exists():
        panel.recording = json.loads(RECORDING.read_text(encoding="utf-8"))
    async with asyncio.timeout(15):
        for name in c.SERVICES:
            while True:
                try:
                    await call(DIRECTORY, name, "ping")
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
    return FileResponse(RECORDING, media_type="application/json")


@app.get("/api/flow")
async def lab_flow():
    return JSONResponse(panel.flow_state())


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
        settings = c.settings(c.PRESETS[payload["preset"]] if "preset" in payload else payload.get("settings", {}))
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(422, f"Invalid settings: {exc}") from exc

    async with panel.lock:
        try:
            await panel.reset(settings)
        except Exception as exc:
            logging.exception("Reset failed")
            panel.error = f"Reset failed: {exc}"
            raise HTTPException(503, panel.error) from exc
        if action == "run":
            panel.current_flow = flow.FlowRun(payload.get("preset"), settings)
            panel.task = asyncio.create_task(panel.traffic())
        return panel.state()


@app.get("/api/demo")
async def demo():
    """A single ordinary request, through the same gateway and HTTP status mapping."""
    async with panel.lock:
        if panel.error or (panel.task and not panel.task.done()):
            raise HTTPException(409, "Demo requests require an idle panel")
        result = await panel.rpc("gateway0", "request", key="demo", arrival=c.DURATION)
    headers = {"Retry-After": str(result["retry_after"])} if result["status"] == 429 else {}
    return JSONResponse({"status": result["status"]}, status_code=result["status"], headers=headers)
