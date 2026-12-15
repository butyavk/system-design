"""Run isolated experiments and reconcile the independently sampled stores."""
import asyncio
from contextlib import asynccontextmanager
import json
import math
from pathlib import Path
import shutil
import sys
import tempfile
import time

from fastapi import Body, FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from lab import flow
from lab.config import AFTER, CHOICES, DEFAULTS, LEAD, PRESETS, RANGES, SERVICES, TICK, settings
from lab.wire import Disconnected, call


def percentile(sorted_values, quantile):
    return round(sorted_values[math.ceil(len(sorted_values) * quantile) - 1], 1) if sorted_values else 0


def reconcile(orders, broker, relay, shipping):
    source = {row["order_id"]: (row["version"], row["status"]) for row in orders.pop("orders")}
    projection = {row["order_id"]: (row["version"], row["status"]) for row in shipping["projection"]}
    deliveries = shipping["deliveries"]
    lag = sorted(row["lag_ms"] for row in deliveries if row["lag_ms"] is not None)
    waits = sorted(orders.pop("fault_write_waits"))
    shipment_counts = shipping["shipment_counts"]
    return dict(
        orders=len(source),
        projected=len(projection),
        missing=len(source.keys() - projection.keys()),
        phantom=len(projection.keys() - source.keys()),
        mismatch=sum(source.get(key) != projection.get(key) for key in source.keys() | projection.keys()),
        shipments=sum(row["count"] for row in shipment_counts),
        extra_shipments=sum(row["count"] - 1 for row in shipment_counts),
        write_wait99=percentile(waits, 0.99),
        delivered=len(deliveries),
        duplicates=sum(row["duplicate"] for row in deliveries),
        duplicate_applies=sum(row["duplicate"] and row["applied"] for row in deliveries),
        reversed=sum(row["regressed"] for row in deliveries),
        stale=sum(row["stale"] for row in deliveries),
        lag50=percentile(lag, 0.50),
        lag99=percentile(lag, 0.99),
        **orders, **broker, **relay, consumer_crashes=shipping["consumer_crashes"],
    )


TRACE_GRACE = 5        # seconds a finished run may spend fetching its notes when it is closed (one fetch: 2 s)


class Experiment:
    def __init__(self, config, preset=None):
        # Keep socket paths below the Unix limit even in a deep worktree.
        self.directory = Path(tempfile.mkdtemp(prefix="outbox-", dir="/tmp"))
        self.config = config
        self.preset = preset
        self.t0 = None
        self.trace = None
        # The flow's notes are kept apart from the experiment's own result: "off" when this run is not a
        # walkthrough run, "pending" until its notes are fetched, then "ready" or "failed".
        self.trace_state = "pending" if preset in flow.FLOW_PRESETS else "off"
        self.trace_error = ""
        self.processes = {}
        self.history = []
        self.task = None
        self.trigger = None
        self.state = "starting"
        self.error = ""

    @property
    def epoch(self):
        return self.directory.name

    async def rpc(self, service, op, **fields):
        return await call(self.directory, service, op, **fields)

    async def start(self):
        (self.directory / "settings.json").write_text(json.dumps(self.config))
        # The relay and consumer need the broker and order schema to be ready.
        for name in SERVICES:
            process = await asyncio.create_subprocess_exec(
                sys.executable, "-m", "lab.services", str(self.directory), name
            )
            self.processes[name] = process
            deadline = time.monotonic() + 5
            while True:
                try:
                    reply = await self.rpc(name, "ready", timeout=0.25)
                    if reply != {"epoch": self.epoch}:
                        raise RuntimeError(f"{name} confirmed the wrong epoch")
                    break
                except (OSError, Disconnected, TimeoutError):
                    if process.returncode is not None or time.monotonic() >= deadline:
                        raise RuntimeError(f"{name} did not confirm startup") from None
                    await asyncio.sleep(0.04)
        self.trigger = time.monotonic() + LEAD
        self.t0 = self.trigger - LEAD       # traffic starts here; the flow recording counts from it
        for name in SERVICES:
            if await self.rpc(name, "arm", trigger=self.trigger) != {"ok": True}:
                raise RuntimeError(f"{name} did not confirm the trigger")
        self.state = "running"
        self.task = asyncio.create_task(self.run())

    async def close(self):
        if self.task and not self.task.done() and self.state == "done":
            # The experiment has finished and only its notes are being fetched. Let that end, for a bounded
            # time, before the services stop: a quick Reset or next Run must not throw the finished run away.
            try:
                await asyncio.wait_for(asyncio.shield(self.task), TRACE_GRACE)
            except TimeoutError:
                pass
        if self.task and not self.task.done():
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
        if self.trace_state == "pending":
            self.trace_state = "failed"
            self.trace_error = "the experiment was closed before its notes were collected"
        for process in self.processes.values():
            if process.returncode is None:
                try:
                    process.terminate()
                except ProcessLookupError:
                    pass
        for name, process in self.processes.items():
            try:
                await asyncio.wait_for(process.wait(), 2)
            except TimeoutError as exc:
                raise RuntimeError(f"{name} did not confirm shutdown") from exc
        shutil.rmtree(self.directory)

    async def write(self, number, order_id, version, fault, paired=False):
        event = dict(id=number, order_id=order_id, version=version, fault=fault, paired=paired,
                     status="placed" if version == 1 else "ready", created=time.monotonic())
        try:
            await self.rpc("orders", "write", event=event, timeout=15)
        except Disconnected:
            if self.config["mode"] != "db-first" or not self.config["order_crash"]:
                raise

    async def traffic(self):
        async with asyncio.TaskGroup() as group:
            for number in range(1, 9):
                group.create_task(self.write(number, number, 1, False))
                await asyncio.sleep(TICK)
            await asyncio.sleep(max(0, self.trigger - time.monotonic()))
            if self.config["ordering"] != "single" and self.config["mode"] == "outbox":
                for index in range(12):
                    order_id = 9 + index
                    await self.write(9 + 2 * index, order_id, 1, True, paired=True)
                    await self.write(10 + 2 * index, order_id, 2, True, paired=True)
                    await asyncio.sleep(0.30)
            else:
                count = 24 if self.config["mode"] == "inside" else 36
                # Leave room for a relay pause/outage to build a visible queue.
                for number in range(9, 9 + count):
                    group.create_task(self.write(number, number, 1, True))
                    await asyncio.sleep(TICK)

    async def collect(self):
        """The step notes of every service, for the flow recording, and how many did not fit."""
        replies = await asyncio.gather(*(self.rpc(name, "trace") for name in SERVICES))
        return ({name: reply["events"] for name, reply in zip(SERVICES, replies)},
                sum(reply["dropped"] for reply in replies))

    async def keep_trace(self):
        """Fetch the notes of a finished walkthrough run. A failure here never changes the run's result."""
        try:
            trace, dropped = await self.collect()
            if dropped:
                raise RuntimeError(f"{dropped} notes did not fit in the services' trace limit")
        except Exception as exc:
            self.trace_state = "failed"
            self.trace_error = f"{type(exc).__name__}: {exc}"
            return
        self.trace = trace
        self.trace_state = "ready"
        finished[self.preset] = self

    def flow_run(self, live, trace=None):
        trace = trace or self.trace
        if self.preset not in flow.FLOW_PRESETS or not trace or self.t0 is None:
            return None
        end = self.trigger + (self.history[-1]["t"] if self.history else 0)
        if live:
            end = time.monotonic()
        return flow.build_run(trace, self.config, self.preset, self.t0, end, live=live)

    async def sample(self):
        for name, process in self.processes.items():
            if process.returncode is not None:
                raise RuntimeError(f"{name} exited with status {process.returncode}")
        snapshots = await asyncio.gather(*(self.rpc(name, "snapshot") for name in SERVICES))
        return dict(t=round(time.monotonic() - self.trigger, 2), **reconcile(*(
            snapshots[1], snapshots[0], snapshots[2], snapshots[3]
        )))

    async def run(self):
        traffic = asyncio.create_task(self.traffic())
        try:
            async with asyncio.timeout(20):
                while True:
                    sample = await self.sample()
                    self.history.append(sample)
                    if traffic.done():
                        traffic.result()
                        if (sample["t"] >= AFTER and not sample["backlog"]
                                and sample["acked"] == sample["published"]):
                            # Confirm after independently sampled stores have settled.
                            await asyncio.sleep(0.2)
                            self.history.append(await self.sample())
                            break
                    await asyncio.sleep(0.12)
            # The reconciliation decides how the experiment ended, whatever happens to its notes.
            self.state = "done"
        except Exception as exc:
            self.state = "error"
            self.error = f"{type(exc).__name__}: {exc}"
        finally:
            traffic.cancel()
            await asyncio.gather(traffic, return_exceptions=True)
        if self.state == "done" and self.trace_state == "pending":
            await self.keep_trace()


active = None
finished = {}       # walkthrough runs that completed in this panel, by preset
transition = asyncio.Lock()


@asynccontextmanager
async def lifespan(app):
    yield
    if active:
        await active.close()


app = FastAPI(lifespan=lifespan)
GUIDE = Path(__file__).resolve().parents[2] / "guide"
app.mount("/guide", StaticFiles(directory=GUIDE), name="guide")


@app.get("/")
def index():
    return FileResponse(Path(__file__).with_name("index.html"))


@app.get("/api/config")
def config():
    return dict(defaults=DEFAULTS, presets=PRESETS, ranges=RANGES, choices=CHOICES)


@app.get("/api/state")
def state():
    if not active:
        return dict(state="idle", history=[], config=DEFAULTS)
    return dict(state=active.state, error=active.error, epoch=active.epoch,
                history=active.history, config=active.config,
                trace=active.trace_state, trace_error=active.trace_error)


@app.post("/api/run")
async def run(request: dict = Body(...)):
    global active
    try:
        selected = settings(request.get("preset"), request.get("overrides", {}))
    except (TypeError, ValueError) as exc:
        raise HTTPException(422, str(exc)) from exc
    if transition.locked():
        raise HTTPException(409, "Another transition is in progress")
    async with transition:
        if active and active.state in ("running", "starting"):
            raise HTTPException(409, "An experiment is already running")
        try:
            if active:
                await active.close()
            # A run with edited switches is not a walkthrough run, so it never reaches the flow.
            custom = bool(request.get("overrides"))
            active = Experiment(selected, None if custom else request.get("preset"))
            await active.start()
        except Exception as exc:
            if active:
                active.state = "error"
                active.error = str(exc)
            raise HTTPException(503, str(exc)) from exc
        return {"epoch": active.epoch}


@app.post("/api/reset")
async def reset():
    global active
    if transition.locked():
        raise HTTPException(409, "Another transition is in progress")
    async with transition:
        if active:
            try:
                await active.close()
            except Exception as exc:
                active.state = "error"
                active.error = str(exc)
                raise HTTPException(503, str(exc)) from exc
            active = None
    return {"state": "idle"}


@app.get("/trace")
def trace_page():
    return FileResponse(GUIDE / "flow" / "trace.html")


@app.get("/flow/recording.json")
def flow_recording():
    return FileResponse(flow.RECORDING, media_type="application/json")


@app.get("/api/flow")
async def flow_document(run: str = None):
    """The flow of the walkthrough runs: recorded ones, replaced by those made in this panel."""
    # `active` can be reset or replaced while the notes are fetched, so work on one experiment and
    # look again afterwards. The partial notes are used for this answer only and are never stored.
    experiment = active
    partial = None
    if (experiment and experiment.state == "running" and experiment.preset in flow.FLOW_PRESETS
            and experiment.t0 is not None):
        try:
            partial, _ = await experiment.collect()
        except Exception:       # the services are being replaced; show what finished runs have
            pass
    # Nothing below awaits, so the runs are read from one consistent moment.
    runs = {}
    for preset, done in finished.items():
        built = done.flow_run(live=False)
        if built:
            runs[preset] = built
    if partial and experiment is active and experiment.state == "running":
        built = experiment.flow_run(live=True, trace=partial)
        if built:
            runs[experiment.preset] = built
    return flow.merged(list(runs.values()), only=run)
