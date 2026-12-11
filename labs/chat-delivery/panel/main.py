"""Local control panel for the chat delivery lab."""
from pathlib import Path
from typing import Literal

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from panel.experiment import run_experiment


PANEL = Path(__file__).resolve().parent
app = FastAPI()
app.mount("/guide", StaticFiles(directory=PANEL.parents[1] / "guide"), name="guide")


@app.get("/")
def index():
    return FileResponse(PANEL / "index.html")


@app.get("/panel.js")
def panel_script():
    return FileResponse(PANEL / "panel.js", media_type="text/javascript")


@app.get("/api/run")
def run(preset: Literal["duplicate", "dedup", "live-only", "catch-up"] = "duplicate"):
    return {"frames": run_experiment(preset)}
