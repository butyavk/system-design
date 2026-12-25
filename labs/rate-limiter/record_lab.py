#!/usr/bin/env python3
"""Record every combination the web lab offers: three ways to count a second, own or shared counters.

Every combination runs REPEATS times and the most frequent outcome is saved. `python3 record_lab.py --dry` only prints the numbers.
"""
import asyncio
import json
import os
import random
import subprocess
import sys
import tempfile
import time
from collections import Counter
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from lab import config as c  # noqa: E402
from lab.wire import call  # noqa: E402

HOW = {"clock": "fixed", "last": "sliding", "reserve": "token"}
WHERE = {"own": "local", "one": "shared"}
# All times are in milliseconds from the moment the clock moves to the next second.
PEOPLE, EVERY, FROM = 60, 25, -650
BURSTS, PACK, APP = (-70, 30), 24, 650
# A page usually takes 50 ms. Longer than this, the person has noticed the wait.
SLOW = 250
REPEATS = 15
# One person in every 25 ms, at the same uneven moments in every run.
rng = random.Random(16)
ARRIVALS = sorted([(FROM + (i + rng.random()) * EVERY, "person", f"person-{i}") for i in range(PEOPLE)]
                  + [(at, "bot", "bot") for at in BURSTS for _ in range(PACK)]
                  + [(APP, "app", "app")] * c.BURST)


async def record(folder, how, where):
    epoch = f"{how}-{where}-{time.monotonic()}"
    settings = c.settings(dict(algorithm=HOW[how], scope=WHERE[where]))
    for name in c.SERVICES:
        assert (await call(folder, name, "reset", epoch=epoch, settings=settings))["epoch"] == epoch
    zero = time.monotonic() + .1 - FROM / 1000
    lag = 0

    async def request(serial, at, kind, key):
        nonlocal lag
        await asyncio.sleep(zero + at / 1000 - time.monotonic())
        sent = (time.monotonic() - zero) * 1000
        lag = max(lag, sent - at)
        # The lab clock starts at a whole second, so the next one begins at zero.
        reply = await call(folder, f"gateway{serial % c.GATEWAYS}", "request", epoch=epoch, key=key, arrival=1 + at / 1000,
                           trace_start=zero)
        done = (time.monotonic() - zero) * 1000
        times = {e["type"]: e["t"] for e in reply["trace"]}
        status = {200: "ok", 429: "limit", 503: "full"}[reply["status"]]
        return dict(kind=kind, gate=serial % c.GATEWAYS, came=round(sent), took=round(done - sent), status=status,
                    checked=round(reply["decision"], 2), at=times.get("wait", times.get("work", times.get("queue-full"))),
                    start=times.get("work"))

    rows = await asyncio.gather(*(request(i, *arrival) for i, arrival in enumerate(ARRIVALS)))
    return summarize(how, where, rows), lag


def summarize(how, where, rows):
    of = lambda kind, *status: [r for r in rows if r["kind"] == kind and (not status or r["status"] in status)]
    waited = [r for r in rows if r["status"] == "ok" and r["at"] < r["start"]]
    changes = sorted([(r["at"], 1) for r in waited] + [(r["start"], -1) for r in waited])
    queue = longest = 0
    for _, step in changes:
        queue += step
        longest = max(longest, queue)
    checks = sorted(r["checked"] for r in rows)
    return dict(how=how, where=where, bot=len(of("bot", "ok", "full")), app=len(of("app", "ok")),
                errors=len(of("person", "full", "limit")), slow=sum(r["took"] > SLOW for r in of("person", "ok")),
                slowest=max(r["took"] for r in of("person", "ok")), queue=longest,
                check=checks[len(checks) // 2],
                rows=[[r["kind"], r["gate"], r["came"], r["took"], r["status"], r["at"], r["start"]] for r in rows])


async def measure(folder, how, where):
    for _ in range(100):
        run, lag = await record(folder, how, where)
        if lag < 4:
            return run
        print(f"Discarded {how}/{where}: the generator was {lag:.0f} ms late", file=sys.stderr)
    sys.exit("The computer is too busy for a clean recording")


async def main(folder, dry):
    for name in c.SERVICES:
        for _ in range(100):
            try:
                await call(folder, name, "ping")
                break
            except OSError:
                await asyncio.sleep(.05)
    series = {(how, where): [await measure(folder, how, where) for _ in range(REPEATS)] for where in WHERE for how in HOW}
    # Own counters let the same requests through whichever way they count, so their usual outcome is looked up together.
    outcome = lambda r: (r["bot"], r["app"], r["errors"], r["slow"])
    seen = Counter(outcome(r) for repeats in series.values() for r in repeats)
    runs = []
    for (how, where), repeats in series.items():
        run = max(repeats, key=lambda r: seen[outcome(r)])
        spread = {k: [min(r[k] for r in repeats), max(r[k] for r in repeats)]
                  for k in ("bot", "app", "errors", "slow", "slowest", "queue", "check")}
        runs.append(run | dict(spread=spread))
        print(how, where, outcome(run), f"{sum(outcome(r) == outcome(run) for r in repeats)} of {REPEATS}", spread)
    if not dry:
        path = ROOT / "flow" / "lab.json"
        path.write_text(json.dumps(dict(recorded=date.today().isoformat(), limit=c.LIMIT, reserve=c.BURST, gates=c.GATEWAYS,
                                        slots=c.SLOTS, places=c.QUEUE, page=round(c.SERVICE_TIME * 1000), slow=SLOW, runs=runs),
                                   separators=(",", ":")) + "\n")
        print(path, path.stat().st_size)


if __name__ == "__main__":
    if sys.version_info < (3, 11):
        sys.exit("Python 3.11 or newer is required")
    # Its own socket folder: a running panel is not disturbed.
    with tempfile.TemporaryDirectory() as folder:
        env = dict(os.environ, LAB_RUN=folder, PYTHONPATH=str(ROOT), PYTHONDONTWRITEBYTECODE="1")
        services = [subprocess.Popen([sys.executable, "-m", "lab.services", name], env=env) for name in c.SERVICES]
        try:
            asyncio.run(main(Path(folder), "--dry" in sys.argv))
        finally:
            for service in services:
                service.terminate()
            for service in services:
                service.wait()
