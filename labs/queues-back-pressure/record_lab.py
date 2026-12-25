#!/usr/bin/env python3
"""Record every combination the web lab offers: three ways to run a queue, three or nine workers.

Every combination runs 11 times, and the file gets the run in the middle, so that an odd one does not end up on the page.
`python3 record_lab.py 5` runs every combination five times and prints the spread without saving anything.
`python3 record_lab.py 5 7` does the same with other random arrivals (seed 7).
"""
import asyncio
import json
import os
import random
import subprocess
import sys
import tempfile
import time
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from lab.config import CAPACITY, SERVICE_TIME, configure  # noqa: E402
from lab.wire import call  # noqa: E402

PEOPLE, RATE, PATIENCE_MS, LIMIT = 150, 50, 1000, 10
# A cover that has not been started by then cannot be ready before the person leaves.
TOO_LATE_MS = PATIENCE_MS - round(SERVICE_TIME * 1000)
QUEUES = {"all": {}, "limit": dict(limit=LIMIT), "drop": dict(limit=LIMIT, deadline=TOO_LATE_MS)}
WORKERS = (3, 9)
REPEATS = 11


def arrivals(seed):
    """One person in every 20 ms, at uneven moments that are the same in every run."""
    rng = random.Random(seed)
    return [(i + rng.random()) / RATE for i in range(PEOPLE)]


async def ready(folder, name):
    for _ in range(200):
        try:
            return await call(folder, name, "ping")
        except OSError:
            await asyncio.sleep(.02)
    raise RuntimeError(f"{name} did not start")


async def experiment(folder, queue, workers, moments):
    start = time.monotonic() + .5
    ms = lambda stamp: round((stamp - start) * 1000)
    came, lag = [0] * PEOPLE, 0

    async def person(i):
        nonlocal lag
        await asyncio.sleep(start + moments[i] - time.monotonic())
        lag = max(lag, time.monotonic() - start - moments[i])
        came[i] = ms(time.monotonic())
        await call(folder, "broker", "submit", job=i, kind="normal", group="A")

    async with asyncio.TaskGroup() as group:
        for i in range(PEOPLE):
            group.create_task(person(i))
    while (flow := await call(folder, "broker", "flow"))["outstanding"]:
        await asyncio.sleep(.05)
    calls = {}
    for job, delivery, a, b, result in await call(folder, "renderer", "calls"):
        lag = max(lag, b - a - (SERVICE_TIME if result == "ok" else .22))
        calls[job, delivery] = (ms(a), ms(b), int(result == "ok"))

    people = []
    for i in range(PEOPLE):
        events = [(ms(t), kind, data) for t, kind, data in flow["jobs"][str(i)]]
        end, last, _ = events[-1]
        took = end - came[i]
        kind = {"reject": "refused", "expired": "dropped"}.get(last) or ("ok" if took <= PATIENCE_MS else "late")
        # Every try: when a worker took the video, when the cover maker got it, when it answered, and whether with a cover.
        tries = [[t, *calls[i, data["attempt"]]] for t, what, data in events if what == "lease"]
        people.append([came[i], end, kind, tries])
    count = lambda kind: sum(p[2] == kind for p in people)
    result = dict(queue=queue, workers=workers, **{k: count(k) for k in ("ok", "late", "dropped", "refused")},
                  longest=max(p[1] - p[0] for p in people if p[2] in ("ok", "late")),
                  made=count("ok") + count("late"), busy=flow["overload"], over=max(p[1] for p in people), people=people)
    assert result["made"] == flow["completed"] and result["refused"] == flow["rejected"] and result["dropped"] == flow["expired"]
    assert result["busy"] == sum(not t[3] for p in people for t in p[3])
    return result, round(lag * 1000)


async def record(queue, workers, moments):
    # Its own folder for sockets: a running panel is not disturbed. The path of a socket has to be short.
    with tempfile.TemporaryDirectory(prefix="queues-", dir="/tmp") as name:
        folder = Path(name)
        config = configure(None, dict(QUEUES[queue], workers=workers)) | {"record": 1}
        (folder / "config.json").write_text(json.dumps(config))
        env = dict(os.environ, PYTHONPATH=str(ROOT), PYTHONDONTWRITEBYTECODE="1")
        start = lambda service: subprocess.Popen([sys.executable, "-m", "lab.services", name, service], env=env, cwd=ROOT)
        services = [start("broker"), start("renderer")]
        try:
            await ready(folder, "broker")
            await ready(folder, "renderer")
            services += [start("worker") for _ in range(workers)]
            await asyncio.sleep(.5)
            return await experiment(folder, queue, workers, moments)
        finally:
            for service in services:
                service.kill()
            for service in services:
                service.wait()


async def measure(queue, workers, moments):
    for _ in range(40):
        run, lag = await record(queue, workers, moments)
        if lag < 15:
            return run
        print(f"Discarded {queue}/{workers}: something was {lag} ms late", file=sys.stderr)
    sys.exit("The computer is too busy for a clean recording")


async def main(repeats, seed):
    runs, moments = [], arrivals(seed)
    for queue in QUEUES:
        for workers in WORKERS:
            series = [await measure(queue, workers, moments) for _ in range(repeats or REPEATS)]
            middle = sorted(series, key=lambda r: (r["ok"], r["refused"]))[len(series) // 2]
            runs.append(dict(range=[min(r["ok"] for r in series), max(r["ok"] for r in series)], **middle))
            print(queue, workers, {k: "–".join(map(str, sorted({min(r[k] for r in series), max(r[k] for r in series)})))
                                   for k in ("ok", "late", "dropped", "refused", "longest", "made", "busy", "over")}, flush=True)
    if not repeats:
        path = ROOT / "flow" / "lab.json"
        path.write_text(json.dumps(dict(recorded=date.today().isoformat(), patience=PATIENCE_MS, slots=CAPACITY, limit=LIMIT,
                                        repeats=REPEATS, runs=runs), separators=(",", ":")) + "\n")
        print(path, path.stat().st_size)


if __name__ == "__main__":
    if sys.version_info < (3, 11):
        sys.exit("Python 3.11 or newer is required")
    asyncio.run(main(int(sys.argv[1]) if len(sys.argv) > 1 else 0, int(sys.argv[2]) if len(sys.argv) > 2 else 1))
