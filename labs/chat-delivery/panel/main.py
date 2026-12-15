"""Local control panel for the chat delivery lab."""
import asyncio
from contextlib import closing
from datetime import date
import json
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from panel.realtime import router
from panel.experiment import PRESETS, experiment_steps
from panel.flow import FlowTrace, SAMPLE_MS, STEP_TICKS, TAIL_TICKS
from panel.flow_text import flow_document


PANEL = Path(__file__).resolve().parent
RECORDING = PANEL.parent / "flow" / "flow.json"
Preset = Literal["duplicate", "dedup", "live-only", "catch-up"]
app = FastAPI()
app.include_router(router)
app.mount("/messenger", StaticFiles(directory=PANEL / "messenger", html=True), name="messenger")
GUIDE = PANEL.parents[1] / "guide"
app.mount("/guide", StaticFiles(directory=GUIDE), name="guide")

active_runs = {}
live_runs = {}


@app.get("/")
def index():
    return FileResponse(PANEL / "index.html")


@app.get("/panel.js")
def panel_script():
    return FileResponse(PANEL / "panel.js", media_type="text/javascript")


@app.get("/api/run")
async def run(preset: Preset = "duplicate"):
    frames, _ = await execute(preset, paced=False)
    return {"frames": frames}


@app.post("/api/flow/run")
async def run_flow(preset: Preset = "duplicate"):
    _, trace = await execute(preset, paced=True)
    return trace.as_run(source="panel")


@app.get("/trace")
def trace_page():
    return FileResponse(GUIDE / "flow" / "trace.html")


@app.get("/flow/recording.json")
def flow_recording():
    return FileResponse(RECORDING, media_type="application/json")


@app.get("/api/flow")
async def get_flow(response: Response):
    response.headers["Cache-Control"] = "no-store"
    try:
        recording = json.loads(RECORDING.read_bytes())
    except FileNotFoundError:
        recording = {"recorded": date.today().isoformat(), "runs": []}
    merged = {run["id"]: {**run, "source": "recording"} for run in recording["runs"]}
    merged.update({preset: trace.as_run(source="panel") for preset, trace in live_runs.items()})
    merged.update({preset: trace.as_run(source="panel") for preset, trace in active_runs.items()})
    return flow_document([merged[preset] for preset in PRESETS if preset in merged],
                         recorded=recording["recorded"], source="panel")


async def execute(preset, paced):
    trace = FlowTrace(preset)
    # An instant replay must not displace a paced trace between ticks.
    if preset not in active_runs:
        active_runs[preset] = trace
    frames = []

    async def tick():
        if paced:
            await asyncio.sleep(SAMPLE_MS / 1000)
        trace.t += SAMPLE_MS

    try:
        with closing(experiment_steps(preset)) as steps:
            frames.append(next(steps)[0])
            for frame, observations in steps:
                frames.append(frame)
                trace.observe(frame, observations)
                trace.sample()
                for offset in range(STEP_TICKS):
                    await tick()
                    if offset + 1 < STEP_TICKS:
                        trace.sample()
        for offset in range(TAIL_TICKS - STEP_TICKS + 1):
            if offset:
                await tick()
            trace.sample()
        trace.finish()
        if active_runs.get(preset) is trace:
            live_runs[preset] = trace
        return frames, trace
    finally:
        if active_runs.get(preset) is trace:
            del active_runs[preset]
