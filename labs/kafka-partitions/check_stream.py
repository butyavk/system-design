#!/usr/bin/env python3
"""Run the presets against the running panel using its unpaced model clock."""
import argparse
import json
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from lab.config import PRESETS


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8198")
    parser.add_argument("--preset", choices=PRESETS, help="Run one preset and check its completion")
    args = parser.parse_args()

    def request(path, body=None):
        data = None if body is None else json.dumps(body).encode()
        with urlopen(Request(args.url + path, data=data, headers={"Content-Type": "application/json"}),
                     timeout=60) as response:
            return json.load(response)

    def reject(body, expected):
        try:
            request("/api/run", body)
        except HTTPError as exc:
            assert exc.code == expected, (exc.code, exc.read())
        else:
            raise AssertionError(f"Accepted invalid run: {body}")

    state = request("/api/state")
    print("Panel host load (1/5/15 min):", state["load"], flush=True)
    reject(dict(epoch=state["epoch"], settings={"partitions": False}), 422)
    results = {}
    for name in (args.preset,) if args.preset else PRESETS:
        old_epoch = state["epoch"]
        body = dict(epoch=old_epoch, preset=name, pace=False)
        state = request("/api/run", body)
        assert state["epoch"] == old_epoch + 1 and not state["history"]
        reject(body, 409)
        deadline = time.monotonic() + 180
        while state["running"] and time.monotonic() < deadline:
            time.sleep(.1)
            state = request("/api/state")
        assert not state["running"] and not state["error"], state["error"]
        result = results[name] = state["summary"]
        assert result["t"] >= state["duration"] - .1
        assert result["produced"] >= result["applied"] + result["lost"]
        print(name, json.dumps(result), flush=True)
    print("Panel host load (1/5/15 min):", state["load"], flush=True)
    if not args.preset:
        check(results)


def check(results):
    hot, salt = results["hot"], results["salt"]
    p = hot["hot_partition"]
    assert hot["peak_lag"][p] > 100 and hot["peak_age"][p] > 7
    assert max(hot["peak_lag"][:p] + hot["peak_lag"][p + 1:]) < 10
    assert hot["utilization"][str(p)] > 80
    assert all(busy < 50 for worker, busy in hot["utilization"].items() if int(worker) != p)
    assert not hot["out_of_order"] and hot["store_count"] < hot["hot_produced"]
    assert salt["out_of_order"]["3"] > 0 and max(salt["peak_age"]) < 1 and not any(salt["lag"])
    assert salt["store_count"] == salt["hot_produced"]

    capacity, extra, more = (results[key] for key in ("capacity", "extra", "partitions"))
    assert capacity["applied_rate"] == extra["applied_rate"] < more["applied_rate"]
    assert list(extra["utilization"].values()).count(0) == 4
    assert all(more["utilization"].values()) and more["applied"] == more["produced"]
    assert max(more["peak_age"]) < max(extra["peak_age"]) / 10
    assert more["commits"] > extra["commits"]

    eager, cooperative = results["eager"], results["cooperative"]
    assert eager["rebalances"] == cooperative["rebalances"] == 2
    assert len(eager["touched"]) == 4 and cooperative["touched"] == [1]
    assert sum(eager["paused"]) > sum(cooperative["paused"]) > 0
    assert all(cooperative["peak_lag"][p] < eager["peak_lag"][p] for p in (0, 2, 3))
    assert max(cooperative["peak_age"]) < max(eager["peak_age"])
    assert cooperative["commits"] > eager["commits"]

    before, after, dedupe = (results[key] for key in ("before", "after", "idempotent"))
    for run in (before, after, dedupe):
        assert run["crash_at"] is not None and run["evictions"] == 1
        assert not any(run["lag"]) and not any(run["oldest"])
        assert run["produced"] == run["applied"] + run["lost"]
    assert before["lost"] > 0 and before["duplicates"] == 0
    assert after["lost"] == 0 and after["duplicates"] == after["replayed"] > 0
    assert dedupe["lost"] == dedupe["duplicates"] == 0
    assert dedupe["replayed"] == after["replayed"] and dedupe["dedupe_ids"] == dedupe["produced"]

    storm, smaller, longer = (results[key] for key in ("storm", "smaller", "longer"))
    assert storm["rebalances"] > 4 and storm["replayed"] > 20 and storm["applied"] < storm["produced"]
    for fix in (smaller, longer):
        assert fix["rebalances"] == fix["replayed"] == 0
        assert max(fix["peak_age"]) < max(storm["peak_age"]) / 2
        assert sum(fix["lag"]) < sum(storm["lag"]) / 10
    assert smaller["commits"] > longer["commits"]
    assert PRESETS["longer"]["poll"] > PRESETS["smaller"]["poll"]
    print("All six experiments passed.")


if __name__ == "__main__":
    main()
