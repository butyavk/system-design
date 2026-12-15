"""Run the rollout model, serve the panel and its measurements."""
import asyncio
from contextlib import asynccontextmanager
import json
import logging
from pathlib import Path
import uuid

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles

from lab import config as c
from lab import flow
from lab.cluster import Cluster
from lab.manifest import deployment

RECORDING = Path(__file__).resolve().parents[1] / "flow" / "flow.json"
LOG_KINDS = {"create", "started", "probe-fail", "ready", "endpoint-add", "endpoint-remove", "terminate",
             "prestop", "sigterm", "sigkill", "exit", "oomkilled", "liveness-fail", "backoff", "restart"}


class Panel:
    def __init__(self):
        self.lock = asyncio.Lock()
        self.task = None
        self.cluster = None
        self.current = None
        self.finished = {}        # preset id -> FlowRun of the latest completed run
        self.recording = {}
        self.epoch = None
        self.error = None
        self.phase = "idle"

    async def reset(self):
        if self.task and not self.task.done():
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
        if self.cluster:
            await self.cluster.shutdown()
        self.cluster = self.current = None
        self.epoch = uuid.uuid4().hex
        self.error = None
        self.phase = "idle"

    async def experiment(self, preset, settings):
        self.current = flow.FlowRun(preset, settings)
        self.cluster = Cluster(settings, self.current)
        try:
            self.phase = "starting"
            await self.cluster.prepare()
            self.phase = "running"
            await self.cluster.run()
            self.finished[self.current.id] = self.current
            self.phase = "complete"
        except Exception as exc:
            logging.exception("Experiment failed")
            self.error = str(exc) or type(exc).__name__
            self.phase = "error"
        finally:
            await self.cluster.shutdown()

    def notable(self):
        serials = set()
        for run in self.finished.values():
            serials |= run.notable()
        return serials

    def flow_state(self):
        runs = {run["id"]: run for run in self.recording.get("runs", [])}
        serials = self.notable()
        for run_id, run in self.finished.items():
            runs[run_id] = run.export(serials)
        active = None
        if self.phase == "running" and self.current and self.current.samples:
            active = self.current.id
            runs[active] = self.current.export(serials, live=True)
        return flow.document(list(runs.values()), source="panel",
                             recorded=self.recording.get("recorded"), active=active)

    def state(self):
        run = self.current
        cluster = self.cluster
        log = []
        if cluster and cluster.start is not None:
            for t, kind, data in cluster.events:
                log.append(dict(t=t, pod=None, kind=kind, data=data))
            for pod in cluster.pods.values():
                for t, kind, data in pod.events:
                    if kind in LOG_KINDS:
                        log.append(dict(t=t, pod=pod.name, kind=kind, data=data))
            log.sort(key=lambda row: row["t"])
        samples = []
        pods = {}
        if run and run.samples:
            samples = [dict(t=s["t"], ready=s["series"]["ready"], failed=s["series"]["failed"],
                            endpoints=s["nodes"]["service"]["endpoints"]) for s in run.samples]
            pods = run.samples[-1]["nodes"]
        return dict(epoch=self.epoch, phase=self.phase, error=self.error,
                    preset=run.id if run else None, settings=run.settings if run else None,
                    totals=run.totals() if run and run.cluster else None,
                    rolled=bool(cluster and cluster.rolled), samples=samples, pods=pods, log=log[-60:],
                    trigger=c.TRIGGER_MS, max=c.MAX_MS, limit=run.settings["limit"] if run else None,
                    replicas=c.REPLICAS, yaml=deployment(run.settings) if run else None)


panel = Panel()


@asynccontextmanager
async def lifespan(app):
    if RECORDING.exists():
        panel.recording = json.loads(RECORDING.read_text(encoding="utf-8"))
    await panel.reset()
    yield
    await panel.reset()


app = FastAPI(lifespan=lifespan)
GUIDE = Path(__file__).resolve().parents[2] / "guide"
app.mount("/guide", StaticFiles(directory=GUIDE), name="guide")


@app.get("/")
async def index():
    return FileResponse(Path(__file__).with_name("index.html"))


@app.get("/api/state")
async def state():
    return panel.state()


@app.get("/trace")
def trace_page():
    return FileResponse(Path(__file__).with_name("trace.html"))


@app.get("/flow/recording.json")
def flow_recording():
    return FileResponse(RECORDING, media_type="application/json")


@app.get("/api/flow")
async def lab_flow():
    return JSONResponse(panel.flow_state())


@app.get("/api/manifest")
async def manifest(preset: str = "graceful"):
    if preset not in c.PRESETS:
        raise HTTPException(404, "Unknown preset")
    return PlainTextResponse(deployment(c.settings(c.PRESETS[preset])))


@app.post("/api/control")
async def control(payload: dict):
    if panel.lock.locked() or (payload.get("action") == "run" and panel.task and not panel.task.done()):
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
        await panel.reset()
        if action == "run":
            panel.task = asyncio.create_task(panel.experiment(preset, settings))
        return {"epoch": panel.epoch}
