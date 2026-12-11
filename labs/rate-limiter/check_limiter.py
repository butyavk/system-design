"""Run the preset comparisons against a running local panel."""
import argparse
import json
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from lab.config import LIMIT, PRESETS

URL = "http://127.0.0.1:8196"


def request(path, data=None):
    body = json.dumps(data).encode() if data is not None else None
    with urlopen(Request(URL + path, body, {"Content-Type": "application/json"}), timeout=5) as response:
        return json.load(response)


def rejected(path, payload, code):
    try:
        request(path, payload)
    except HTTPError as exc:
        assert exc.code == code, (exc.code, code)
    else:
        raise AssertionError(f"Expected HTTP {code}")


def run(preset):
    started = request("/api/control", dict(action="run", preset=preset))
    assert not started["bins"], started
    rejected("/api/control", dict(action="run", preset=preset), 409)
    deadline = time.monotonic() + 25
    while time.monotonic() < deadline:
        result = request("/api/state")
        assert not result.get("error"), result["error"]
        assert result["epoch"] == started["epoch"]
        if not result["running"]:
            return {key: result[key] for key in
                    ("before", "after", "decision", "over", "queue", "degraded", "peak_state",
                     "peak_rolling")}
        time.sleep(.25)
    raise AssertionError(f"{preset} did not finish")


def check(results):
    def metric(preset, cohort, name):
        return results[preset]["after"][cohort][name]

    assert metric("unlimited", "ordinary", "errors") >= 10
    assert metric("protected", "ordinary", "errors") < metric("unlimited", "ordinary", "errors")
    assert metric("fixed", "bot", "admitted") == 2 * LIMIT
    assert results["fixed"]["peak_rolling"] == 2 * LIMIT and results["fixed"]["over"] == 0
    assert results["sliding"]["peak_rolling"] <= LIMIT
    assert results["local"]["peak_rolling"] > 2 * LIMIT
    assert metric("sliding", "bot", "admitted") == LIMIT
    assert metric("token", "app", "admitted") == 20
    assert metric("sliding", "app", "admitted") == LIMIT
    assert 60 <= metric("token-steady", "bot", "admitted") <= 70
    assert metric("local", "bot", "admitted") == 4 * metric("protected", "bot", "admitted")
    assert results["split"]["over"] >= LIMIT
    assert results["atomic"]["over"] == 0 and metric("atomic", "bot", "admitted") == LIMIT
    for preset in ("slow-open", "down-open"):
        assert results[preset]["degraded"] >= 100
        assert metric(preset, "bot", "admitted") >= 900
    assert metric("down-closed", "ordinary", "admitted") == 0
    assert 0 < metric("down-local", "ordinary", "rejected") < metric("down-closed", "ordinary", "rejected")
    assert results["down-local"]["over"] == 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("presets", nargs="*", metavar="PRESET")
    args = parser.parse_args()
    rejected("/api/control", dict(action="run", settings={"algorithm": "unknown"}), 422)
    rejected("/api/control", dict(action="run", settings={"algorithm": "token", "write": "split"}), 422)
    results = {}
    for preset in args.presets or PRESETS:
        if preset not in PRESETS:
            parser.error(f"Unknown preset {preset}")
        results[preset] = run(preset)
        print(preset, json.dumps(results[preset]), flush=True)
    if not args.presets:
        check(results)
