#!/usr/bin/env python3
"""Record every combination the web lab offers: three ways to sell, one or four servers."""
import json
import sys
from datetime import date
from pathlib import Path

from lab.sale import BUYERS, CAPACITY, Sale

RULES, SERVERS = ("read", "recheck", "atomic"), (4, 1)


def trace(events):
    """Drop what the page can derive: the click, the reply and the server."""
    return [[e["t"], e["type"], *e.get("data", {}).values()] for e in events if e["type"] not in ("send", "reply")]


def record(rule, servers):
    sale = Sale(rule, apps=servers)
    sale.run()
    last = sale.samples[-1]
    assert last["done"] == BUYERS and last["sold"] + last["refused"] == BUYERS
    waits = [e["data"]["ms"] for events in sale.events.values() for e in events if e["type"] == "acquired"]
    return dict(rule=rule, servers=servers, sold=last["sold"], counter=last["counter"], refused=last["refused"],
                ms=max(e[-1]["t"] for e in sale.events.values()), waits=len(waits), waited=sum(waits),
                buyers=[trace(sale.events[i]) for i in range(1, BUYERS + 1)])


if __name__ == "__main__":
    if sys.version_info < (3, 11):
        sys.exit("Python 3.11 or newer is required")
    runs = [record(rule, servers) for rule in RULES for servers in SERVERS]
    for run in runs:
        print({k: v for k, v in run.items() if k != "buyers"})
    path = Path(__file__).resolve().parent / "flow" / "lab.json"
    path.write_text(json.dumps(dict(recorded=date.today().isoformat(), seats=CAPACITY, runs=runs),
                               separators=(",", ":")) + "\n")
    print(path, path.stat().st_size)
