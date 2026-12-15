#!/usr/bin/env python3
"""Record the fan-out and cache-shard-loss comparisons from the live lab."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

from check_feed import request
from lab.flow import PRESETS, RECORDING, document, supported

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


@contextmanager
def panel_url(existing):
    if existing:
        yield existing.rstrip("/")
        return
    port = os.environ.get("PANEL_PORT", "18195")
    base = f"http://127.0.0.1:{port}"
    env = os.environ | dict(NO_OPEN="1", PANEL_HOST="127.0.0.1", PANEL_PORT=port, PANEL_URL=base)
    with tempfile.TemporaryDirectory(prefix="feed-flow-") as temp:
        log = Path(temp) / "panel.log"
        with log.open("w") as output:
            process = subprocess.Popen(["bash", "run.sh"], cwd=HERE, env=env,
                                       stdout=output, stderr=subprocess.STDOUT)
        try:
            deadline = time.monotonic() + 60
            while time.monotonic() < deadline and process.poll() is None:
                if f"Control panel: {base}\n" in log.read_text():
                    break
                time.sleep(.2)
            else:
                raise RuntimeError(f"Panel did not start on {base}:\n{log.read_text()}")
            yield base
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()


def load_report(label):
    load = os.getloadavg()
    cpus = os.cpu_count()
    print(f"{label} load (1/5/15 min): {', '.join(f'{x:.2f}' for x in load)}; CPUs: {cpus}", flush=True)
    if cpus and load[0] > cpus:
        print(f"WARNING: one-minute load {load[0]:.2f} exceeds {cpus} CPUs.", flush=True)
    return load[0]


def record(base, preset):
    while load_report(f"{preset} before") > 8:
        print("Waiting for the one-minute load to fall to 8 or below.", flush=True)
        time.sleep(15)
    started = request(base, "/api/control", {"action": "run", "preset": preset})
    deadline = time.monotonic() + 25
    saw_live = False
    while time.monotonic() < deadline:
        state = request(base, "/api/state")
        if state.get("epoch") != started["epoch"] or state.get("error"):
            raise RuntimeError(f"{preset}: run changed or failed ({state.get('error')})")
        if not state["running"]:
            break
        if not saw_live:
            partial = request(base, f"/api/flow?run={preset}")["runs"]
            saw_live = (len(partial) == 1 and partial[0].get("source") == "panel"
                        and partial[0].get("live") is True and partial[0].get("now", 0) > 0
                        and bool(partial[0]["samples"]))
        time.sleep(.18)
    else:
        raise TimeoutError(f"{preset} did not finish")
    runs = request(base, f"/api/flow?run={preset}")["runs"]
    if request(base, "/api/state").get("epoch") != started["epoch"]:
        raise RuntimeError(f"{preset}: another experiment replaced this run")
    if not saw_live or len(runs) != 1 or runs[0].get("source") != "panel" or runs[0].get("live"):
        raise RuntimeError(f"{preset}: expected a live flow followed by a completed panel flow")
    run = runs[0]
    totals = run["totals"]
    last, result = state["history"][-1], state["result"]
    expected = {k: last[k] for k in ("store_errors", "rebuild_reads", "replica_hits", "replica_entries")}
    expected.update(depth=last["peak"], errors=result["errors"], partial=result["partial"])
    for key, value in expected.items():
        if totals[key] != value:
            raise RuntimeError(f"{preset}: measured {key}={totals[key]}, panel measured {value}")
    if last["example"] and totals["friend_ms"] < last["example"]["lag"] - 15:
        raise RuntimeError(f"{preset}: traced tail copy arrived before the first-recipient probe")
    print(f"{preset}: {json.dumps(totals)}", flush=True)
    load_report(f"{preset} after")
    return run | {"source": "recording"}


def verify(data):
    runs = {r["id"]: r for r in data["runs"]}
    for question in data["questions"]:
        check = question["check"]
        value = runs[check["run"]]["totals"][check["metric"]]
        if not supported(check, runs):
            raise RuntimeError(f"{question['id']}: question check failed for {check}: measured {value}")
    for run in runs.values():
        tone = "bad" if run["role"] == "before" else "good"
        if not any(cause["tone"] == tone for cause in run["causes"]):
            raise RuntimeError(f"{run['id']}: missing a measured {tone} cause")
    requests = {id: {r["pair"]: r for r in runs[id]["requests"]} for id in runs}
    for pair in data["compare"]:
        before, after = pair["before"], pair["after"]
        expected = {"write": ("late", "ok"), "loss": ("error", "ok"), "limit": ("stale", "ok")}[before]
        matched = requests[before].keys() & requests[after].keys()
        outcomes = {(requests[before][id]["outcome"], requests[after][id]["outcome"]) for id in matched}
        if expected not in outcomes and not (after == "limit" and ("error", "stale") in outcomes):
            raise RuntimeError(f"{before} to {after}: missing a paired improvement from {expected[0]}")
        if ("ok", "ok") not in outcomes:
            raise RuntimeError(f"{before} to {after}: missing a paired successful request")
    if not any(r["outcome"] == "stale" for r in requests["limit"].values()):
        raise RuntimeError("limit: no traced partial open")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--panel", help="URL of an already running panel")
    args = parser.parse_args()
    load_report("Start")
    with panel_url(args.panel) as base:
        runs = [record(base, preset) for preset in PRESETS]
    data = document(runs, "record_flow.py")
    verify(data)
    encoded = (json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n").encode()
    if len(encoded) > 600 * 1024:
        raise RuntimeError(f"Recording is {len(encoded)} bytes, over the 600 KB budget")
    RECORDING.parent.mkdir(exist_ok=True)
    RECORDING.write_bytes(encoded)
    subprocess.run(["node", "scripts/sync-flows.mjs"], cwd=ROOT, check=True)
    print(f"Wrote {RECORDING.relative_to(ROOT)} ({len(encoded)} bytes)", flush=True)
    load_report("End")


if __name__ == "__main__":
    main()
