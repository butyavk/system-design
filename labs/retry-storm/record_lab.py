#!/usr/bin/env python3
"""Record every combination the web lab offers: who retries, and with or without pauses.

Needs the packages from requirements.txt: `.venv/bin/python record_lab.py`, after ./run.sh has made the environment.
`record_lab.py 5` repeats every combination five times and prints the spread without saving anything;
`record_lab.py 5 budget` does it for one way to retry: both, site or budget.
"""
import asyncio
from bisect import bisect_right
from collections import defaultdict, deque
from datetime import date
import json
import os
from pathlib import Path
import random
import socket
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parent
# The same experiment as in record_flow.py. People come at random, but at the same moments in every run.
SEED, LEAD, STALL, OBSERVE = 63016, 10, 5, 50
WHO = {"both": dict(client_retries=3), "site": dict(client_retries=0), "budget": dict(client_retries=0, budget=1)}
WHEN = {"now": "none", "later": "exp"}
RATE, SITE_WAITS, WORK, STEP = 14, 500, 100, 500
rng, ARRIVALS = random.Random(SEED), []
while (came := (ARRIVALS or [0])[-1] + rng.expovariate(RATE)) < LEAD + STALL + OBSERVE:
    ARRIVALS.append(came)


class Tape:
    """Takes the place of the panel's own recording, but keeps every event of every person."""

    def __init__(self, front, back):
        self.preset, self.settings, self.events, self.states = "lab", {}, defaultdict(list), []
        self.cursors = {"front": front["cursor"], "back": back["cursor"]}
        self.people, self.name = 0, f"{time.monotonic():.3f}"

    def enroll(self):
        self.people += 1
        trace = f"{self.name}:{self.people}"
        self.event(trace, "came")
        return trace

    def event(self, trace, kind, **data):
        self.keep(trace, time.monotonic(), kind)

    def keep(self, trace, stamp, kind):
        # The servers may still be dropping requests of the previous run.
        name, person = trace.split(":")
        if name == self.name:
            self.events[int(person)].append((stamp, kind))

    def observe(self, client, front, back):
        for name, part in (("front", front), ("back", back)):
            self.cursors[name] = part["cursor"]
            for trace, stamp, kind, _data in part["events"]:
                self.keep(trace, stamp, kind)
        self.states.append((time.monotonic(), back["stall"], back["counts"]))

    def view(self, live=False):
        return {}


async def lateness(worst):
    while True:
        before = time.monotonic()
        await asyncio.sleep(.02)
        worst[0] = max(worst[0], time.monotonic() - before - .02)


async def record(panel, who, when):
    await panel.reset()
    panel.config.current.update(front_retries=3, backoff=WHEN[when], **WHO[who])
    await asyncio.sleep(1)
    tape, worst = Tape(*await panel.flow_snapshots()), [0]
    panel.recording = tape
    clock = asyncio.create_task(lateness(worst))
    start = time.monotonic()

    async def crowd():
        people = []
        for came in ARRIVALS:
            await asyncio.sleep(start + came - time.monotonic())
            people.append(asyncio.create_task(panel.user_request()))
        await asyncio.gather(*people)

    async def freeze():
        await asyncio.sleep(start + LEAD - time.monotonic())
        await panel.trigger(panel.Trigger(name="backend_stall", seconds=STALL))

    await asyncio.gather(crowd(), freeze())
    # The panel collects the servers' events every 0.1 s.
    await asyncio.sleep(1)
    clock.cancel()
    async with panel.flow_gate:
        panel.recording = None
    late = round(worst[0] * 1000)
    # A gap in the snapshots means that the servers were starved of CPU.
    gap = round(max(b[0] - a[0] for a, b in zip(tape.states, tape.states[1:])) * 1000)
    if late >= 60 or gap >= 400:
        print(f"Discarded {who}/{when}: the generator was {late} ms late, the servers were silent for {gap} ms", file=sys.stderr, flush=True)
        return None
    run = digest(tape, start, who, when)
    # Before the freeze the service has room to spare; errors there mean that the computer was too busy.
    if early := sum(not p["ok"] and p["came"] < run["freeze"] - 1000 for p in run["people"]):
        print(f"Discarded {who}/{when}: {early} errors before the freeze", file=sys.stderr, flush=True)
        return None
    return run


def digest(tape, start, who, when):
    ms = lambda stamp: round((stamp - start) * 1000)
    stalled = [ms(stamp) for stamp, stall, _ in tape.states if stall]
    freeze, heal = stalled[0], next(ms(stamp) for stamp, stall, _ in tape.states if not stall and ms(stamp) > stalled[-1])
    people, attempts = [], []
    for person, events in sorted(tape.events.items()):
        calls, sent, reached, queued, end = [], [], [], deque(), None
        for stamp, kind in sorted(events):
            t = ms(stamp)
            if kind in ("client_send", "client_retry"):
                calls.append(t)
            elif kind in ("user_ok", "user_error", "user_timeout"):
                end = t if kind == "user_ok" else -t
            elif kind in ("front_send", "front_retry"):
                sent.append(t)
            elif kind == "back_overflow":
                reached.append(dict(at=t, start=None, refused=True))
            elif kind == "back_queue":
                reached.append(dict(at=t, start=None, refused=False))
                queued.append(reached[-1])
            elif kind == "back_start":
                # The line is first in, first out; a request that did not wait has no event of its own.
                if queued:
                    queued.popleft()["start"] = t
                else:
                    reached.append(dict(at=t, start=t, refused=False))
        assert end and len(sent) == len(reached), f"person {person}: {len(sent)} sent, {len(reached)} arrived"
        people.append(dict(came=round(ARRIVALS[person - 1] * 1000), end=abs(end), ok=end > 0, calls=calls, sent=len(sent)))
        for at, request in zip(sent, reached):
            begun = request["start"]
            done = begun and (heal if freeze - WORK <= begun < heal else begun) + WORK
            # Work that was almost done when the server froze still went out: the person has the answer.
            if done and end > 0 and at == sent[-1]:
                done = min(done, end)
            attempts.append(dict(request, person=person - 1, sent=at, done=done, gone=at + SITE_WAITS))
    attempts.sort(key=lambda a: a["at"])
    counts = tape.states[-1][2]
    assert len(attempts) == counts["arrived"] and sum(a["refused"] for a in attempts) == counts.get("overflow", 0)
    failed = [p for p in people if not p["ok"]]
    # The service is back when everyone who comes gets an answer again.
    back = failed[-1]["came"] if failed[-1]["came"] < people[-1]["came"] - 5000 else None
    return dict(who=who, when=when, freeze=freeze, heal=heal, back=back, sent=len(attempts), ok=len(people) - len(failed),
                people=people, attempts=attempts)


def series(run):
    """What the counters showed every half a second."""
    people, attempts, rows = run["people"], run["attempts"], []
    calls = sorted(t for p in people for t in p["calls"])
    for t in range(0, max(p["end"] for p in people) + STEP, STEP):
        here = [a for a in attempts if a["at"] <= t]
        line = [a for a in here if not a["refused"] and (a["start"] is None or a["start"] > t)]
        done = [a for a in here if a["done"] and a["done"] <= t]
        late = sum(a["done"] > a["gone"] for a in done)
        rows.append([bisect_right(calls, t), len(here), sum(a["refused"] for a in here), len(line),
                     sum(a["gone"] <= t for a in line), len(done) - late, late])
    return [list(column) for column in zip(*rows)]


def story(run, index):
    """One person with every request sent for them."""
    person = run["people"][index]
    return dict(index=index, calls=person["calls"], requests=[[a["sent"], a["at"], a["start"], a["done"], int(a["refused"])]
                                                              for a in run["attempts"] if a["person"] == index])


def compact(run):
    people, attempts, heal = run["people"], run["attempts"], run["heal"]
    failed = [i for i, p in enumerate(people) if not p["ok"]]
    # The first request the server finishes after the repair, and the first person who comes after it.
    served = min((a for a in attempts if a["done"] and a["start"] >= heal), key=lambda a: a["start"])
    stories = dict(first=story(run, next(i for i in failed if people[i]["came"] > run["freeze"])), served=story(run, served["person"]),
                   after=story(run, next(i for i, p in enumerate(people) if p["came"] > heal)))
    if run["back"]:
        stories["back"] = story(run, failed[-1] + 1)
        stories["single"] = story(run, next(i for i in failed if people[i]["sent"] == 1))
    keep = {k: run[k] for k in ("who", "when", "freeze", "heal", "back", "sent", "ok")}
    return dict(keep, took=[(p["end"] - p["came"]) * (1 if p["ok"] else -1) for p in people],
                asked=[p["sent"] for p in people], series=series(run), stories=stories)


async def measure(panel, who, when):
    for _ in range(8):
        if run := await record(panel, who, when):
            return run
    sys.exit("The computer is too busy for a clean recording")


async def main(repeats, only):
    import uvicorn
    from panel import main as panel
    port = int(os.environ["PANEL_URL"].rsplit(":", 1)[1])
    server = uvicorn.Server(uvicorn.Config(panel.app, host="127.0.0.1", port=port, log_level="warning"))
    serving = asyncio.create_task(server.serve())
    while not server.started or await panel.flow_snapshots() is None:
        await asyncio.sleep(.2)
    runs = []
    for who in WHO:
        for when in WHEN:
            if only and only != who:
                continue
            series = [await measure(panel, who, when) for _ in range(repeats or 1)]
            runs.append(series[0])
            spread = {k: "–".join(map(str, sorted({f([r[k] for r in series]) for f in (min, max)}))) for k in ("sent", "ok")}
            back = sorted(round((r["back"] - r["heal"]) / 1000, 1) for r in series if r["back"])
            print(who, when, len(ARRIVALS), "people", spread, "back after", back or "never", flush=True)
    if not repeats:
        path = ROOT / "flow" / "lab.json"
        path.write_text(json.dumps(dict(recorded=date.today().isoformat(), step=STEP, end=(LEAD + STALL + OBSERVE) * 1000,
                                        came=[round(came * 1000) for came in ARRIVALS], runs=[compact(r) for r in runs]), separators=(",", ":")) + "\n")
        print(path, path.stat().st_size, flush=True)
    server.should_exit = True
    # The panel's background tasks sometimes miss their cancellation; the recording is already saved.
    await asyncio.wait({serving}, timeout=5)


if __name__ == "__main__":
    if sys.version_info < (3, 11):
        sys.exit("Python 3.11 or newer is required")
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    # Its own port and socket folder: a running panel is not disturbed.
    with tempfile.TemporaryDirectory() as folder:
        os.environ.update(PANEL_URL=f"http://127.0.0.1:{port}", LAB_RUN=folder, PYTHONPATH=str(ROOT), PYTHONDONTWRITEBYTECODE="1")
        sys.dont_write_bytecode = True
        sys.path.insert(0, str(ROOT))
        services = [subprocess.Popen([sys.executable, "-m", "uvicorn", "--log-level", "warning", "--timeout-graceful-shutdown", "2",
                                      f"{name}.main:app", "--uds", f"{folder}/{name}.sock"], cwd=ROOT, stderr=subprocess.DEVNULL) for name in ("backend", "frontend")]
        try:
            asyncio.run(main(int(sys.argv[1]) if len(sys.argv) > 1 else 0, sys.argv[2] if len(sys.argv) > 2 else None))
        finally:
            for service in services:
                service.terminate()
            for service in services:
                service.wait()
