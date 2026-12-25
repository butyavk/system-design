#!/usr/bin/env python3
"""Record every combination the web lab offers: three ways to choose a server, a slow or a failing server 3.

`python3 record_lab.py 10` repeats every combination ten times and prints the spread without saving anything.
`python3 record_lab.py 10 7` does the same with other random arrivals (seed 7).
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
from lab import config as c  # noqa: E402
from lab.wire import request  # noqa: E402

PEOPLE, RATE, SICK, ILL_AT_MS = 150, 36, 3, 600
WORK_MS, SLOW_MS, TIMEOUT_MS = 100, 500, 2000
SLOW_REPLY_MS = 300     # from here on the page calls it a wait
# The defaults of Envoy: five errors in a row take a server out for 30 s.
EJECT = dict(eject_after=5, eject_ms=30000)
RULES = {"turn": ("round_robin", {}), "fewest": ("least_outstanding", {}), "skip": ("least_outstanding", EJECT)}
ILLS = {"slow": dict(work_ms=SLOW_MS), "fail": dict(fail=True)}


def arrivals(seed):
    """People come independently of each other, at the same moments in every run."""
    rng, at, result = random.Random(seed), 0, []
    for _ in range(PEOPLE):
        result.append(at)
        at += rng.expovariate(RATE)
    return result


async def record(rule, ill, moments):
    algorithm, eject = RULES[rule]
    epoch, start = time.monotonic_ns(), time.monotonic() + .3
    lab = dict(work_ms=WORK_MS, timeout_ms=TIMEOUT_MS, ill=dict(ILLS[ill], backend=SICK, at_ms=ILL_AT_MS), **eject)
    for name in (*c.NAMES, "balancer"):
        await request(name, "POST", "/reset", dict(epoch=epoch, start=start, algorithm=algorithm, lab=lab))
    people, lag = [None] * PEOPLE, 0

    async def person(i):
        nonlocal lag
        await asyncio.sleep(start + moments[i] - time.monotonic())
        lag = max(lag, time.monotonic() - start - moments[i])
        code, reply = await request("balancer", "POST", "/request", dict(epoch=epoch), timeout=2 * TIMEOUT_MS / 1000)
        times = {event["type"]: event["t"] for event in reply["events"]}
        if "route" not in times:
            return  # A computer this busy fails health checks: with no server left there is nobody to ask.
        came, end = times["route"], reply["events"][-1]["t"]
        kind = {504: "late", 502: "error"}.get(code) or ("waited" if end - came > SLOW_REPLY_MS else "quick")
        assert kind != "error" or "error" in times, reply
        people[i] = [came, end, kind, reply["backend"], reply["counts"][:c.START], reply["seq"]]

    async with asyncio.TaskGroup() as group:
        for i in range(PEOPLE):
            group.create_task(person(i))
    if None in people:
        return None, "health checks took servers out"
    jobs = {}
    for server in range(1, c.START + 1):
        while (log := (await request(f"backend{server}", "GET", "/jobs", dict(epoch=epoch)))[1])["busy"] or log["waiting"]:
            await asyncio.sleep(.05)
        jobs |= {(server, seq): times for seq, *times in log["jobs"]}
    # The last two numbers say when the server worked on it; a late one may be worked on after the person has left.
    people = [[*p[:5], *jobs.get((p[3], p[5]), (None, None))] for p in people]
    count = lambda *kinds: sum(p[2] in kinds for p in people)
    stats = (await request("balancer", "GET", "/stats", dict(epoch=epoch)))[1]
    assert stats["healthy"] == list(range(1, c.START + 1)), "health checks must not notice the illness"
    assert len(stats["ejections"]) == (rule == "skip" and ill == "fail"), stats["ejections"]
    skipped = stats["ejections"][0][1] if stats["ejections"] else None
    result = dict(rule=rule, ill=ill, skipped=skipped, late=count("late"), errors=count("error"), waited=count("waited"),
                  longest=max(p[1] - p[0] for p in people), sick=sum(p[3] == SICK for p in people),
                  median=sorted(p[1] - p[0] for p in people)[PEOPLE // 2], people=people)
    assert result["sick"] == stats["routed"][str(SICK)]
    late = round(lag * 1000)
    return result, late >= 10 and f"the generator was {late} ms late"


async def measure(rule, ill, moments):
    for _ in range(40):
        run, trouble = await record(rule, ill, moments)
        if not trouble:
            return run
        print(f"Discarded {rule}/{ill}: {trouble}", file=sys.stderr)
    sys.exit("The computer is too busy for a clean recording")


async def main(repeats, seed):
    for name in c.SERVICES:
        for _ in range(100):
            try:
                await request(name, "GET", "/ping")
                break
            except OSError:
                await asyncio.sleep(.05)
    runs, moments = [], arrivals(seed)
    for rule in RULES:
        for ill in ILLS:
            series = [await measure(rule, ill, moments) for _ in range(repeats or 1)]
            runs.append(series[0])
            print(rule, ill, {k: "–".join(map(str, sorted({min(r[k] for r in series), max(r[k] for r in series)})))
                              for k in ("late", "errors", "waited", "longest", "sick", "median")}, flush=True)
    if not repeats:
        path = ROOT / "flow" / "lab.json"
        path.write_text(json.dumps(dict(recorded=date.today().isoformat(), ill_at=ILL_AT_MS, runs=runs), separators=(",", ":")) + "\n")
        print(path, path.stat().st_size)


if __name__ == "__main__":
    if sys.version_info < (3, 11):
        sys.exit("Python 3.11 or newer is required")
    # Its own socket folder: a running panel is not disturbed.
    with tempfile.TemporaryDirectory() as folder:
        os.chdir(folder)
        os.mkdir(".run")
        env = dict(os.environ, PYTHONPATH=str(ROOT), PYTHONDONTWRITEBYTECODE="1")
        services = [subprocess.Popen([sys.executable, "-m", "lab.services", name], env=env) for name in c.SERVICES]
        try:
            asyncio.run(main(int(sys.argv[1]) if len(sys.argv) > 1 else 0, int(sys.argv[2]) if len(sys.argv) > 2 else 1))
        finally:
            for service in services:
                service.terminate()
            for service in services:
                service.wait()
            os.chdir(ROOT)
