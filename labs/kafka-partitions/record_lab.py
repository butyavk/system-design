#!/usr/bin/env python3
"""Record every combination the web lab offers: what stays in one queue, four or eight workers.

`python3 record_lab.py 40` runs forty other streams of orders and prints the spread without saving anything.
"""
import asyncio
import json
import os
import subprocess
import sys
import tempfile
from datetime import date
from pathlib import Path

from lab import config as c
from lab import wire
from lab.producer import StepProducer

ROOT = Path(__file__).resolve().parent
ROUTES, WORKERS = ("store", "any", "order"), (4, 8)
SERVICES = ("broker", "sink", *c.WORKERS[:max(WORKERS)])
# Of sixty streams this one has the median number of mixed-up orders.
SEED = 36
# Three seconds without a new status is late; a worker busy for less than a quarter of the run is idle.
LATE, IDLE = 60, .25


class Recorder:
    def __init__(self, folder):
        self.folder, self.epoch = Path(folder), 0

    async def rpc(self, service, op, **fields):
        reply = await wire.call(self.folder, service, op, timeout=30, epoch=self.epoch, **fields)
        if reply["epoch"] != self.epoch or "error" in reply:
            sys.exit(f"{service}: {reply}")
        return reply

    async def record(self, route, workers, seed):
        # No evictions: a long poll interval keeps group membership out of this experiment.
        settings = c.DEFAULTS | dict(consumers=workers, poll=160, route=route)
        self.epoch += 1
        for service in SERVICES:
            await self.rpc(service, "reset", settings=settings)
        producer = StepProducer(settings, seed)
        events, begun, free = {}, {}, [0] * workers
        tick = done = 0  # `done` also numbers the events as the sink gets them: several may end in one tick
        while done < len(producer.events):
            arrivals = producer.step(tick)
            for queue, (number, _, _, made, order, step) in arrivals:
                events[number] = [order, step, queue, made]
            broker = await self.rpc("broker", "step", tick=tick, arrivals=arrivals)
            # Ties are broken as in the panel: the result does not depend on who answers first.
            jobs = sorted(broker["jobs"].items(), key=lambda job: (int(job[0]) - tick) % len(c.WORKERS))
            results = await asyncio.gather(*(self.rpc(c.WORKERS[int(w)], "work", tick=tick, **job) for w, job in jobs))
            finished = []
            for (worker, job), result in zip(jobs, results):
                assert broker["source"][worker] == int(worker)
                for event in result["events"]:
                    start = max(job["lease"], free[int(worker)])
                    events[event[0]] += [start, tick, done + len(finished)]
                    free[int(worker)] = tick
                    finished.append(event)
            await self.rpc("sink", "apply", events=finished)
            await self.rpc("broker", "finish", tick=tick,
                           progress=[(int(w), result["done"]) for (w, _), result in zip(jobs, results)])
            done += len(finished)
            tick += 1
        end = tick - 1
        seen = await self.rpc("sink", "orders")
        rows = [events[number] for number in sorted(events)]
        busy = [sum(e[5] - e[4] for e in rows if e[2] == worker) / end for worker in range(workers)]
        return dict(route=route, workers=workers, end=end, wait=max(e[5] - e[3] for e in rows),
                    late=len({e[0] for e in rows if e[5] - e[3] > LATE}), mixed=len(seen["mixed"]),
                    wrong=sum(step != 2 for step in seen["status"].values()), overtaken=len(seen["overtaken"]),
                    idle=sum(share < IDLE for share in busy), events=rows), producer.stores


async def main(folder, repeats):
    recorder = Recorder(folder)
    for service in SERVICES:
        for _ in range(100):
            try:
                await wire.call(recorder.folder, service, "ping")
                break
            except OSError:
                await asyncio.sleep(.05)
    runs, seeds = [], [*range(1, repeats + 1)] or [SEED]
    for route in ROUTES:
        for workers in WORKERS:
            series = [await recorder.record(route, workers, seed) for seed in seeds]
            runs.append(series[0][0])
            print(route, workers, {key: "–".join(map(str, sorted({f([r[key] for r, _ in series]) for f in (min, max)})))
                                   for key in ("end", "wait", "late", "mixed", "wrong", "overtaken", "idle")}, flush=True)
    if not repeats:
        path = ROOT / "flow" / "lab.json"
        path.write_text(json.dumps(dict(recorded=date.today().isoformat(), tick=round(c.TICK * 1000), late=LATE, idle=IDLE,
                                        hot=c.HOT_STORE, stores=series[0][1], runs=runs), separators=(",", ":")) + "\n")
        print(path, path.stat().st_size)


if __name__ == "__main__":
    if sys.version_info < (3, 11):
        sys.exit("Python 3.11 or newer is required")
    # Its own socket folder: a running panel is not disturbed.
    with tempfile.TemporaryDirectory() as folder:
        env = dict(os.environ, LAB_RUN=folder, PYTHONDONTWRITEBYTECODE="1")
        services = [subprocess.Popen([sys.executable, "-m", "lab.services", name], env=env, cwd=ROOT) for name in SERVICES]
        try:
            asyncio.run(main(folder, int(sys.argv[1]) if len(sys.argv) > 1 else 0))
        finally:
            for service in services:
                service.terminate()
            for service in services:
                service.wait()
