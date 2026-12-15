"""Drive every preset through the same API as the panel and check the measured effects."""
import argparse
import json
import os
import time
import urllib.error
import urllib.request

from lab import config as c

URL = os.environ.get("PANEL_URL", "http://127.0.0.1:8203")


def api(path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(URL + path, data, {"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.load(response)


def run(name):
    epoch = api("/api/control", {"action": "run", "preset": name})["epoch"]
    try:
        api("/api/control", {"action": "run", "preset": name})
    except urllib.error.HTTPError as error:
        if error.code != 409:
            raise
    else:
        raise AssertionError("A second run was accepted while one was active")
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        state = api("/api/state")
        if state.get("resetting"):
            time.sleep(.2)
            continue
        assert state["epoch"] == epoch and not state["error"], state.get("error")
        if state["finished"]:
            if state["timing"]["late"]:
                print(f"Warning: {name} ran late on this machine: {json.dumps(state['timing'])}", flush=True)
            return state["totals"]
        time.sleep(.25)
    raise AssertionError(f"{name} did not finish")


def check(results):
    for name, r in results.items():
        # Refusals and broken connections are not timeouts, and none should happen in these presets.
        assert r["failed"] == 0, (name, r)
    rr = results.get("round-robin")
    if rr:
        assert rr["busiest_backend"] == c.SLOW and rr["p99"] >= 3 * rr["p50"], rr
        assert rr["p50"] <= 2 * c.SERVICE_MS, rr
    for name in ("least-outstanding", "p2c"):
        if name in results and rr:
            r = results[name]
            assert 0 < r["slow_share"] < rr["slow_share"] and r["p99"] * 2 < rr["p99"], (name, r)
            assert r["timeouts"] <= rr["timeouts"], (name, r)
    if "autoscale" in results:
        r = results["autoscale"]
        assert r.get("added", 0) >= 1 and r["peak_ready"] > c.START, r
        assert r.get("first_traffic_lag_ms", 0) >= c.WARMUP_MS, r
        assert r["scale_out_at"] >= c.RAMP_AT_MS + c.SCALE_OUT_FOR_MS, r
        assert r.get("first_traffic_at", 0) >= r.get("first_ready_at", 1), r
        assert r.get("removed", 0) >= 1 and r["scale_in_at"] > c.RAMP_UNTIL_MS, r
        assert r["quiet_ms"] >= c.COOLDOWN_MS, r
        if "no-autoscale" in results:
            assert results["no-autoscale"]["peak_ready"] == c.START, results["no-autoscale"]
            assert results["no-autoscale"]["timeouts"] > r["timeouts"], (results["no-autoscale"], r)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("names", nargs="*", metavar="PRESET", help=", ".join(c.PRESETS))
    args = parser.parse_args()
    names = args.names or list(c.PRESETS)
    for name in names:
        if name not in c.PRESETS:
            parser.error(f"unknown preset: {name}")
    results = {}
    try:
        for name in names:
            results[name] = run(name)
            print(name, json.dumps(results[name]), flush=True)
        check(results)
    finally:
        api("/api/control", {"action": "reset"})
    print("Checks passed")


if __name__ == "__main__":
    main()
