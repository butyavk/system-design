#!/usr/bin/env python3
"""Run every preset against a running panel and check the outcome each one teaches."""
import argparse
import json
import sys
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

EXPECT = {
    "no-probes": lambda t: t["failed"] > 0 and t["cold"] > 0 and t["refused"] + t["dropped"] > 0 and "rollout_s" in t,
    "graceful": lambda t: t["failed"] == 0 and t["min_ready"] >= 3 and t["updated"] == 3,
    "low-limit": lambda t: t["updated"] == 0 and t["crashes"] >= t["restarts"] >= 2 and "rollout_s" not in t and t["min_ready"] >= 3,
}


def call(url, path, data=None):
    body = json.dumps(data).encode() if data is not None else None
    with urlopen(Request(url + path, body, {"Content-Type": "application/json"}), timeout=10) as reply:
        return json.load(reply)


def run(url, preset):
    epoch = call(url, "/api/control", {"action": "run", "preset": preset})["epoch"]
    try:
        call(url, "/api/control", {"action": "run", "preset": preset})
        raise SystemExit("A second Run was accepted while an experiment was running")
    except HTTPError as exc:
        if exc.code != 409:
            raise
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        state = call(url, "/api/state")
        if state["epoch"] != epoch:
            raise SystemExit(f"{preset}: another experiment replaced this run")
        if state["phase"] in ("complete", "error"):
            break
        time.sleep(.3)
    if state["phase"] != "complete":
        raise SystemExit(f"{preset}: {state['phase']} {state['error']}")
    return state["totals"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("presets", nargs="*", default=list(EXPECT))
    parser.add_argument("--panel", default="http://127.0.0.1:8204")
    args = parser.parse_args()
    url = args.panel.rstrip("/")
    failed = False
    for preset in args.presets:
        totals = run(url, preset)
        ok = EXPECT[preset](totals)
        failed |= not ok
        print(f"{'PASS' if ok else 'FAIL'} {preset}: {json.dumps(totals)}", flush=True)
    call(url, "/api/control", {"action": "reset"})
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
