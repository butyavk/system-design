#!/usr/bin/env python3
"""Compare all presets against a running panel using the same virtual clock."""
import argparse
import json
import os
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from lab.config import EVENT, PRESETS, TICK, TTL, VIEWERS


def api(url, payload=None):
    body = json.dumps(payload).encode() if payload is not None else None
    endpoint = "run" if body else "state"
    with urlopen(Request(f"{url}/api/{endpoint}", body, {"Content-Type": "application/json"}),
                 timeout=45) as response:
        return json.load(response)


def rejects(url, payload, status):
    try:
        api(url, payload)
    except HTTPError as exc:
        assert exc.code == status, (exc.code, exc.read())
    else:
        raise AssertionError(f"Expected HTTP {status}")


def measure(url, preset):
    epoch = api(url)["epoch"]
    start = time.monotonic()
    run = api(url, dict(preset=preset, epoch=epoch, fast=True))
    assert run["epoch"] > epoch and not run["history"], run
    rejects(url, dict(preset=preset, epoch=epoch), 409)
    while time.monotonic() - start < 120:
        state = api(url)
        assert state["epoch"] == run["epoch"] and state["preset"] == preset
        assert state["error"] is None, state["error"]
        if not state["running"]:
            result = state["summary"]
            assert result["started"] == VIEWERS, result
            result["wall_seconds"] = round(time.monotonic() - start, 2)
            return result, state["history"]
        time.sleep(.1)
    raise RuntimeError(f"{preset} did not finish in 120 wall seconds; host load {os.getloadavg()}")


def verify(results, histories):
    cold, collapse, shield, many_collapse, many_shield, warm, fixed, adaptive, long, short = (
        results[preset] for preset in PRESETS
    )
    assert cold["queue"] >= 30 and cold["errors"] >= 20
    assert cold["p99"] > collapse["p99"] * 2 and cold["p50"] > collapse["p50"]
    assert cold["stalls"] > collapse["stalls"] and cold["stall_share"] > collapse["stall_share"]
    assert max(p["oldest"] for p in histories["cold"]) >= 1
    assert collapse["keys"]["0:high"] == 3 and collapse["p99"] >= 1
    assert shield["keys"]["0:high"] == 1 and shield["shield_wait"] >= 3
    assert shield["origin"] < collapse["origin"] and cold["p99"] > shield["p99"] > collapse["p99"]
    assert many_collapse["keys"]["0:high"] == 16 and many_shield["keys"]["0:high"] == 1
    assert many_collapse["origin"] > collapse["origin"] and many_shield["origin"] == shield["origin"]
    assert many_collapse["queue"] > collapse["queue"] and many_shield["queue"] == 0
    assert many_collapse["p99"] > many_shield["p99"] and many_collapse["p99"] > collapse["p99"]
    assert many_collapse["stall_share"] > 20 and many_shield["stall_share"] == 0
    assert many_shield["completed"] == VIEWERS > many_collapse["completed"]
    assert many_shield["shield_wait"] == 16 > shield["shield_wait"]
    assert warm["launch"] == 0 < shield["launch"] and warm["p99"] < shield["p50"]
    assert warm["warm"] > warm["unused"] > 0
    assert adaptive["stalls"] < fixed["stalls"] and adaptive["stall_share"] < fixed["stall_share"]
    assert adaptive["quality"]["low"] > 0 == fixed["quality"]["low"]
    assert 0 < short["dead"] < long["dead"]
    assert 0 < short["last_stale"] < long["last_stale"]
    for preset in ("long", "short"):
        result = results[preset]
        assert result["last_stale"] <= round(TTL[preset] * TICK, 1)
        assert any(0 <= point["t"] - EVENT * TICK <= result["last_stale"] and point["dead"] > 0
                   for point in histories[preset])
    assert short["post_event_stall"] < long["post_event_stall"]
    assert short["normal_dns"] > long["normal_dns"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://localhost:8197")
    parser.add_argument("--preset", choices=PRESETS, help="run one preset as a container smoke check")
    parser.add_argument("--measure", action="store_true", help="print measurements without comparisons")
    args = parser.parse_args()
    load_before = os.getloadavg()
    rejects(args.url, dict(settings={"ttl": True}, epoch=api(args.url)["epoch"]), 422)
    rejects(args.url, dict(settings={"edges": "17"}, epoch=api(args.url)["epoch"]), 422)
    results, histories = {}, {}
    for preset in (args.preset,) if args.preset else PRESETS:
        results[preset], histories[preset] = measure(args.url, preset)
        print(preset, json.dumps(results[preset]), flush=True)
    print(f"Load average (1/5/15 min): {load_before} → {os.getloadavg()}", flush=True)
    if not args.measure and not args.preset:
        verify(results, histories)
    if args.preset == "cold":
        assert results["cold"]["queue"] >= 30 and results["cold"]["errors"] >= 20


if __name__ == "__main__":
    main()
