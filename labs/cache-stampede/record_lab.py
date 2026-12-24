#!/usr/bin/env python3
"""Record every combination the web lab offers: who rebuilds an expired page, four or sixteen servers.

`python3 record_lab.py 10` repeats every combination ten times and prints the spread without saving anything.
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
from lab import config as c, wire  # noqa: E402

PEOPLE, EVERY, LEAD = 200, .010, .4
# One person in every 10 ms, at the same uneven moments in every run.
rng = random.Random(23)
ARRIVALS = [(i + rng.random()) * EVERY - LEAD for i in range(PEOPLE)]
WHO = {"each": {}, "server": dict(single=True), "one": dict(single=True, lease=True), "old": dict(lease=True, swr=True)}
SERVERS = (4, 16)
APPS = [f"app{i}" for i in range(max(SERVERS))]
KIND = dict(hit="now", ok="waited", stale="old", db_reject="refused", timeout="late")


async def record(who, servers):
    cfg, apps = dict(c.DEFAULTS, **WHO[who]), APPS[:servers]
    epoch = time.monotonic()
    at = epoch + LEAD + .5
    for name in ("cache", "db", *apps):
        await wire.call(name, dict(op="reset", epoch=epoch, at=at))
    await wire.call("cache", dict(op="seed", epoch=epoch, trigger="hot", at=at, cfg=cfg))
    people, lag = [None] * PEOPLE, 0
    ms = lambda stamp: round((stamp - at) * 1000)

    async def expire():
        await asyncio.sleep(at - time.monotonic())
        await wire.call("cache", dict(op="expire", key=0, swr=cfg["swr"], epoch=epoch))

    async def person(i):
        nonlocal lag
        due = at + ARRIVALS[i]
        await asyncio.sleep(due - time.monotonic())
        sent = time.monotonic()
        lag = max(lag, sent - due)
        reply = await wire.call(apps[i % servers], dict(op="read", key=0, sent=sent, epoch=epoch, cfg=cfg, tid=i, keep=True),
                                c.REQUEST_TIMEOUT)
        people[i] = [ms(sent), round((time.monotonic() - sent) * 1000), KIND[reply["status"]]]

    async with asyncio.TaskGroup() as group:
        group.create_task(expire())
        for i in range(PEOPLE):
            group.create_task(person(i))
    while (await wire.call("db", dict(op="flow", epoch=epoch)))["busy"]:
        await asyncio.sleep(.05)

    steps = {}
    for app in apps:
        steps |= await wire.call(app, dict(op="paths", epoch=epoch))
    jobs = []
    for tid, path in (await wire.call("db", dict(op="paths", epoch=epoch))).items():
        times = {kind: ms(stamp) for stamp, kind, *_ in path}
        jobs.append([int(tid), times.get("admitted", times.get("refused")), times.get("working"), times.get("done")])
    filled = sorted(ms(stamp) for path in steps.values() for stamp, kind in path if kind == "filled")
    count = lambda *kinds: sum(p[2] in kinds for p in people)
    result = dict(who=who, servers=servers, requests=len(jobs), errors=count("refused", "late"), waited=count("waited"),
                  old=count("old"), longest=max(p[1] for p in people), filled=filled[0], people=people,
                  jobs=sorted(jobs, key=lambda job: job[1]))
    assert result["requests"] == (await wire.call("db", dict(op="stats", epoch=epoch)))["hot"]["attempts"]
    return result, round(lag * 1000)


async def measure(who, servers):
    for _ in range(5):
        run, lag = await record(who, servers)
        if lag < 4:
            return run
        print(f"Discarded {who}/{servers}: the generator was {lag} ms late", file=sys.stderr)
    sys.exit("The computer is too busy for a clean recording")


async def main(repeats):
    for name in ("cache", "db", *APPS):
        for _ in range(100):
            try:
                await wire.call(name, dict(op="ping", epoch=-1))
                break
            except OSError:
                await asyncio.sleep(.05)
    runs = []
    for who in WHO:
        for servers in SERVERS:
            series = [await measure(who, servers) for _ in range(repeats or 1)]
            runs.append(series[0])
            print(who, servers, {k: "–".join(map(str, sorted({min(r[k] for r in series), max(r[k] for r in series)})))
                                 for k in ("requests", "errors", "waited", "old", "longest", "filled")}, flush=True)
    if not repeats:
        path = ROOT / "flow" / "lab.json"
        path.write_text(json.dumps(dict(recorded=date.today().isoformat(), workers=c.WORKERS, queue=c.QUEUE, runs=runs),
                                   separators=(",", ":")) + "\n")
        print(path, path.stat().st_size)


if __name__ == "__main__":
    if sys.version_info < (3, 11):
        sys.exit("Python 3.11 or newer is required")
    # Its own socket folder: a running panel is not disturbed.
    with tempfile.TemporaryDirectory() as folder:
        os.chdir(folder)
        os.mkdir(".run")
        env = dict(os.environ, PYTHONPATH=str(ROOT), PYTHONDONTWRITEBYTECODE="1")
        services = [subprocess.Popen([sys.executable, "-m", "lab.services", name], env=env) for name in ("cache", "db", *APPS)]
        try:
            asyncio.run(main(int(sys.argv[1]) if len(sys.argv) > 1 else 0))
        finally:
            for service in services:
                service.terminate()
            for service in services:
                service.wait()
            os.chdir(ROOT)
