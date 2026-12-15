#!/usr/bin/env python3
"""Record both rate-limiter comparisons through the panel API."""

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

from lab.flow import PRESET_IDS, document

LAB = Path(__file__).resolve().parent
ROOT = LAB.parents[1]
RECORDING = LAB / "flow" / "flow.json"


def request(url, path, data=None):
    body = json.dumps(data).encode() if data is not None else None
    with urlopen(Request(url + path, body, {"Content-Type": "application/json"}), timeout=5) as reply:
        return json.load(reply)


@contextmanager
def panel_url(existing):
    if existing:
        yield existing.rstrip("/")
        return

    port = int(os.environ.get("PANEL_PORT", "18196"))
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


def record(url, preset):
    while load_report(f"{preset} before") > 8:
        print("Waiting for the one-minute load to fall to 8 or below.", flush=True)
        time.sleep(15)

    control = request(url, "/api/control", {"action": "run", "preset": preset})
    epoch = control["epoch"]
    deadline = time.monotonic() + 25
    while time.monotonic() < deadline:
        state = request(url, "/api/state")
        if state.get("epoch") != epoch or state.get("error"):
            raise RuntimeError(f"{preset}: run changed or failed ({state.get('error')})")
        if not state["running"]:
            break
        time.sleep(.1)
    else:
        raise TimeoutError(f"{preset} did not finish")

    data = request(url, "/api/flow")
    if request(url, "/api/state").get("epoch") != epoch:
        raise RuntimeError(f"{preset}: another experiment replaced this run")
    run = next((r for r in data["runs"] if r["id"] == preset and r["source"] == "panel"), None)
    if run is None:
        raise RuntimeError(f"{preset}: panel did not return its live run")
    if run["totals"]["bot_admitted"] != state["after"]["bot"]["admitted"]:
        raise RuntimeError(f"{preset}: flow admissions differ from panel totals")
    if run["totals"]["bot_rejected"] != state["after"]["bot"]["rejected"]:
        raise RuntimeError(f"{preset}: flow rejections differ from panel totals")
    run["source"] = "recording"
    run["requests"].sort(key=lambda r: (r["rank"], int(r["id"])))
    run["causes"].sort(key=lambda cause: (cause["from"], cause["id"]))
    print(f"{preset}: {json.dumps(run['totals'])}", flush=True)
    load_report(f"{preset} after")
    return run


def verify(data):
    runs = {r["id"]: r for r in data["runs"]}
    for question in data["questions"]:
        check = question["check"]
        actual = runs[check["run"]]["totals"][check["metric"]]
        if actual != check["value"]:
            raise RuntimeError(f"{question['id']}: expected {check['value']}, measured {actual}")

    for pair in data["compare"]:
        before, after = runs[pair["before"]], runs[pair["after"]]
        for run, tone in ((before, "bad"), (after, "good")):
            if not any(cause["tone"] == tone for cause in run["causes"]):
                raise RuntimeError(f"{run['id']}: missing a measured {tone} cause")
        twins = {req["pair"]: req["outcome"] for req in after["requests"]}
        if not any(req["outcome"] == "ok" and "bot" in req["label"][0].lower() and
                   twins.get(req["pair"]) == "dropped" for req in before["requests"]):
            raise RuntimeError(f"{before['id']}: missing a bot request that slips through before the fix")
        if not any(req["outcome"] == "dropped" and req["pair"] in twins for req in before["requests"]):
            raise RuntimeError(f"{before['id']}: missing a refused request and its twin")
        if not any(req["label"][0] == "Ordinary request" and req["outcome"] == "ok" and
                   twins.get(req["pair"]) == "ok" for req in before["requests"]):
            raise RuntimeError(f"{before['id']}: missing an ordinary successful request and its twin")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--panel", help="Use an already running rate-limiter panel")
    args = parser.parse_args()
    with panel_url(args.panel) as url:
        request(url, "/api/flow")
        runs = [record(url, preset) for preset in PRESET_IDS]
    data = document(runs, source="record_flow.py")
    verify(data)

    encoded = json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n"
    if len(encoded.encode("utf-8")) > 400 * 1024:
        raise RuntimeError("Recording exceeds the 400 KB flow budget")
    RECORDING.parent.mkdir(exist_ok=True)
    RECORDING.write_text(encoded, encoding="utf-8")
    subprocess.run(["node", "scripts/sync-flows.mjs"], cwd=ROOT, check=True)


if __name__ == "__main__":
    main()
