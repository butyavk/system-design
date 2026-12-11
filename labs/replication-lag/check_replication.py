"""Exercise the public panel controls and assert the measured user outcomes."""

import argparse
import json
import os
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

BASE = os.environ.get("PANEL_URL", "http://127.0.0.1:8193")


def api(path, body=None):
    request = Request(BASE + "/api/" + path,
                      data=json.dumps(body).encode() if body is not None else None,
                      headers={"Content-Type": "application/json"})
    with urlopen(request, timeout=15) as response:
        return json.load(response)


def rejected(body, status):
    try:
        api("control", body)
    except HTTPError as error:
        assert error.code == status, error
    else:
        raise AssertionError(f"Expected HTTP {status}: {body}")


def run(preset):
    epoch = api("state")["epoch"]
    start = dict(action="run", preset=preset, epoch=epoch)
    state = api("control", start)
    assert state["epoch"] != epoch and not state["history"], state
    run_epoch = state["epoch"]
    rejected(start, 409)
    rejected(start | {"epoch": run_epoch}, 409)
    deadline = time.monotonic() + 18
    while time.monotonic() < deadline:
        state = api("state")
        assert state["epoch"] == run_epoch and state.get("preset") == preset, state
        assert state["state"] != "failed", state.get("error")
        if state["state"] == "complete":
            return state
        time.sleep(.2)
    raise AssertionError(f"{preset} timed out")


def check(results):
    after = {name: report["summary"]["after"] for name, report in results.items()}
    before = {name: report["summary"]["before"] for name, report in results.items()}
    any_replica = after["any"]
    assert any_replica["ryw"] > 0 and any_replica["monotonic"] > 0 and any_replica["stale99"] > 650
    assert results["any"]["stale_example"]["shown"] == "Alex"
    window = after["window"]
    assert 0 < window["ryw"] < any_replica["ryw"] and window["primary"] > any_replica["primary"]
    assert window["outside_ryw"] == window["ryw"] and results["window"]["summary"]["inside_ryw"] == 0
    assert before["window"]["ryw"] == 0
    token = after["write-lsn"]
    assert token["ryw"] == token["monotonic"] == 0 and token["fallback"] > 0
    assert token["read99"] > any_replica["read99"]
    sticky, seen = after["sticky"], after["seen-lsn"]
    assert sticky["monotonic"] == seen["monotonic"] == 0 and sticky["ryw"] > seen["ryw"] > 0
    assert sticky["stale99"] > seen["stale99"]
    overloaded, bounded = after["all-primary"], after["bounded"]
    assert overloaded["overloaded"] > 0 and overloaded["ryw"] == 0
    assert bounded["overloaded"] == bounded["primary"] == bounded["ryw"] == 0
    assert 0 < bounded["consistency_timeout"] < overloaded["overloaded"]
    assert bounded["read99"] > overloaded["read99"]
    async_crash, semi_crash = after["async-crash"], after["semi-crash"]
    assert async_crash["lost"] == async_crash["acked"] > 0
    assert results["async-crash"]["crash_example"]["shown"] == "Alex"
    assert semi_crash["lost"] == semi_crash["acked"] == 0 and semi_crash["ack_timeout"] > 0
    assert before["semi-crash"]["write50"] > before["async-crash"]["write50"]
    assert before["semi-crash"]["write99"] > before["async-crash"]["write99"]
    assert after["no-ack"]["acked"] == 0 and after["no-ack"]["ack_timeout"] == 24


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--preset", choices=("any",), help="Smoke-test one preset")
    args = parser.parse_args()
    presets = ("any", "window", "write-lsn", "sticky", "seen-lsn", "all-primary",
               "bounded", "async-crash", "semi-crash", "no-ack")
    initial = api("state")
    rejected(dict(action="run", epoch=initial["epoch"], settings={"wait_ms": True}), 422)
    results = {}
    try:
        abandoned = api("control", dict(action="run", preset="any", epoch=initial["epoch"]))
        reset = api("control", dict(action="reset", epoch=abandoned["epoch"]))
        assert reset["state"] == "idle" and "history" not in reset
        assert api("state") == reset
        for name in (args.preset,) if args.preset else presets:
            state = run(name)
            results[name] = state
            report = {"preset": name, **state["summary"], "example": state["crash_example"] or state["stale_example"]}
            print(json.dumps(report, ensure_ascii=False), flush=True)
        if args.preset:
            summary = results["any"]["summary"]["after"]
            assert summary["ryw"] > 0 and summary["monotonic"] > 0
        else:
            check(results)
    finally:
        state = api("state")
        reset = api("control", dict(action="reset", epoch=state["epoch"]))
        assert reset["state"] == "idle" and "history" not in reset


if __name__ == "__main__":
    main()
