#!/usr/bin/env python3
"""Record every combination the web lab offers: retry or not, and what the shop writes in the request."""
from collections import Counter
from datetime import date
import json
from pathlib import Path
import random
import subprocess
import sys
import threading
import time

from lab import config as c
from lab.link import Link
from lab.service import http, traffic

RETRY, KEYS = (False, True), ("none", "attempt", "order")
# Chosen before the runs and the same in all of them; the second attempt always gets through.
LOST_REQUESTS, LOST_REPLIES = (5, 9), (3, 6, 10)
NUMBERS = random.Random(53).sample(range(100, 1000), 2 * c.ORDERS)
EVENTS = {"call": "send", "key": "send", "retry": "send", "retry-key": "send", "extra": "dispatch",
          "timeout": "timeout", "reply": "reply", "unknown": "unknown"}


def number(preset, order, attempt):
    """A random number, so the provider cannot guess that two of them belong to one order."""
    if preset != "none":
        return str(NUMBERS[order - 1 + (c.ORDERS if preset == "attempt" and attempt > 1 else 0)])


def record(retry, key):
    provider = subprocess.Popen([sys.executable, "-m", "lab.provider"], cwd=Path(__file__).resolve().parent,
                                stdout=subprocess.PIPE, text=True)
    try:
        port = int(provider.stdout.readline())
        http(port, "/reset", dict(late=[], slow=None))
        with Link(port, LOST_REQUESTS, LOST_REPLIES) as link:
            threading.Thread(target=link.serve_forever, daemon=True).start()
            log, start = [], time.monotonic_ns()
            traffic(link.server_port, key, log, attempts=1 + retry, make_key=number, strict=False)
            link.shutdown()
        rows = [(stamp, order, kind, data.get("key") or data.get("dispatch"))
                for stamp, order, kind, _, _, data in log if kind in EVENTS]
        rows += link.events + [tuple(row) for row in http(port, "/ledger")]
    finally:
        provider.terminate()
        provider.wait()
    events = [[(stamp - start) // 1_000_000, order, EVENTS.get(kind, kind)] + ([value] if value else [])
              for stamp, order, kind, value in sorted(rows, key=lambda row: row[0])]
    count = Counter(kind for _, _, kind, *_ in events)
    homes = Counter(order for _, order, kind, *_ in events if kind == "dispatch")
    assert count["lost-request"] == len(LOST_REQUESTS) and count["lost-reply"] == len(LOST_REPLIES)
    assert count["timeout"] == len(LOST_REQUESTS + LOST_REPLIES), "A reply took longer than 0.5 s: the computer is busy. Run it again."
    assert count["send"] - count["lost-request"] == count["dispatch"] + count["replay"]
    assert count["dispatch"] + count["replay"] - count["lost-reply"] == count["reply"]
    return dict(retry=retry, key=key, couriers=count["dispatch"], none=c.ORDERS - len(homes),
                two=sum(n > 1 for n in homes.values()), requests=count["send"], replies=count["reply"],
                ms=events[-1][0], events=events)


if __name__ == "__main__":
    if sys.version_info < (3, 11):
        sys.exit("Python 3.11 or newer is required")
    runs = [record(retry, key) for retry in RETRY for key in KEYS]
    for run in runs:
        print({k: v for k, v in run.items() if k != "events"})
    path = Path(__file__).resolve().parent / "flow" / "lab.json"
    path.write_text(json.dumps(dict(recorded=date.today().isoformat(), homes=c.ORDERS, runs=runs),
                               separators=(",", ":")) + "\n")
    print(path, path.stat().st_size)
