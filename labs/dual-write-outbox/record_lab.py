#!/usr/bin/env python3
"""Record every combination the web lab offers: three ways to handle a new order, shipping with and without a memory.

The programs really exit at the chosen points and are started again. Every combination runs REPEATS times;
the run with the middle waiting time is saved. `python3 record_lab.py --dry` only prints the numbers.
"""
import asyncio
from collections import Counter
from datetime import date
import json
import os
from pathlib import Path
import sys
import tempfile
import time

from lab import services
from lab.config import DEFAULTS
from lab.wire import Disconnected, call

ROOT = Path(__file__).resolve().parent
WAYS = {"save": "db-first", "tell": "publish-first", "note": "outbox"}
ORDERS, GAP, RESTART, REPEATS = 12, .25, .5, 10
# Chosen before the runs and the same in all of them. Each program goes down once per listed order: the shop after
# the first thing it does with the order, the helper after telling shipping and before crossing out the note.
CRASHES = dict(orders=(2, 9), relay=(4, 7, 11))
MOMENTS = dict(orders=("commit", "published"), relay=("published",))
WHO = dict(orders="shop", relay="helper", shipping="shipping")
KINDS = dict(place="order", commit="saved", poll="take", publish="send", marked="marked")
LOG = "notes.jsonl"


def write(directory, name, kind, number=0, data=None):
    with open(directory / LOG, "a") as log:
        log.write(json.dumps([time.monotonic(), name, kind, number, data]) + "\n")


def note(self, kind, event_id, **data):
    """The services call this after every step. The log is a file, because a program that goes down loses its memory."""
    name = type(self).__name__.lower()
    write(self.directory, name, kind, event_id, data)
    down = self.directory / f"{name}-{event_id}.down"
    if kind in MOMENTS.get(name, ()) and event_id in CRASHES[name] and not down.exists():
        down.touch()
        write(self.directory, name, "down")
        os._exit(1)


class Program:
    """Starts a service and starts it again after every crash."""

    def __init__(self, directory, name):
        self.directory, self.name = directory, name
        self.up = asyncio.Event()

    async def start(self):
        self.process = await asyncio.create_subprocess_exec(
            sys.executable, __file__, "--service", str(self.directory), self.name, cwd=ROOT,
            env=dict(os.environ, PYTHONDONTWRITEBYTECODE="1"))
        while True:
            try:
                await call(self.directory, self.name, "ready")
                break
            except OSError:
                await asyncio.sleep(.01)
        self.up.set()

    async def watch(self):
        while True:
            assert await self.process.wait() == 1, f"{self.name} stopped by itself"
            self.up.clear()
            await asyncio.sleep(RESTART)
            await self.start()


async def record(way, memory):
    with tempfile.TemporaryDirectory(prefix="outbox-", dir="/tmp") as folder:
        directory = Path(folder)
        (directory / "settings.json").write_text(json.dumps(DEFAULTS | dict(mode=WAYS[way], dedup=memory)))
        names = ["broker", "orders", "shipping"] + ["relay"] * (way == "note")
        programs = {name: Program(directory, name) for name in names}
        ask = lambda name: call(directory, name, "snapshot")
        watchers = []
        try:
            for program in programs.values():
                await program.start()
                watchers.append(asyncio.create_task(program.watch()))
            for number in range(1, ORDERS + 1):
                await programs["orders"].up.wait()
                event = dict(id=number, order_id=number, version=1, status="placed", fault=True, paired=False,
                             created=time.monotonic())
                try:
                    assert await call(directory, "orders", "write", event=event)
                except (Disconnected, OSError):
                    programs["orders"].up.clear()
                await asyncio.sleep(GAP)
            deadline = time.monotonic() + 10
            while True:
                for program in programs.values():
                    await program.up.wait()
                try:
                    shop, broker, shipping = [await ask(name) for name in ("orders", "broker", "shipping")]
                    if not shop["backlog"] and broker["acked"] == broker["published"]:
                        break
                except (Disconnected, OSError):
                    pass
                assert time.monotonic() < deadline, "the run does not end"
                await asyncio.sleep(.05)
            for task in watchers:
                assert not task.done() or task.result()
        finally:
            for task in watchers:
                task.cancel()
            # The broker goes last: shipping keeps asking it for messages.
            for program in reversed(programs.values()):
                if program.process.returncode is None:
                    program.process.terminate()
                await program.process.wait()
        notes = [json.loads(line) for line in (directory / LOG).read_text().splitlines()]
    return summarize(way, memory, notes, shop, broker, shipping)


def summarize(way, memory, notes, shop, broker, shipping):
    events, started = [], set()
    for stamp, name, kind, number, data in notes:
        if name in WHO and kind in ("start", "down"):
            if kind == "down" or name in started:
                events.append([stamp, WHO[name], "up" if kind == "start" else kind, 0])
            started.add(name)
        elif name == "shipping" and kind == "apply":
            events.append([stamp, "shipping", "parcel" if data["applied"] else "repeat", number])
        elif name in WHO and kind in KINDS:
            events.append([stamp, WHO[name], KINDS[kind], number])
    events.sort(key=lambda event: event[0])
    start = events[0][0]
    events = [[round((stamp - start) * 1000), *rest] for stamp, *rest in events]

    # The result comes from the databases; the events must tell the same story.
    saved = {row["order_id"] for row in shop["orders"]}
    parcels = Counter({row["order_id"]: row["count"] for row in shipping["shipment_counts"]})
    count = Counter((who, kind) for _, who, kind, _ in events)
    assert saved == {number for _, _, kind, number in events if kind == "saved"}
    assert parcels == Counter(number for _, _, kind, number in events if kind == "parcel")
    assert broker["published"] == count["shop", "send"] + count["helper", "send"]
    assert count["shop", "down"] == count["shop", "up"] == len(CRASHES["orders"])
    assert count["helper", "down"] == count["helper", "up"] == (len(CRASHES["relay"]) if way == "note" else 0)
    first = {}
    for stamp, who, kind, number in events:
        if kind == "parcel":
            first.setdefault(number, stamp)
    waits = [first[number] - stamp for stamp, _, kind, number in events if kind == "order" and number in first]
    return dict(way=way, memory=memory, orders=len(saved), parcels=parcels.total(), missing=len(saved - parcels.keys()),
                stray=len(parcels.keys() - saved), extra=sum(n - 1 for n in parcels.values()), messages=broker["published"],
                usual=sorted(waits)[len(waits) // 2], wait=max(waits), events=events)


async def main(dry):
    runs, counts = [], ("orders", "parcels", "missing", "stray", "extra", "messages")
    for memory in (False, True):
        for way in WAYS:
            series = sorted([await record(way, memory) for _ in range(REPEATS)], key=lambda run: run["wait"])
            run = series[REPEATS // 2]
            # The crashes are set in advance, so only the times may differ.
            assert all(other[key] == run[key] for other in series for key in counts)
            spread = {key: [min(r[key] for r in series), max(r[key] for r in series)] for key in ("usual", "wait")}
            runs.append(run | dict(spread=spread))
            print(way, memory, {key: run[key] for key in (*counts, "usual", "wait")}, spread, flush=True)
    if not dry:
        path = ROOT / "flow" / "lab.json"
        path.write_text(json.dumps(dict(recorded=date.today().isoformat(), orders=ORDERS, runs=runs),
                                   separators=(",", ":")) + "\n")
        print(path, path.stat().st_size)


if __name__ == "__main__":
    if sys.version_info < (3, 11):
        sys.exit("Python 3.11 or newer is required")
    if sys.argv[1:2] == ["--service"]:
        services.Service.note = note
        write(Path(sys.argv[2]), sys.argv[3], "start")
        asyncio.run(services.main(Path(sys.argv[2]), sys.argv[3]))
    else:
        asyncio.run(main("--dry" in sys.argv))
