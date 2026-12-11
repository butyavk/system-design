"""Run every preset against the live panel and assert its teaching outcome."""
import argparse
import json
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from lab.config import PRESETS


def request(base, endpoint, body=None):
    encoded = json.dumps(body).encode() if body is not None else None
    with urlopen(Request(f"{base}/api/{endpoint}", data=encoded,
                         headers={"Content-Type": "application/json"}), timeout=15) as reply:
        return json.load(reply)


def reject(base, status, body):
    try:
        request(base, "run", body)
    except HTTPError as exc:
        assert exc.code == status, exc
    else:
        raise AssertionError(f"Expected HTTP {status}")


def check(base, preset, previous=None):
    run = request(base, "run", {"preset": preset})
    assert run["epoch"] != previous, run
    reject(base, 409, {"preset": preset})
    deadline = time.monotonic() + 24
    while time.monotonic() < deadline:
        state = request(base, "state")
        assert state["epoch"] == run["epoch"] and state["state"] != "error", state.get("error")
        if state["state"] == "done":
            break
        time.sleep(0.16)
    else:
        raise AssertionError(f"{preset} did not finish")
    history = state["history"]
    before = [sample for sample in history if sample["t"] < 0]
    assert before and all(not sample["mismatch"] for sample in before if sample["t"] < -0.2
                          and sample["orders"] == sample["projected"])
    end = history[-1]
    assert end["acked"] == end["published"] and end["backlog"] == 0, end
    if preset != "outbox":
        assert end["extra_shipments"] == 0, end
    if preset == "db-first":
        assert end["missing"] == end["order_crashes"] >= 6 and end["phantom"] == 0, end
    elif preset in ("publish-first", "inside"):
        assert end["phantom"] == end["rollbacks"] >= 4 and end["missing"] == 0, end
        if preset == "inside":
            assert end["tx_ms"] >= 200 and any(sample["tx_open"] for sample in history), end
            assert end["write_wait99"] >= 100, end
        else:
            assert end["tx_ms"] < 200, end
            assert end["write_wait99"] < 100, end
    elif preset in ("outbox", "dedup"):
        assert end["mismatch"] == 0 and end["rollbacks"] >= 6, end
        assert min(end["ambiguous"], end["relay_crashes"], end["consumer_crashes"]) >= 2, end
        assert end["duplicates"] == end["ambiguous"] + end["relay_crashes"] + end["consumer_crashes"], end
        assert end["duplicate_applies"] == (end["duplicates"] if preset == "outbox" else 0), end
        assert end["extra_shipments"] == end["duplicate_applies"], end
        assert end["shipments"] == end["orders"] + end["extra_shipments"], end
    elif preset == "parallel":
        assert end["reversed"] >= 8 and end["mismatch"] == end["reversed"], end
    elif preset == "partitioned":
        assert end["reversed"] == end["mismatch"] == end["stale"] == 0, end
    elif preset == "version":
        assert end["stale"] >= 8 and end["reversed"] == end["mismatch"] == 0, end
        assert end["orders"] - end["shipments"] == end["stale"], end
    elif preset == "lag":
        assert max(sample["backlog"] for sample in history) >= 18, end
        assert end["lag99"] >= 2200 and end["mismatch"] == 0, end
    return run["epoch"], {
        "before": before[-1],
        "peak_backlog": max(sample["backlog"] for sample in history),
        "final": end,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8192")
    parser.add_argument("--preset", choices=PRESETS)
    args = parser.parse_args()
    previous = None
    reject(args.url, 422, {"preset": "lag", "overrides": {"relay_pause": -1}})
    try:
        # Reset while a trigger is pending, then verify that its timer and counters are gone.
        abandoned = request(args.url, "run", {"preset": "db-first"})["epoch"]
        assert request(args.url, "reset", {}) == {"state": "idle"}
        assert not request(args.url, "state")["history"]
        previous = abandoned
        for preset in (args.preset,) if args.preset else PRESETS:
            previous, result = check(args.url, preset, previous)
            print(preset, json.dumps(result, sort_keys=True), flush=True)
    finally:
        request(args.url, "reset", {})


if __name__ == "__main__":
    main()
