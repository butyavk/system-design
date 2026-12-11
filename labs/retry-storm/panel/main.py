# Control panel and load generator. The generator plays the users and the client app:
# requests arrive at random (a Poisson process) at the chosen rate, whatever happens to earlier ones.
import asyncio
import math
from pathlib import Path
import random
import time
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from lab import config, wire
from lab.policy import Budget, backoff
from lab.stats import Series

TIMEOUT = 1.0                 # the client waits 1 s per attempt
WINDOW = 60                   # seconds shown on the charts
PAGE = Path(__file__).with_name("index.html")

stats = Series()
budget = Budget()
switch_off: dict[str, asyncio.Task] = {}   # per trigger: the task that will switch it off
frontend: httpx.AsyncClient
backend: httpx.AsyncClient


@asynccontextmanager
async def lifespan(_app):
    global frontend, backend
    frontend, backend = config.client("frontend"), config.client("backend")
    tasks = [asyncio.create_task(generate()), asyncio.create_task(mark())]
    yield
    for task in tasks:
        task.cancel()
    await frontend.aclose()
    await backend.aclose()


app = FastAPI(lifespan=lifespan)
app.mount("/guide", StaticFiles(directory=Path(__file__).resolve().parents[2] / "guide"), name="guide")


async def generate() -> None:
    while True:
        cfg = config.current
        rate = float(cfg["rate"])
        if not cfg["traffic_on"] or rate <= 0:
            await asyncio.sleep(0.1)
            continue
        await asyncio.sleep(random.expovariate(rate))
        if config.current["traffic_on"]:
            asyncio.create_task(user_request())


async def mark() -> None:
    """Records, per second, whether a trigger was on, so the charts can shade it."""
    while True:
        for name in ("backend_stall", "backend_down"):
            stats.peak(name, config.current[name])
        await asyncio.sleep(0.2)


async def user_request() -> None:
    cfg = config.current
    epoch = cfg["reset_at"]
    stats.add("users")
    budget.on_request()
    for attempt in range(1 + int(cfg["client_retries"])):
        if attempt:
            if config.current["reset_at"] != epoch:  # "reset" stops requests already in flight
                return
            if cfg["budget"] and not budget.take():
                stats.add("budget_spent")
                break
            await asyncio.sleep(backoff(cfg["backoff"], attempt))
        if config.current["reset_at"] != epoch:      # "reset" stops requests already in flight
            return
        stats.add("client_attempts")
        try:
            now = time.time()
            ok = await wire.post("frontend", "/work", {"X-Deadline": repr(now + TIMEOUT), "X-Sent": repr(now)},
                                 TIMEOUT) == 200
        except (TimeoutError, OSError):
            ok = False
        if config.current["reset_at"] != epoch:      # the answer belongs to the run before "reset"
            return
        if ok:
            stats.add("user_ok")
            return
    stats.add("user_failed")


@app.get("/api/config")
def get_config() -> dict:
    return config.current


class Setting(BaseModel):
    name: str
    value: float | str


# Allowed values: a whole number in a range for the counts, 0 or 1 for the on/off switches.
RANGES = {"rate": (0, 50), "client_retries": (0, 5), "front_retries": (0, 5)}


@app.post("/api/config")
def set_config(s: Setting) -> dict:
    if s.name not in config.DEFAULTS or s.name == "reset_at":
        raise HTTPException(404, "unknown switch")
    if s.name == "backoff":
        if s.value not in ("none", "exp", "jitter"):
            raise HTTPException(422, "backoff is none, exp or jitter")
        config.current["backoff"] = s.value
        return {"ok": True}
    try:
        value = float(s.value)
    except ValueError:
        raise HTTPException(422, "a number is expected") from None
    low, high = RANGES.get(s.name, (0, 1))
    if not (math.isfinite(value) and value == int(value) and low <= value <= high):
        raise HTTPException(422, f"{s.name} is a whole number from {low} to {high}")
    config.current[s.name] = int(value)
    return {"ok": True}


class Trigger(BaseModel):
    name: str
    seconds: float = 5


@app.post("/api/trigger")
async def trigger(t: Trigger) -> dict:
    """Switches a trigger on for a few seconds, then off again (even if the page is closed)."""
    if t.name not in ("backend_stall", "backend_down") or not 0 < t.seconds <= 30:
        raise HTTPException(422, "trigger is backend_stall or backend_down, for 0-30 s")
    epoch = config.current["reset_at"]
    config.current[t.name] = 1

    async def off():
        await asyncio.sleep(t.seconds)
        if config.current["reset_at"] == epoch:
            config.current[t.name] = 0
    if t.name in switch_off:                 # pressed again: the new duration counts from now
        switch_off[t.name].cancel()
    switch_off[t.name] = asyncio.create_task(off())
    return {"ok": True}


@app.post("/api/reset")
async def reset() -> dict:
    """Default switches, traffic off, every request in flight dropped, all counters cleared."""
    config.current.update(config.DEFAULTS, reset_at=time.time())
    await asyncio.sleep(0.5)               # the other processes pick up reset_at (they poll every 0.3 s)
    answers = await asyncio.gather(frontend.post("/reset", timeout=3.0), backend.post("/reset", timeout=3.0),
                                   return_exceptions=True)
    stats.clear()
    budget.__init__()
    failed = [name for name, a in zip(("frontend", "backend"), answers)
              if isinstance(a, BaseException) or a.status_code != 200]
    if failed:
        raise HTTPException(502, "reset did not reach: " + ", ".join(failed))
    return {"ok": True}


async def _stats(service: httpx.AsyncClient, since: int) -> dict:
    try:
        return (await service.get("/stats", params={"since": since}, timeout=2.0)).json()
    except (httpx.HTTPError, ValueError):
        return {}


@app.get("/api/state")
async def state() -> dict:
    now = int(time.time())
    since = now - WINDOW
    front, back = await asyncio.gather(_stats(frontend, since), _stats(backend, since))
    seconds = []
    for s in range(since, now):          # the current second is still filling up
        row = {f"client.{k}": v for k, v in stats.since(s).get(s, {}).items()}
        row.update({f"front.{k}": v for k, v in front.get(str(s), {}).items()})
        row.update({f"back.{k}": v for k, v in back.get(str(s), {}).items()})
        seconds.append(row)
    return {"config": config.current, "now": now, "seconds": seconds}


@app.get("/", response_class=HTMLResponse)
def index() -> str:
    return PAGE.read_text(encoding="utf-8") if PAGE.exists() else "panel"
