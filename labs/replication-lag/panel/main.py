"""The panel owns the clients, experiment epochs and measurements."""

import asyncio
from contextlib import asynccontextmanager, suppress
import math
from pathlib import Path
import shutil
import sys
import tempfile
import time
import traceback
from uuid import uuid4

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from lab.config import APPS, CAPACITY, LEAD, PRESETS, STORES, settings
from lab.services import UNAVAILABLE
from lab.wire import call


def percentile(values, fraction):
    return round(sorted(values)[math.ceil(len(values) * fraction) - 1], 1) if values else 0


class Experiment:
    def __init__(self, config, preset):
        self.config = config
        self.preset = preset
        self.directory = Path(tempfile.mkdtemp(prefix="repl-", dir="/tmp"))
        self.processes = {}
        self.task = None
        self.state = "starting"
        self.error = ""
        self.trigger = None
        self.leader = STORES[0]
        self.replicas = list(STORES[1:])
        self.reads = []
        self.writes = []
        self.history = []
        self.lost = []
        self.promoted_at = None
        self.crashing = False
        self.crash_example = None
        self.stale_example = None
        self.head = 0

    async def rpc(self, service, op, **data):
        return await call(self.directory, service, op, **data)

    async def start(self):
        for service in (*STORES, *APPS):
            self.processes[service] = await asyncio.create_subprocess_exec(
                sys.executable, "-m", "lab.services", str(self.directory), service)
        async with asyncio.timeout(8):
            for name, process in self.processes.items():
                while True:
                    if process.returncode is not None:
                        raise RuntimeError(f"{name} exited ({process.returncode})")
                    try:
                        await self.rpc(name, "ping" if name in APPS else "position")
                        break
                    except UNAVAILABLE:
                        await asyncio.sleep(0.02)
        self.trigger = time.monotonic() + LEAD
        for replica in self.replicas:
            await self.rpc(replica, "configure", config=self.config, trigger=self.trigger)
        self.task = asyncio.create_task(self.run())

    async def close(self):
        if self.task:
            self.task.cancel()
            with suppress(asyncio.CancelledError):
                await self.task
        for process in self.processes.values():
            if process.returncode is None:
                try:
                    process.kill()
                except ProcessLookupError:
                    pass
        await asyncio.wait_for(asyncio.gather(*(p.wait() for p in self.processes.values())), 4)
        shutil.rmtree(self.directory)

    async def request(self, op, user, **data):
        turn = data.pop("preferred", user)
        # A session crosses both app instances. The panel sends its session state with every request.
        service = APPS[(user + data.pop("request_index", 0)) % len(APPS)]
        start = time.monotonic()
        phase = "before" if start < self.trigger else "after"
        reply = await self.rpc(service, op, user=user, turn=turn, leader=self.leader,
                               replicas=self.replicas, config=self.config, **data)
        return reply, phase, (time.monotonic() - start) * 1000

    async def session(self, user, offset, phase, burst=False):
        await asyncio.sleep(offset)
        name = f"Alex {user}"
        reply, _, latency = await self.request("write", user, name=name)
        saved_at = time.monotonic()
        written = reply.get("lsn", 0)
        self.writes.append(dict(user=user, name=name, lsn=written, phase=phase, ms=latency,
                                error=reply.get("error")))
        if burst:
            return
        seen = version_seen = 0
        for index, age in enumerate((0, .22, .54, .87, 1.25, 1.75, 2.35)):
            await asyncio.sleep(max(0, saved_at + age - time.monotonic()))
            # Alternate preferred replica on each reload, even when requests interleave.
            reply, phase, latency = await self.request(
                "read", user, request_index=index + 1, preferred=user + index, written=written,
                saved_at=saved_at if written else 0, seen=seen)
            now = time.monotonic()
            error = reply.get("error")
            version = reply.get("version", 0)
            ryw = not error and version < written
            monotonic = not error and version < version_seen
            sample = dict(phase=phase, ms=latency, t=now, error=error, ryw=ryw, monotonic=monotonic,
                          stale_ms=(now - saved_at) * 1000 if ryw else 0, store=reply.get("store"),
                          primary=reply["primary"], fallback=reply["fallback"],
                          outside=now - latency / 1000 - saved_at >= self.config["window_ms"] / 1000)
            self.reads.append(sample)
            if ryw and phase == "after" and (self.stale_example is None or monotonic):
                self.stale_example = dict(user=user, saved=name, shown=reply["name"], store=reply["store"],
                                          written=written, applied=reply["lsn"], monotonic=monotonic)
            if not error:
                seen = max(seen, reply["lsn"])
                version_seen = max(version_seen, version)

    async def crash(self):
        fallen = self.processes[STORES[0]]
        self.crashing = True
        fallen.kill()
        await fallen.wait()
        candidates = await asyncio.gather(*(self.rpc(replica, "freeze") for replica in self.replicas),
                                          return_exceptions=True)
        available = {replica: lsn for replica, lsn in zip(self.replicas, candidates) if type(lsn) is int}
        if not available:
            raise RuntimeError("No replica available for promotion")
        self.leader = max(available, key=available.get)
        self.replicas = []
        self.promoted_at = await self.rpc(self.leader, "promote")

    async def reconcile_crash(self):
        position = self.promoted_at
        # The chosen replica holds the contiguous prefix through position.
        self.lost = [write for write in self.writes if write["lsn"] > position]
        if self.lost:
            write = self.lost[0]
            result = await self.rpc(self.leader, "read", user=write["user"])
            self.crash_example = dict(user=write["user"], saved=write["name"], shown=result["name"],
                                      store=self.leader, written=write["lsn"], applied=position)

    async def traffic(self):
        async with asyncio.TaskGroup() as group:
            for index in range(24):
                group.create_task(self.session(index + 1, index * .023, "before"))
            if self.config["fault"] == "crash":
                await asyncio.sleep(max(0, self.trigger - time.monotonic() - .16))
                for index in range(16):
                    group.create_task(self.session(index + 25, index * .005, "after", burst=True))
                await asyncio.sleep(max(0, self.trigger - time.monotonic()))
                await self.crash()
            else:
                await asyncio.sleep(max(0, self.trigger - time.monotonic()))
                for index in range(24):
                    group.create_task(self.session(index + 25, index * .023, "after"))

        if self.promoted_at is not None:
            await self.reconcile_crash()

    def metrics(self, reads, writes):
        stale = [r["stale_ms"] for r in reads if r["ryw"]]
        return dict(reads=len(reads), ryw=sum(r["ryw"] for r in reads),
                    stale_a=sum(r["ryw"] and r["store"] == STORES[1] for r in reads),
                    stale_b=sum(r["ryw"] and r["store"] == STORES[2] for r in reads),
                    outside_ryw=sum(r["ryw"] and r["outside"] for r in reads),
                    monotonic=sum(r["monotonic"] for r in reads),
                    stale99=percentile(stale, .99), primary=sum(r["primary"] for r in reads),
                    fallback=sum(r["fallback"] for r in reads),
                    overloaded=sum(r["error"] == "overloaded" for r in reads),
                    consistency_timeout=sum(r["error"] == "consistency-timeout" for r in reads),
                    read50=percentile([r["ms"] for r in reads if not r["error"]], .5),
                    read99=percentile([r["ms"] for r in reads if not r["error"]], .99),
                    write50=percentile([w["ms"] for w in writes if not w["error"]], .5),
                    write99=percentile([w["ms"] for w in writes if not w["error"]], .99),
                    ack_timeout99=percentile([w["ms"] for w in writes if w["error"] == "ack-timeout"], .99),
                    ack_timeout=sum(w["error"] == "ack-timeout" for w in writes),
                    acked=sum(bool(w["lsn"]) for w in writes), lost=len(self.lost))

    async def sample(self):
        for name, process in self.processes.items():
            if process.returncode is not None and not (self.crashing and name == STORES[0]):
                raise RuntimeError(f"{name} exited ({process.returncode})")
        positions = {}
        # A killed primary stays visible as unavailable; its former LSN is not used as the new head.
        leader = self.leader
        for store in STORES:
            if self.processes[store].returncode is None:
                try:
                    positions[store] = await self.rpc(store, "position")
                except UNAVAILABLE:
                    if not self.crashing or store != STORES[0]:
                        raise
        now = time.monotonic()
        head = positions.get(leader, {}).get("lsn", self.head)
        self.head = head
        log = []
        replicas = [store for store in STORES[1:] if store != leader and store in positions]
        if replicas and leader in positions:
            try:
                log = await self.rpc(leader, "log", after=min(positions[s]["lsn"] for s in replicas))
            except UNAVAILABLE:
                if not self.crashing or leader != STORES[0]:
                    raise
        recent_reads = [r for r in self.reads if r["t"] >= now - 1]
        phase = "before" if now < self.trigger else "after"
        # Latency series accumulate completed successful requests for the current phase.
        # Crash writes begin just before the trigger and belong to the crash measurement.
        writes = [w for w in self.writes if w["phase"] == phase]
        values = self.metrics([r for r in self.reads if r["phase"] == phase], writes)
        values.update(t=round(now - self.trigger, 3), busy=positions.get(leader, {}).get("readers", 0),
                      capacity=CAPACITY, ryw_rate=sum(r["ryw"] for r in recent_reads),
                      mono_rate=sum(r["monotonic"] for r in recent_reads),
                      overload_rate=sum(r["error"] == "overloaded" for r in recent_reads),
                      timeout_rate=sum(r["error"] == "consistency-timeout" for r in recent_reads))
        for index, store in enumerate(STORES[1:], 1):
            position = positions.get(store, {}).get("lsn", head)
            oldest = next((row[3] for row in log if position < row[0] <= head), now)
            values[f"lag{index}"] = round(now - oldest, 3)
            values[f"behind{index}"] = max(0, head - position)
        self.history.append(values)

    async def run(self):
        try:
            self.state = "running"
            async with asyncio.TaskGroup() as group:
                traffic = group.create_task(self.traffic())
                while not traffic.done() or time.monotonic() < self.trigger + 4.2:
                    await self.sample()
                    await asyncio.sleep(.15)
            await self.sample()
            self.state = "complete"
        except asyncio.CancelledError:
            pass
        except Exception as exc:
            self.error = repr(exc)
            self.state = "failed"
            traceback.print_exception(exc)

    def snapshot(self):
        summary = {
            phase: self.metrics([r for r in self.reads if r["phase"] == phase],
                                [w for w in self.writes if w["phase"] == phase])
            for phase in ("before", "after")
        }
        summary["all"] = self.metrics(self.reads, self.writes)
        summary["inside_ryw"] = sum(r["ryw"] and not r["outside"] for r in self.reads)
        return dict(state=self.state, error=self.error, preset=self.preset, config=self.config,
                    history=self.history, summary=summary, stale_example=self.stale_example,
                    crash_example=self.crash_example, leader=self.leader)


current = None
epoch = uuid4().hex
lock = asyncio.Lock()


@asynccontextmanager
async def lifespan(app):
    yield
    if current:
        await current.close()


app = FastAPI(lifespan=lifespan)
app.mount("/guide", StaticFiles(directory=Path(__file__).resolve().parents[2] / "guide"), name="guide")


@app.get("/")
async def index():
    return FileResponse(Path(__file__).with_name("index.html"))


@app.get("/api/state")
async def state():
    if lock.locked():
        return dict(epoch=epoch, state="starting")
    return snapshot()


def snapshot():
    return dict(epoch=epoch, **(current.snapshot() if current else dict(state="idle")))


@app.post("/api/control")
async def control(body: dict):
    global current, epoch
    action = body.get("action")
    preset = body.get("preset")
    fields = body.get("settings", {})
    if action not in ("run", "reset") or not isinstance(fields, dict):
        raise HTTPException(422, "Invalid control")
    if preset is not None and (not isinstance(preset, str) or preset not in PRESETS):
        raise HTTPException(422, "Unknown preset")
    try:
        config = settings(PRESETS.get(preset, {}) | fields)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    if lock.locked() or body.get("epoch") != epoch:
        raise HTTPException(409, "The experiment changed. Refresh its state before retrying.")
    async with lock:
        if action == "run" and current and current.state in ("starting", "running"):
            raise HTTPException(409, "An experiment is already running.")
        epoch = uuid4().hex
        try:
            if current:
                await current.close()
                current = None
            if action == "run":
                current = Experiment(config, preset)
                await current.start()
        except Exception as exc:
            if current:
                current.state = "failed"
                current.error = repr(exc)
            raise HTTPException(500, f"Could not replace experiment: {exc}") from exc
        return snapshot()
