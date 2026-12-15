"""Advance the model with a wall-clock pace, without dropping ticks under load."""
import asyncio
from collections import Counter, deque
from contextlib import asynccontextmanager
import logging
import os
from pathlib import Path
import time
from zlib import crc32

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from lab import config as c
from lab import flow
from lab.producer import Producer
from lab.services import DIRECTORY
from lab.tracer import Tracer
from lab.wire import call


class Panel:
    def __init__(self):
        self.epoch = 0
        self.flows = {}
        self.task = None
        self.lock = asyncio.Lock()

    async def rpc(self, service, op, **fields):
        reply = await call(DIRECTORY, service, op, timeout=30, epoch=self.epoch, **fields)
        if reply["epoch"] != self.epoch or "error" in reply:
            raise RuntimeError(f"{service}: {reply}")
        return reply

    async def reset(self, settings, preset):
        self.epoch += 1
        self.settings, self.preset = settings, preset
        self.history, self.summary = [], {}
        self.error = None
        self.lag = 0
        self.tracer = Tracer(settings)
        run = flow.Run(self.tracer, preset)
        self.flows.pop(run.id, None)
        self.flows[run.id] = run
        self.flow_run = run
        results = await asyncio.gather(*(self.rpc(service, "reset", settings=settings)
                                         for service in c.SERVICES), return_exceptions=True)
        failures = [f"{service}: {result or type(result).__name__}"
                    for service, result in zip(c.SERVICES, results) if isinstance(result, Exception)]
        if failures:
            self.error = "Reset failed · " + ", ".join(failures)
            raise RuntimeError(self.error)

    async def run(self, pace):
        producer = Producer(self.settings)
        previous = deque(maxlen=20)
        working = Counter()
        assigned = Counter()
        peak_lag = [0] * self.settings["partitions"]
        peak_age = [0] * self.settings["partitions"]
        rate_applied = 0
        hot_partition = crc32(str(c.HOT_STORE).encode()) % self.settings["partitions"]
        tracer = self.tracer
        start = time.monotonic()
        try:
            for tick in range(c.END):
                target = start + tick * c.TICK
                if pace:
                    await asyncio.sleep(max(0, target - time.monotonic()))
                arrivals = producer.step(tick)
                broker = await self.rpc("broker", "step", tick=tick, arrivals=arrivals)
                jobs = broker["jobs"]
                workers = list(map(int, jobs))
                results = await asyncio.gather(*(self.rpc(c.WORKERS[int(worker)], "work", tick=tick, **job)
                                                 for worker, job in jobs.items()))
                # Rotate the tie-break for completions with the same timestamp.
                # The model must not depend on Unix socket or scheduler arrival order.
                order = sorted(range(len(jobs)), key=lambda i: (workers[i] - tick) % len(c.WORKERS))
                events = [event for i in order for event in results[i]["events"]]
                sink = await self.rpc("sink", "apply", events=events)
                stats = await self.rpc("broker", "finish", tick=tick,
                                       progress=[(worker, result["done"])
                                                 for worker, result in zip(workers, results)])
                # Wall lag is the model step alone: read the clock before the synchronous trace work.
                modelled = time.monotonic()
                tracer.tick(tick, arrivals, broker, workers, results, order, stats)
                if pace:
                    self.lag = max(self.lag, modelled - target - c.TICK)
                if c.TRIGGER <= tick < c.INPUT_END:
                    rate_applied += len(events)
                working.update(map(int, jobs))
                assigned.update(set(owner for owner in stats["owners"] if owner is not None))
                previous.append((len(arrivals), len(events)))
                age = [round(value * c.TICK, 2) for value in stats["oldest"]]
                peak_lag = list(map(max, zip(peak_lag, stats["lag"])))
                peak_age = list(map(max, zip(peak_age, age)))
                if tick % 4 == 0 or tick == c.END - 1:
                    produce, process = map(sum, zip(*previous))
                    self.history.append(dict(t=round(tick * c.TICK, 2), lag=stats["lag"], oldest=max(age),
                                             produced=produce, processed=process, lost=stats["lost"],
                                             duplicates=sink["duplicates"], rebalances=stats["rebalances"],
                                             paused=round(sum(stats["paused"]) * c.TICK, 2),
                                             out_of_order=sink["out_of_order"].get(str(c.HOT_STORE), 0)))
                self.summary = dict(t=round(tick * c.TICK, 2), produced=producer.total,
                                    hot_produced=producer.by_store[c.HOT_STORE], hot_partition=hot_partition,
                                    peak_lag=peak_lag, peak_age=peak_age, lag=stats["lag"], oldest=age,
                                    owners=stats["owners"], touched=stats["touched"], lost=stats["lost"],
                                    crash_at=stats["crash_at"], rebalances=stats["rebalances"],
                                    evictions=stats["evictions"], commits=stats["commits"],
                                    paused=[round(value * c.TICK, 2) for value in stats["paused"]],
                                    applied_rate=round(rate_applied / (max(1, min(tick + 1, c.INPUT_END)
                                                                             - c.TRIGGER) * c.TICK), 1),
                                    utilization={i: round(100 * working[i] / (tick + 1))
                                                 for i in assigned.keys() | set(range(self.settings["consumers"]))},
                                    **{key: sink[key] for key in ("applied", "duplicates", "replayed",
                                                                  "dedupe_ids", "out_of_order", "store_count")})
        except Exception as exc:
            logging.exception("Experiment stopped")
            self.error = str(exc) or type(exc).__name__
        finally:
            self.flow_run.done = True

    def state(self):
        tick = self.summary.get("crash_at")
        if tick is None:
            tick = c.TRIGGER
        return dict(epoch=self.epoch, settings=self.settings, preset=self.preset, error=self.error,
                    running=self.running, history=self.history, summary=self.summary,
                    wall_lag=round(self.lag, 3), duration=c.END * c.TICK, input_end=c.INPUT_END * c.TICK,
                    trigger=round(tick * c.TICK, 2) if self.settings["trigger"] != "none" else None,
                    leave=c.LEAVE * c.TICK if self.settings["trigger"] == "join" else None,
                    presets={key: c.DEFAULTS | options for key, options in c.PRESETS.items()},
                    limits=c.LIMITS, choices=c.CHOICES, load=list(os.getloadavg()))

    @property
    def running(self):
        return bool(self.task and not self.task.done())


panel = Panel()


@asynccontextmanager
async def lifespan(app):
    async with asyncio.timeout(45):
        for service in c.SERVICES:
            while True:
                try:
                    await call(DIRECTORY, service, "ping")
                    break
                except OSError:
                    await asyncio.sleep(.05)
        await panel.reset(c.DEFAULTS, None)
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


@app.get("/panel.js")
async def script():
    return FileResponse(Path(__file__).with_name("panel.js"), media_type="text/javascript")


@app.get("/trace")
def trace_page():
    return FileResponse(GUIDE / "flow" / "trace.html")


@app.get("/flow/recording.json")
def flow_recording():
    return FileResponse(flow.RECORDING, media_type="application/json")


@app.get("/api/flow")
async def flow_document(run: str | None = None):
    # Built on the event loop thread, so it never reads a run while the model appends to it.
    document = flow.live_document(dict(panel.flows))
    if run:
        document["runs"] = [item for item in document["runs"] if item["id"] == run]
    return document


@app.get("/api/state")
async def state():
    return panel.state()


@app.post("/api/run")
async def run(body: dict):
    async with panel.lock:
        if type(body.get("epoch")) is not int or body["epoch"] != panel.epoch:
            raise HTTPException(409, "Stale controls")
        if panel.running:
            raise HTTPException(409, "Experiment already running")
        preset = body.get("preset")
        settings = body.get("settings", {})
        pace = body.get("pace", True)
        if type(pace) is not bool or not isinstance(settings, dict):
            raise HTTPException(422, "Invalid settings or pace")
        if preset is not None:
            if not isinstance(preset, str) or preset not in c.PRESETS or settings:
                raise HTTPException(422, "Invalid preset")
            settings = c.PRESETS[preset]
        try:
            settings = c.validate(settings)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        try:
            await panel.reset(settings, preset)
        except RuntimeError as exc:
            raise HTTPException(503, str(exc)) from exc
        panel.task = asyncio.create_task(panel.run(pace))
        return panel.state()
