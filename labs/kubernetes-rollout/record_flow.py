#!/usr/bin/env python3
"""Record the three rollout runs through the panel API and write flow/flow.json."""

import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

from lab.flow import PRESET_IDS, document

LAB = Path(__file__).resolve().parent
ROOT = LAB.parents[1]
RECORDING = LAB / "flow" / "flow.json"


def request(url, path, data=None):
    body = json.dumps(data).encode() if data is not None else None
    with urlopen(Request(url + path, body, {"Content-Type": "application/json"}), timeout=10) as reply:
        return json.load(reply)


@contextmanager
def panel_url(existing):
    if existing:
        yield existing.rstrip("/")
        return
    port = int(os.environ.get("PANEL_PORT", "18404"))
    if not 1 <= port <= 65535:
        raise ValueError("PANEL_PORT must be between 1 and 65535")
    url = f"http://127.0.0.1:{port}"
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.5):
            raise RuntimeError(f"{url} is already listening; pass --panel to use an existing panel")
    except ConnectionRefusedError:
        pass
    env = os.environ | {"PANEL_PORT": str(port), "PANEL_HOST": "127.0.0.1",
                        "PANEL_URL": url, "NO_OPEN": "1", "PYTHONDONTWRITEBYTECODE": "1"}
    with subprocess.Popen(["bash", "run.sh"], cwd=LAB, env=env, start_new_session=True) as process:
        try:
            deadline = time.monotonic() + 120
            while time.monotonic() < deadline:
                if process.poll() is not None:
                    raise RuntimeError(f"Panel launcher exited with code {process.returncode}")
                try:
                    request(url, "/api/flow")
                except URLError:
                    time.sleep(0.2)
                else:
                    break
            else:
                raise TimeoutError(f"Panel did not start at {url}")
            yield url
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait()


def load_report(label):
    load = os.getloadavg()
    print(f"{label}: load {load}", flush=True)
    return load[0]


def record(url, preset):
    while load_report(f"{preset} before") > 8:
        print("Waiting for the one-minute load to fall to 8 or below.", flush=True)
        time.sleep(15)
    epoch = request(url, "/api/control", {"action": "run", "preset": preset})["epoch"]
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        state = request(url, "/api/state")
        if state.get("epoch") != epoch:
            raise RuntimeError(f"{preset}: another experiment replaced this run")
        if state["phase"] == "error":
            raise RuntimeError(f"{preset}: {state['error']}")
        if state["phase"] == "complete":
            break
        time.sleep(.2)
    else:
        raise TimeoutError(f"{preset} did not finish")
    print(f"{preset}: {json.dumps(state['totals'])}", flush=True)
    load_report(f"{preset} after")
    return state["totals"]


def verify(data, panel_totals):
    runs = {r["id"]: r for r in data["runs"]}
    for run_id, totals in panel_totals.items():
        if runs[run_id]["totals"] != totals:
            raise RuntimeError(f"{run_id}: flow totals differ from the panel")
    for question in data["questions"]:
        check = question["check"]
        actual = runs[check["run"]]["totals"][check["metric"]]
        ops = {">": actual > check["value"], "==": actual == check["value"]}
        if not ops[check["op"]]:
            raise RuntimeError(f"{question['id']}: expected {check['op']} {check['value']}, measured {actual}")
    before, after = runs["no-probes"], runs["graceful"]
    if not any(c["tone"] == "bad" for c in before["causes"]):
        raise RuntimeError("no-probes: missing a measured bad cause")
    if not any(c["tone"] == "good" for c in after["causes"]):
        raise RuntimeError("graceful: missing a measured good cause")
    twins = {r["pair"]: r["outcome"] for r in after["requests"]}
    if not any(r["outcome"] == "error" and twins.get(r["pair"]) == "ok" for r in before["requests"]):
        raise RuntimeError("no-probes: missing a failed request whose twin succeeds with the fix")
    if not any(c["id"].startswith("oom-") for c in runs["low-limit"]["causes"]):
        raise RuntimeError("low-limit: missing an OOMKilled cause")
    low = runs["low-limit"]["totals"]
    if low["crashes"] <= low["restarts"]:
        raise RuntimeError("low-limit: the last crash should still be waiting in back-off when the run ends")
    if any(c["id"] == "deadline" for r in runs.values() for c in r["causes"]):
        raise RuntimeError("a run reached ProgressDeadlineExceeded, which the pages say the short recording does not show")
    for run in runs.values():
        check_cause_sums(run)
    at_term = [reading(after, c)[c["node"]]["at_term"] for c in after["causes"] if c["id"].startswith("drained-")]
    if not any(at_term):
        raise RuntimeError("graceful: no old pod had a request in flight at SIGTERM, so nothing shows the drain")


def reading(run, cause):
    """The sample the player reads a cause's placeholders from."""
    return next(s for s in run["samples"] if s["t"] >= cause["evidence"]["at"])["nodes"]


def check_cause_sums(run):
    """Per-pod counts quoted by the causes must add up to the run totals."""
    totals = run["totals"]
    sums = {"cold": 0, "lost": 0}
    for cause in run["causes"]:
        node = reading(run, cause)[cause["node"]]
        if cause["id"].startswith("cold-"):
            sums["cold"] += node["cold"]
        elif cause["id"].startswith("killed-"):
            sums["lost"] += node.get("dropped", 0) + node.get("refused", 0)
    expected = {"cold": totals["cold"], "lost": totals["refused"] + totals["dropped"]}
    if run["id"] == "no-probes" and sums != expected:
        raise RuntimeError(f"{run['id']}: causes quote {sums}, totals say {expected}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--panel", help="Use an already running rollout panel")
    args = parser.parse_args()
    with panel_url(args.panel) as url:
        totals = {preset: record(url, preset) for preset in PRESET_IDS}
        live = request(url, "/api/flow")
    runs = []
    for preset in PRESET_IDS:
        run = next(r for r in live["runs"] if r["id"] == preset and r["source"] == "panel")
        run["source"] = "recording"
        run["requests"].sort(key=lambda r: (r["rank"], r["id"]))
        runs.append(run)
    data = document(runs, source="record_flow.py")
    verify(data, totals)
    encoded = json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n"
    if len(encoded.encode("utf-8")) > 600 * 1024:
        raise RuntimeError("Recording exceeds the 600 KB flow budget")
    RECORDING.parent.mkdir(exist_ok=True)
    RECORDING.write_text(encoded, encoding="utf-8")
    subprocess.run(["node", "scripts/sync-flows.mjs"], cwd=ROOT, check=True)
    subprocess.run([sys.executable, "check_pages.py"], cwd=LAB, check=True)
    for run in runs:
        print(run["id"], json.dumps(run["totals"]), flush=True)


if __name__ == "__main__":
    main()
