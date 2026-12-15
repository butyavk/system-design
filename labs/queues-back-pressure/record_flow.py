#!/usr/bin/env python3
"""Record the walkthrough and preset comparisons through the normal panel API."""

import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

from panel import flow

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def loads(label):
    reading = os.getloadavg()
    cpus = os.cpu_count() or 1
    print(f"{label}: load {reading}, CPUs {cpus}", flush=True)
    if reading[0] > cpus:
        print("Warning: one-minute load exceeds the CPU count.", flush=True)
    return reading[0]


def wait_for_load():
    while loads("Before recording") > 8:
        print("Waiting for one-minute load to fall to 8 or below.", flush=True)
        time.sleep(30)


def api(panel, path, data=None):
    payload = None if data is None else json.dumps(data).encode()
    request = Request(panel + path, payload, {"Content-Type": "application/json"})
    with urlopen(request, timeout=10) as response:
        return json.load(response)


def interpreter(directory):
    candidates = [os.environ.get("PYTHON")] if os.environ.get("PYTHON") else [
        str(HERE / ".venv/bin/python"), sys.executable,
        *(f"python3.{minor}" for minor in range(15, 10, -1)),
    ]
    base = None
    for candidate in candidates:
        executable = shutil.which(candidate)
        if not executable:
            continue
        supported = subprocess.run([executable, "-c", "import sys; sys.exit(sys.version_info < (3, 11))"])
        if supported.returncode:
            continue
        base = base or executable
        imports = subprocess.run([executable, "-c", "import fastapi, uvicorn"],
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if imports.returncode == 0:
            return executable
    if not base:
        raise RuntimeError("The panel needs Python 3.11 or newer.")
    subprocess.run([base, "-m", "venv", directory], check=True)
    python = str(Path(directory) / "bin/python")
    subprocess.run([python, "-m", "pip", "install", "-q", "--disable-pip-version-check",
                    "-r", str(HERE / "requirements.txt")], check=True)
    return python


@contextmanager
def local_panel(port):
    with tempfile.TemporaryDirectory(prefix="queues-flow-") as directory:
        with socket.socket() as listener:
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            listener.bind(("127.0.0.1", port))
            python = interpreter(directory)
            fd = listener.fileno()
            process = subprocess.Popen(
                [python, "-m", "uvicorn", "panel.main:app", "--fd", str(fd), "--log-level", "warning"],
                cwd=HERE, pass_fds=(fd,), env=os.environ | {"PYTHONDONTWRITEBYTECODE": "1"},
            )
        panel = f"http://127.0.0.1:{port}"
        try:
            deadline = time.monotonic() + 15
            while time.monotonic() < deadline and process.poll() is None:
                try:
                    api(panel, "/api/state")
                    break
                except URLError:
                    time.sleep(.1)
            else:
                raise RuntimeError(f"Panel failed to start at {panel} (exit {process.poll()}).")
            yield panel
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=12)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()


def wait_for_run(panel, epoch):
    deadline = time.monotonic() + 25
    while time.monotonic() < deadline:
        state = api(panel, "/api/state")
        if state["epoch"] != epoch:
            raise RuntimeError("The panel experiment was replaced during recording.")
        if state["state"] == "complete":
            return state["summary"]
        if state["state"] == "failed":
            raise RuntimeError(state["error"])
        time.sleep(.12)
    raise TimeoutError("The panel experiment did not finish.")


def verify_totals(run, summary):
    # In-flight workers can finish between the panel read and the final trace
    # read. Admission counters and the panel's p99 are fixed by then.
    expected = {key: summary[key] for key in ("accepted", "rejected")}
    expected["p99_ms"] = round(summary["p99"] * 1000)
    for key, value in expected.items():
        if run["totals"][key] != value:
            raise RuntimeError(f"{run['id']}: trace {key} differs from the panel summary.")


def record(panel):
    runs = []
    epoch = None
    try:
        for preset in flow.LABELS:
            wait_for_load()
            state = api(panel, "/api/state")
            if state["state"] not in ("idle", "complete", "failed"):
                raise RuntimeError("There is an active experiment in the panel.")
            started = api(panel, "/api/control", dict(action="run", preset=preset, epoch=state["epoch"]))
            epoch = started["epoch"]
            summary = wait_for_run(panel, epoch)
            run, = api(panel, f"/api/flow?run={preset}")["runs"]
            current = api(panel, "/api/state")
            if run["source"] != "panel" or run.get("live") or current["epoch"] != epoch:
                raise RuntimeError(f"Could not capture a complete panel run for {preset}.")
            verify_totals(run, summary)
            print(preset, json.dumps(run["totals"]), flush=True)
            loads(f"After {preset}")
            runs.append(run | {"source": "recording"})
    finally:
        if epoch is not None and api(panel, "/api/state")["epoch"] == epoch:
            api(panel, "/api/control", dict(action="reset", epoch=epoch))
    if any(job is None for job in flow.main_cases({run["id"]: run for run in runs})):
        raise RuntimeError("The main runs did not produce the three paired job examples.")
    return flow.document(runs, "record_flow.py")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--panel", help="Record through an already running panel")
    args = parser.parse_args()
    if args.panel:
        document = record(args.panel.rstrip("/"))
    else:
        with local_panel(int(os.environ.get("PANEL_PORT", "18194"))) as panel:
            document = record(panel)
    payload = json.dumps(document, ensure_ascii=False, separators=(",", ":")) + "\n"
    if len(payload.encode()) > 600 * 1024:
        raise RuntimeError("The flow recording exceeds the 600 KB budget.")
    flow.RECORDING.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".record-", dir=flow.RECORDING.parent) as directory:
        candidate = Path(directory) / "flow.json"
        candidate.write_text(payload, encoding="utf-8")
        subprocess.run(["node", "scripts/check-flows.mjs", str(candidate)], cwd=ROOT, check=True)
        candidate.replace(flow.RECORDING)
    subprocess.run(["node", "scripts/sync-flows.mjs"], cwd=ROOT, check=True)


if __name__ == "__main__":
    main()
