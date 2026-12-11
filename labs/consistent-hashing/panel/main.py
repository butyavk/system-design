"""Compare stable shard assignments over the same deterministic key sample."""
from bisect import bisect_left
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles


PANEL = Path(__file__).resolve().parent
KEY_COUNT = 10_000
REQUEST_COUNT = 100_000
app = FastAPI()
app.mount("/guide", StaticFiles(directory=PANEL.parents[1] / "guide"), name="guide")


def position(key):
    return int.from_bytes(sha256(key.encode()).digest()[:8], "big")


KEYS = tuple(position(f"key:{index}") for index in range(KEY_COUNT))


def assignments(keys, nodes, algorithm, replicas):
    if algorithm == "modulo":
        return [nodes[key % len(nodes)] for key in keys]
    ring = sorted((position(f"node:{node}:{replica}"), node)
                  for node in nodes for replica in range(replicas))
    positions, owners = zip(*ring)
    return [owners[bisect_left(positions, key) % len(owners)] for key in keys]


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
    return measure(algorithm, nodes, change, replicas, REQUEST_COUNT * hot_percent // 100)
