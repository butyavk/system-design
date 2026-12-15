"""Exercise every preset through the same panel API used by the browser."""

import argparse
import json
import os
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def request(path, data=None):
    url = os.environ.get("PANEL_URL", "http://127.0.0.1:8194")
    body = None if data is None else json.dumps(data).encode()
    with urlopen(Request(url + path, body, {"Content-Type": "application/json"}), timeout=12) as response:
        return json.load(response)


def control(action, state=None, **fields):
    if state is None:
        state = request("/api/state")
    return request("/api/control", dict(action=action, epoch=state["epoch"], **fields))


def expect_error(status, action, state=None, **fields):
    try:
        control(action, state, **fields)
    except HTTPError as exc:
        assert exc.code == status, (exc.code, exc.read())
    else:
        raise AssertionError(f"Expected HTTP {status} for {action}")


def wait_for_run(state):
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        snapshot = request("/api/state")
        assert snapshot["epoch"] == state["epoch"], "Experiment was replaced"
        if snapshot["state"] == "complete":
            return snapshot
        if snapshot["state"] == "failed":
            raise RuntimeError(snapshot["error"])
        time.sleep(.12)
    raise TimeoutError("Experiment did not finish")


def result(run):
    stats = run["summary"]
    points = run["history"]
    offered = run["offered"]
    area = sum((b["t"] - a["t"]) * (a["outstanding"] + b["outstanding"]) / 2
               for a, b in zip(points, points[1:]))
    window = points[-1]["t"] - points[0]["t"]
    return stats | dict(peak_depth=max(p["depth"] for p in points),
                        peak_age=max(p["oldest"] for p in points),
                        peak_rate=max(p["throughput"] for p in points),
                        at_five=offered, example=run["example"],
                        job2=run["outcomes"].get("2"), job2_attempts=run["attempts"].get("2"),
                        average_in_system=round(area / window, 2),
                        full_window_rate=round(stats["completed"] / window, 2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--smoke", action="store_true", help="Run one fast preset for a container smoke check")
    args = parser.parse_args()
    presets = ("dlq",) if args.smoke else (
        "unbounded", "bounded", "deadline", "three", "nine", "poison", "dlq",
        "blind", "classified", "short", "idempotent", "crash", "long",
    )
    print("load averages:", os.getloadavg(), flush=True)
    initial = control("reset")
    try:
        expect_error(422, "run", settings={"workers": 0})
        expect_error(422, "run", preset="three", settings={"workers": 9})
        runs = {}
        for preset in presets:
            previous = request("/api/state")
            active = control("run", previous, preset=preset)
            expect_error(409, "run", previous, preset=preset)
            expect_error(409, "run", active, preset=preset)
            run = wait_for_run(active)
            runs[preset] = result(run)
            print(preset, json.dumps(runs[preset]), flush=True)
            if preset == "dlq":
                assert runs[preset]["dlq"] == 1 and run["attempts"]["1"] == 3
                runs["redrive"] = result(wait_for_run(control("redrive", run)))
                print("redrive", json.dumps(runs["redrive"]), flush=True)
                assert runs["redrive"]["dlq"] == 0 and runs["redrive"]["completed"] == 17
        if not args.smoke:
            a, b, d = (runs[key] for key in ("unbounded", "bounded", "deadline"))
            assert a["accepted"] == a["completed"] == 210 and a["rejected"] == 0
            assert a["peak_depth"] > 60 and a["peak_age"] > 1.4 and a["p99"] > 2.5
            assert b["peak_depth"] <= 10 and b["p99"] < .8 and b["rejected"] > 40
            assert d["expired"] > 0 and d["p99"] < b["p99"] and d["completed"] > 85
            three, nine = runs["three"], runs["nine"]
            assert nine["at_five"]["completed"] <= three["at_five"]["completed"] + 3
            assert three["errors"] == 0 and nine["overload"] > 30 and nine["retries"] > 30
            assert runs["poison"]["completed"] == 8 and runs["poison"]["poison_failures"] >= 12
            assert runs["poison"]["job2"] is None and runs["dlq"]["job2"]["outcome"] == "completed"
            blind, classified = runs["blind"], runs["classified"]
            assert blind["poison_failures"] == 8 and classified["poison_failures"] == 1
            assert classified["job2_attempts"] < blind["job2_attempts"]
            assert classified["job2"]["outcome"] == blind["job2"]["outcome"] == "completed"
            assert runs["short"]["duplicates"] == 1 and runs["idempotent"]["duplicates"] == 0
            assert runs["short"]["example"]["attempts"] == runs["idempotent"]["example"]["attempts"] == 2
            crash, long = runs["crash"], runs["long"]
            assert crash["crashes"] == long["crashes"] == 1
            assert long["recovery"] > crash["recovery"] + 1.3
            assert long["example"]["seconds"] > crash["example"]["seconds"] + 1.3

            # Replace an active workload and prove that neither its messages nor its settings survive.
            control("run", preset="unbounded")
            time.sleep(.85)
            reset = control("reset")
            assert reset["state"] == "idle" and reset["epoch"] != initial["epoch"]
            fresh = wait_for_run(control("run", reset, preset="idempotent"))
            assert fresh["summary"]["accepted"] == 1 and fresh["summary"]["duplicates"] == 0
    finally:
        assert control("reset")["state"] == "idle"
    print("All checks passed.")


if __name__ == "__main__":
    main()
