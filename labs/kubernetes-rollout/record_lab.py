#!/usr/bin/env python3
"""Record the four combinations the web lab offers: when a new pod gets traffic, how an old one leaves.

`python3 record_lab.py 15` repeats every combination 15 times and prints the spread without saving anything.
"""
import asyncio
from datetime import date
import json
import os
from pathlib import Path
import statistics
import sys
import tempfile
import time

LAB = Path(__file__).resolve().parent
START = {"now": {}, "ready": dict(readiness=True)}
LEAVE = {"kill": {}, "finish": dict(prestop=True, drain=True)}
# No pod is slow enough for a timeout: it means that the computer itself could not keep up.
KIND = dict(ok="ok", cold="cold", refused="refused", dropped="dropped", timeout="timeout")
# Traffic starts a little before the update and goes on until the slowest one is over.
BEFORE, AFTER = 500, 7000
REPEATS = 15


class Recorder:
    """Everything the people and the pods went through, in milliseconds from the start of the update."""

    def __init__(self):
        self.people, self.pods, self.lag = {}, {}, 0

    def started(self, cluster):
        self.cluster = cluster
        self.watcher = asyncio.create_task(self.watch())

    def sample(self, cluster, now):
        pass

    async def watch(self):
        """The controller notes most moments itself; a warm pod and a dead one are only seen by looking."""
        last = time.monotonic()
        while True:
            for pod in self.cluster.pods.values():
                seen = self.pods.setdefault(pod.name, {})
                if pod.warm:
                    seen.setdefault("warm", self.cluster.now())
                if pod.sigterm_sent and not pod.alive():
                    seen.setdefault("dead", self.cluster.now())
            await asyncio.sleep(.003)
            now = time.monotonic()
            self.lag, last = max(self.lag, (now - last) * 1000 - 3), now

    def reply(self, serial, sent, pod, now, result):
        self.people[serial] = (sent, now, KIND[result], pod)


async def record(start, leave):
    recorder = Recorder()
    cluster = Cluster(c.settings(START[start] | LEAVE[leave]), recorder)
    try:
        await cluster.prepare()
        await cluster.run()
        await asyncio.wait(cluster.terminations, timeout=5)
        await asyncio.sleep(.02)
    finally:
        recorder.watcher.cancel()
        await cluster.shutdown()
    began = next(t for t, kind, _ in cluster.events if kind == "rollout")
    ms = lambda t: None if t is None else round(t - began)
    number = {name: i for i, name in enumerate(c.PODS)}
    people = [[ms(sent), end - sent, kind, number[pod]] for _, (sent, end, kind, pod) in sorted(recorder.people.items())]
    pods = []
    for name in c.PODS:
        pod, seen = cluster.pods[name], recorder.pods[name]
        at = lambda *kinds: next((ms(t) for t, kind, _ in pod.events if kind in kinds), None)
        first = min((p[0] for p in people if p[3] == number[name] and p[2] == "ok"), default=None)
        fresh = pod.version == "v2"
        # The controller asks a pod whether it is warm every 50 ms; an answered request may prove it earlier.
        pods.append(dict(created=at("create"), started=at("started"), warm=min(ms(seen["warm"]), first) if fresh else None,
                         added=at("endpoint-add"), removed=at("endpoint-remove"), stop=at("terminate"),
                         killed=at("sigterm"), dead=ms(seen.get("dead")), busy=pod.at_term))
    count = lambda *kinds: sum(p[2] in kinds for p in people)
    alive = lambda t: sum((p["created"] is None or p["created"] <= t) and (p["dead"] is None or p["dead"] > t) for p in pods)
    result = dict(start=start, leave=leave, errors=len(people) - count("ok"), cold=count("cold"), dropped=count("dropped"),
                  refused=count("refused"), took=ms(cluster.complete_at), people=people, pods=pods)
    if recorder.lag >= 25 or count("timeout"):
        return None, recorder.lag
    # An error on a new pod means it was cold, an error on an old one means it was gone.
    assert all((kind == "cold") == (pod >= c.REPLICAS) for _, _, kind, pod in people if kind != "ok"), result
    assert result["cold"] == 0 or start == "now", result
    assert min(map(alive, range(5, result["took"], 5))) > c.REPLICAS or leave == "kill", result
    assert cluster.complete_at and all(p["dead"] is not None for p in pods[:c.REPLICAS]), result
    return result, recorder.lag


async def measure(start, leave):
    for _ in range(20):
        run, lag = await record(start, leave)
        if run:
            return run
        print(f"Discarded {start}/{leave}: the recorder was {lag:.0f} ms late", file=sys.stderr)
    sys.exit("The computer is too busy for a clean recording")


async def main(repeats):
    runs = []
    for start in START:
        for leave in LEAVE:
            series = [await measure(start, leave) for _ in range(repeats or REPEATS)]
            keys = ("errors", "cold", "dropped", "refused", "took")
            # The typical run: the middle number of errors, and among such runs the most usual duration.
            middle = {k: statistics.median_low(r[k] for r in series) for k in ("errors", "took")}
            run = min(series, key=lambda r: (abs(r["errors"] - middle["errors"]), abs(r["took"] - middle["took"])))
            run["spread"] = {k: [min(r[k] for r in series), max(r[k] for r in series)] for k in keys}
            runs.append(run)
            print(start, leave, {k: run[k] for k in keys}, run["spread"], flush=True)
            print("  ", run["pods"], flush=True)
    if not repeats:
        path = LAB / "flow" / "lab.json"
        path.write_text(json.dumps(dict(recorded=date.today().isoformat(), repeats=REPEATS, rate=c.RATE, warmup=c.WARMUP_MS,
                                        delay=c.ENDPOINT_DELAY_MS, slow=c.SLOW_MS, pause=c.PRESTOP_MS, runs=runs),
                                   separators=(",", ":")) + "\n")
        print(path, path.stat().st_size)


if __name__ == "__main__":
    if sys.version_info < (3, 11):
        sys.exit("Python 3.11 or newer is required")
    # Its own socket folder: a running panel is not disturbed.
    with tempfile.TemporaryDirectory() as folder:
        os.environ |= {"LAB_RUN": folder, "PYTHONDONTWRITEBYTECODE": "1"}
        sys.dont_write_bytecode = True
        from lab import config as c
        from lab.cluster import Cluster
        c.TRIGGER_MS, c.MAX_MS = BEFORE, BEFORE + AFTER
        asyncio.run(main(int(sys.argv[1]) if len(sys.argv) > 1 else 0))
