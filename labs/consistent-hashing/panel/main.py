"""Compare stable shard assignments over the same deterministic key sample."""
from functools import lru_cache
from pathlib import Path
from typing import Literal, Optional

from fastapi import FastAPI, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from . import flow
from .placement import KEY_COUNT, KEYS, REQUEST_COUNT, assignments


PANEL = Path(__file__).resolve().parent
app = FastAPI()
GUIDE = PANEL.parents[1] / "guide"
app.mount("/guide", StaticFiles(directory=GUIDE), name="guide")


@lru_cache(maxsize=128)
def measure(algorithm, nodes, change, replicas, hot):
    before_nodes = range(nodes)
    after_nodes = range(nodes + 1) if change == "add" else range(1, nodes)
    before = assignments(KEYS, before_nodes, algorithm, replicas)
    after = assignments(KEYS, after_nodes, algorithm, replicas)

    def distribution(owners, active):
        keys = dict.fromkeys(active, 0)
        for owner in owners:
            keys[owner] += 1
        regular = REQUEST_COUNT - hot
        # An even background rate plus an extra share from key zero.
        return [
            {"node": node, "keys": count,
             "requests": count * regular / KEY_COUNT + (hot if node == owners[0] else 0)}
            for node, count in keys.items()
        ]

    moved = sum(old != new for old, new in zip(before, after))
    return {
        "moved": moved,
        "key_count": KEY_COUNT,
        "request_count": REQUEST_COUNT,
        "before": distribution(before, before_nodes),
        "after": distribution(after, after_nodes),
    }


@app.get("/")
def index():
    return FileResponse(PANEL / "index.html")


@app.get("/panel.js")
def panel_script():
    return FileResponse(PANEL / "panel.js", media_type="text/javascript")


@app.get("/api/measure")
def run(algorithm: Literal["modulo", "ring"] = "modulo",
        nodes: int = Query(4, ge=2, le=16),
        change: Literal["add", "remove"] = "add",
        replicas: int = Query(128, ge=1, le=256),
        hot_percent: int = Query(0, ge=0, le=90)):
    result = measure(algorithm, nodes, change, replicas, REQUEST_COUNT * hot_percent // 100)
    preset = flow.preset_for(algorithm, nodes, change, replicas, hot_percent)
    if preset:
        flow.ran.add(preset)
    return result


@app.get("/trace")
def trace_page():
    return FileResponse(GUIDE / "flow" / "trace.html")


@app.get("/flow/recording.json")
def flow_recording():
    return FileResponse(flow.RECORDING, media_type="application/json")


@app.get("/api/flow")
def flow_document(run: Optional[str] = None):
    """The recording with the runs made in this panel since start on top, in the shared flow format."""
    return flow.document(sorted(flow.ran), run)
