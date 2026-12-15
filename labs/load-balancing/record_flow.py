#!/usr/bin/env python3
"""Record the three guided runs through the panel API and write flow/flow.json."""

import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

from lab import config as c
from lab.flow import document

ASK_WITHIN_MS = 150  # A and B predictions must come this soon after the trigger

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

    port = int(os.environ.get("PANEL_PORT", "18203"))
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
                    request(url, "/api/state")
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
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait()


def load_report(label):
    load = os.getloadavg()
    print(f"{label}: load {load}", flush=True)
    cpus = os.cpu_count()
    if cpus and load[0] > cpus:
        print(f"Warning: one-minute load {load[0]:.2f} exceeds {cpus} CPUs.", flush=True)
    return load[0]


ATTEMPTS = 3


def run_once(url, preset):
    """Run one preset. Return its panel totals, or None if the clock slipped and the run must be repeated."""
    while load_report(f"{preset} before") > 8:
        print("Waiting for the one-minute load to fall to 8 or below.", flush=True)
        time.sleep(15)
    epoch = request(url, "/api/control", {"action": "run", "preset": preset})["epoch"]
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        state = request(url, "/api/state")
        if state.get("resetting"):
            time.sleep(.2)
            continue
        if state.get("epoch") != epoch or state.get("error"):
            raise RuntimeError(f"{preset}: run changed or failed ({state.get('error')})")
        if state["finished"]:
            break
        time.sleep(.25)
    else:
        raise TimeoutError(f"{preset} did not finish")
    load_report(f"{preset} after")
    timing = state["timing"]
    if timing["late"]:
        # A late generator sends a burst, and a late autoscaler decides on stale readings:
        # the recording would show effects of this machine, not of the model.
        print(f"{preset}: clock slipped ({json.dumps(timing)}); repeating the run.", flush=True)
        return None
    print(f"{preset}: {json.dumps(state['totals'])} timing {json.dumps(timing)}", flush=True)
    return state["totals"]


def record(url, preset):
    for _ in range(ATTEMPTS):
        totals = run_once(url, preset)
        if totals is not None:
            return totals
    raise RuntimeError(f"{preset}: the clock slipped in {ATTEMPTS} runs in a row; try on a quieter machine")


def collect(url, expected):
    """Fetch the finished runs once all are recorded, so runs with the same arrivals trace the same requests."""
    runs = []
    for preset in c.RECORDED:
        data = request(url, f"/api/flow?run={preset}")
        run = next((r for r in data["runs"] if r["id"] == preset and r["source"] == "panel"), None)
        if run is None or run.get("live"):
            raise RuntimeError(f"{preset}: the panel did not return a completed run")
        if run["totals"] != expected[preset]:
            raise RuntimeError(f"{preset}: flow totals differ from panel totals")
        run["source"] = "recording"
        runs.append(run)
    return runs


def verify(data):
    """The conclusions the page states must hold in every recording."""
    runs = {r["id"]: r for r in data["runs"]}
    rr, lor, scale = (runs[k]["totals"] for k in c.RECORDED)
    problems = []
    for name in c.RECORDED:
        if runs[name]["totals"]["failed"]:
            problems.append(f"{name}: requests failed without a timeout")
    if rr["busiest_backend"] != c.SLOW or rr["slow_peak"] < 4 * max(1, rr["fast_peak"]):
        problems.append("round robin: the slow backend must hold the longest line")
    if rr["p99"] < 3 * rr["p50"] or rr["p50"] > 2 * c.SERVICE_MS:
        problems.append("round robin: p99 must move far above a normal median")
    if not 0 < lor["slow_share"] < rr["slow_share"]:
        problems.append("least outstanding: backend 2 must get fewer requests, but some")
    if lor["p99"] * 2 > rr["p99"] or lor["timeouts"] > rr["timeouts"]:
        problems.append("least outstanding: p99 and timeouts must drop")
    # Autoscaling: decision, warm-up, health check, first request, in this order and as long as the text says.
    out_at = scale.get("scale_out_at")
    if out_at is None or not c.RAMP_AT_MS + c.SCALE_OUT_FOR_MS <= out_at < c.RAMP_UNTIL_MS:
        problems.append(f"autoscale: the first scale-out must follow the spike by at least "
                        f"{c.SCALE_OUT_FOR_MS} ms (got {out_at})")
    else:
        if not c.WARMUP_MS <= scale.get("warm_ms", -1) <= c.WARMUP_MS + c.SAMPLE_MS + 50:
            problems.append(f"autoscale: warm-up took {scale.get('warm_ms')} ms")
        if not 0 <= scale.get("check_wait_ms", -1) <= c.HEALTH_EVERY_MS + 50:
            problems.append(f"autoscale: the health check added the backend {scale.get('check_wait_ms')} ms "
                            "after its warm-up")
        if not scale.get("first_ready_at", 0) <= scale.get("first_traffic_at", -1) <= scale["first_ready_at"] + 100:
            problems.append("autoscale: the first request must follow the health check")
    if scale.get("removed", 0) < 1 or scale.get("scale_in_at", 0) <= c.RAMP_UNTIL_MS:
        problems.append("autoscale: a backend must be drained after the spike")
    elif scale["quiet_ms"] < c.COOLDOWN_MS or scale["quiet_from"] < c.RAMP_AT_MS:
        problems.append(f"autoscale: the drain came {scale['quiet_ms']} ms after the line became short")
    if scale.get("timeouts_before_capacity") is None:
        problems.append("autoscale: the new backend never took a request")
    trigger = {r["id"]: r["trigger"]["t"] for r in data["runs"]}
    outcome = {"busiest": None, "tail": None, "slow-share": None,
               "warm-up": scale.get("first_traffic_at"), "cooldown": scale.get("scale_in_at")}
    asked = {q["id"] for q in data["questions"]}
    if asked != outcome.keys():
        problems.append(f"questions: expected {sorted(outcome)}, got {sorted(asked)}")
    for question in data["questions"]:
        check = question["check"]
        value = runs[check["run"]]["totals"][check["metric"]]
        ok = {"==": value == check["value"], ">=": value >= check["value"], "<": value < check["value"],
              ">": value > check["value"], "<=": value <= check["value"]}[check["op"]]
        if not ok:
            problems.append(f"question {question['id']}: {check['metric']} = {value}")
        first = outcome.get(question["id"])
        if first is None:
            # A and B questions are asked at the trigger, before any line or tail can form.
            first = trigger[question["run"]] + ASK_WITHIN_MS + 1
        if not trigger[question["run"]] <= question["t"] < first:
            problems.append(f"question {question['id']} at {question['t']} ms is not between the trigger "
                            f"and its outcome at {first} ms")
    for run, tone in ((runs["round-robin"], "bad"), (runs["least-outstanding"], "good")):
        if not any(cause["tone"] == tone for cause in run["causes"]):
            problems.append(f"{run['id']}: missing a measured {tone} cause")
    a, b = ({r["id"] for r in runs[k]["requests"]} for k in ("round-robin", "least-outstanding"))
    if a != b:
        problems.append(f"traced requests differ between the first two runs: {sorted(a ^ b)}")
    if problems:
        raise RuntimeError("; ".join(problems))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--panel", help="Use an already running load-balancing panel")
    args = parser.parse_args()
    with panel_url(args.panel) as url:
        totals = {preset: record(url, preset) for preset in c.RECORDED}
        runs = collect(url, totals)
    data = document(runs, source="record_flow.py")
    verify(data)
    encoded = json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n"
    if len(encoded.encode("utf-8")) > 600 * 1024:
        raise RuntimeError("Recording exceeds the 600 KB flow budget")
    RECORDING.parent.mkdir(exist_ok=True)
    temporary = RECORDING.with_suffix(".tmp")
    temporary.write_text(encoded, encoding="utf-8")
    temporary.replace(RECORDING)
    subprocess.run(["node", "scripts/sync-flows.mjs"], cwd=ROOT, check=True)
    print(f"Wrote {RECORDING} ({RECORDING.stat().st_size:,} bytes).", flush=True)


if __name__ == "__main__":
    main()
