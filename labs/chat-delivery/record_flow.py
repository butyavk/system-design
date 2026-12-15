#!/usr/bin/env python3
"""Record all four chat-delivery presets and sync the public copy."""
import argparse
from datetime import date
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import tempfile
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

from panel.experiment import PRESETS
from panel.flow_text import flow_document


LAB = Path(__file__).resolve().parent
ROOT = LAB.parents[1]
DESTINATION = LAB / "flow" / "flow.json"


def request(panel, path, method="GET"):
    with urlopen(Request(panel + path, method=method), timeout=30) as response:
        return json.load(response)


def start_panel(port):
    with socket.socket() as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind(("127.0.0.1", port))
        except OSError as error:
            raise SystemExit(f"Cannot use PANEL_PORT={port}: {error}; use --panel for a running panel.")
    return subprocess.Popen(
        ["bash", "run.sh"], cwd=LAB, start_new_session=True,
        env={**os.environ, "PANEL_PORT": str(port), "PANEL_HOST": "127.0.0.1", "NO_OPEN": "1",
             "PYTHONDONTWRITEBYTECODE": "1"},
    )


def wait_for_panel(panel, process):
    deadline = time.monotonic() + 90
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"Panel exited with status {process.returncode}.")
        try:
            request(panel, "/api/flow")
            return
        except URLError:
            time.sleep(0.15)
    raise TimeoutError(f"The panel at {panel} did not start.")


def stop_panel(process):
    try:
        os.killpg(process.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait()


def report_load(label):
    load = os.getloadavg()
    cores = os.cpu_count()
    print(f"{label}: load averages {load[0]:.2f}, {load[1]:.2f}, {load[2]:.2f}; CPUs {cores}", flush=True)
    if cores is not None and any(value > cores for value in load):
        print(f"Warning: load exceeds the CPU count ({cores}).", flush=True)


def write_recording(document):
    DESTINATION.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=DESTINATION.parent, delete=False) as output:
        temp = Path(output.name)
        try:
            json.dump(document, output, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
            output.write("\n")
            output.close()
            temp.chmod(0o644)
            temp.replace(DESTINATION)
        finally:
            temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--panel", help="URL of an already running chat-delivery panel")
    args = parser.parse_args()

    process = None
    try:
        if args.panel:
            panel = args.panel.rstrip("/")
        else:
            raw_port = os.environ.get("PANEL_PORT", "18200")
            if not raw_port.isascii() or not raw_port.isdecimal() or not 1 <= int(raw_port) <= 65535:
                parser.error("PANEL_PORT must be an integer between 1 and 65535")
            port = int(raw_port)
            panel = f"http://127.0.0.1:{port}"
            process = start_panel(port)
            wait_for_panel(panel, process)

        report_load("Before recording")
        runs = []
        for preset in PRESETS:
            run = request(panel, f"/api/flow/run?preset={preset}", method="POST")
            if run.get("id") != preset or run.get("source") != "panel" or run.get("x-active"):
                raise RuntimeError(f"The panel did not return a completed {preset} run.")
            runs.append({**run, "source": "recording"})
            print(f"{preset} ({run['duration']} ms): {json.dumps(run['totals'], sort_keys=True)}", flush=True)
        report_load("After recording")
        write_recording(flow_document(runs, date.today().isoformat(), source="record_flow.py"))
        subprocess.run(["node", "scripts/sync-flows.mjs"], cwd=ROOT, check=True)
    finally:
        if process is not None:
            stop_panel(process)


if __name__ == "__main__":
    main()
