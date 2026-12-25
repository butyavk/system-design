#!/usr/bin/env python3
"""Record every combination the web lab offers: four ways to read, an ordinary day and a copy that is 3 s behind.

Twelve people save a new name one after another and reload the page three times each.
"""
import asyncio
from datetime import date
import json
from pathlib import Path
import shutil
import sys
import tempfile
import time

from lab.config import APPS, DEFAULTS, STORES
from lab.services import UNAVAILABLE
from lab.wire import call

PEOPLE, LOADS = 12, 3
SAVE_EVERY = .15
# The first reload comes 0.05 to 0.6 s after the save, in a mixed order; the next ones 0.5 s after the page has opened.
FIRST = [round(.05 + .05 * (i * 5 % PEOPLE), 2) for i in range(PEOPLE)]
PAUSE = .5
# Every page takes a store the same time. The primary has one slot for reads: it also has the site's writes to do.
SITE = dict(base_ms=270, jitter_ms=60, spike_ms=2700, window_ms=1000, wait_ms=0,
            read_ms=120, slots=dict(zip(STORES, (1, 4, 4))))
RULES = dict(any="round-robin", window="window", primary="primary", caught="seen-lsn")
LAGS = dict(usual="none", late="spike")


async def record(rule, lag):
    directory = Path(tempfile.mkdtemp(prefix="repl-", dir="/tmp"))
    config = DEFAULTS | SITE | dict(route=RULES[rule], fault=LAGS[lag])
    processes = [await asyncio.create_subprocess_exec(sys.executable, "-m", "lab.services", str(directory), name,
                                                      cwd=Path(__file__).resolve().parent) for name in (*STORES, *APPS)]
    try:
        async with asyncio.timeout(15):
            for name in (*STORES, *APPS):
                while True:
                    try:
                        await call(directory, name, "ping" if name in APPS else "position")
                        break
                    except UNAVAILABLE:
                        await asyncio.sleep(.02)
        for store in STORES:
            await call(directory, store, "configure", config=config, trigger=0)
        start = time.monotonic() + .1

        def ms(t):
            return round((t - start) * 1000)

        async def ask(op, person, turn, **data):
            return await call(directory, APPS[turn % 2], op, timeout=10, user=person, turn=turn, leader=STORES[0],
                              replicas=STORES[1:], config=config, trace=True, **data)

        async def visit(person):
            await asyncio.sleep(start + SAVE_EVERY * person - time.monotonic())
            reply = await ask("write", person, person, name=f"Name {person + 1}")
            saved, written = time.monotonic(), reply["lsn"]
            # Saves come one by one, so a person and their save share one number.
            assert written == person + 1, "The saves came out of order: the computer is busy. Run it again."
            commit = next(e["t"] for e in reply["trace"] if e["type"] == "commit")
            loads, pause = [], FIRST[person]
            for turn in range(person, person + LOADS):
                await asyncio.sleep(pause)
                sent = time.monotonic()
                reply = await ask("read", person, turn, written=written, seen=written, saved_at=saved)
                opened = time.monotonic()
                loads.append(dict(sent=ms(sent), store=STORES.index(reply["store"]), arrived=ms(reply["arrived"]),
                                  started=ms(reply["started"]), left=ms(reply["at"]), opened=ms(opened),
                                  fresh=reply["version"] >= written,
                                  asked=[reply["asked"][s] for s in STORES[1:]] if reply["asked"] else None))
                pause = PAUSE
            return ms(commit), loads

        visits = await asyncio.gather(*(visit(person) for person in range(PEOPLE)))
        applied = []
        for store in STORES[1:]:
            while (await call(directory, store, "position"))["lsn"] < PEOPLE:
                await asyncio.sleep(.05)
            times = await call(directory, store, "applied", lsns=list(range(1, PEOPLE + 1)))
            applied.append([ms(times[str(n)]) for n in range(1, PEOPLE + 1)])
    finally:
        for process in processes:
            process.kill()
        await asyncio.gather(*(process.wait() for process in processes))
        shutil.rmtree(directory)

    pages = [load for _, loads in visits for load in loads]
    assert len(pages) == PEOPLE * LOADS
    return dict(rule=rule, lag=lag,
                old=sum(not all(p["fresh"] for p in loads) for _, loads in visits),
                back=sum(any(a["fresh"] and not b["fresh"] for a, b in zip(loads, loads[1:])) for _, loads in visits),
                pages=sum(not p["fresh"] for p in pages),
                primary=sum(p["store"] == 0 for p in pages),
                longest=max(p["opened"] - p["sent"] for p in pages),
                saves=[commit for commit, _ in visits], applied=applied, people=[loads for _, loads in visits])


async def main():
    if sys.version_info < (3, 11):
        sys.exit("Python 3.11 or newer is required")
    runs = [await record(rule, lag) for rule in RULES for lag in LAGS]
    for run in runs:
        behind = [[a - s for a, s in zip(times, run["saves"])] for times in run["applied"]]
        print({k: v for k, v in run.items() if type(v) in (str, int)},
              "behind, ms:", *(f"{min(b)}-{max(b)}" for b in behind), flush=True)
    path = Path(__file__).resolve().parent / "flow" / "lab.json"
    if "--dry" in sys.argv:
        return
    path.write_text(json.dumps(dict(recorded=date.today().isoformat(), runs=runs), separators=(",", ":")) + "\n")
    print(path, path.stat().st_size)


if __name__ == "__main__":
    asyncio.run(main())
