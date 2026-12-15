#!/usr/bin/env python3
"""Record courier dispatches through the panel API."""

import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import socket
import subprocess
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

from lab import config as c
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

    port = int(os.environ.get("PANEL_PORT", "18402"))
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
                    process.kill()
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
    if run["totals"] != state["totals"][preset]:
        raise RuntimeError(f"{preset}: flow differs from panel totals")
    run["source"] = "recording"
    run["requests"].sort(key=lambda r: (r["rank"], int(r["id"])))
    run["causes"].sort(key=lambda cause: (cause["from"], cause["id"]))
    print(f"{preset}: {json.dumps(run['totals'])}", flush=True)
    load_report(f"{preset} after")
    return run


def verify(data):
    for run in data["runs"]:
        duplicates = 0 if run["id"] == "order" else c.LATE_COUNT
        expected = dict(orders=c.ORDERS, couriers=c.ORDERS + duplicates, duplicates=duplicates,
                        timeouts=c.LATE_COUNT, retries=c.LATE_COUNT)
        if run["totals"] != expected:
            raise RuntimeError(f"Unexpected totals: {run['totals']}")
        for request in run["requests"]:
            path = request["events"]
            ids = [e["data"]["dispatch"] for e in path if e["type"] in ("dispatch", "reply")]
            kinds = [e["type"] for e in path]
            slow = int(request["id"]) == c.SLOW_ORDER
            retry = "retry" if run["id"] == "plain" else "retry-key"
            if kinds.count("wait") != int(slow and run["id"] == "order"):
                raise RuntimeError(f"Unexpected wait for order {request['id']}: {kinds}")
            if slow:
                expected_path = [retry, "wait", "dispatch", "replay"] if not duplicates else [retry, "dispatch", "extra"]
                if kinds[kinds.index(retry):kinds.index("reply")] != expected_path:
                    raise RuntimeError(f"Unexpected slow dispatch sequence: {kinds}")
            lost = int(request["id"]) in c.LATE
            if len(ids) != 2 or (ids[0] != ids[1]) != (lost and duplicates > 0):
                raise RuntimeError(f"Unexpected dispatch IDs: {ids}")
            if lost != any(e["type"] == "timeout" for e in path):
                raise RuntimeError("Timeout outside the seeded schedule")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--panel", help="Use an already running delivery panel")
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
