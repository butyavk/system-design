#!/usr/bin/env python3
"""Record the CDN's lockstep runs and sync the public flow."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

from lab.flow import DURATION, PRESETS, RECORDING, TICK_MS, flow_document


LAB = Path(__file__).resolve().parent
ROOT = LAB.parents[1]


def request(url, path, body=None):
    payload = None if body is None else json.dumps(body).encode()
    req = Request(url + path, data=payload, headers={"Content-Type": "application/json"})
    with urlopen(req, timeout=10) as reply:
        return json.load(reply)


@contextmanager
def panel_url(url):
    if url:
        yield url.rstrip("/")
        return
    port = os.environ.get("PANEL_PORT", "18197")
    url = f"http://127.0.0.1:{port}"
    env = os.environ | {"NO_OPEN": "1", "PANEL_PORT": port, "PANEL_HOST": "127.0.0.1"}
    with tempfile.TemporaryDirectory(prefix="premiere-flow-") as directory:
        log_path = Path(directory) / "panel.log"
        with log_path.open("w") as log:
            process = subprocess.Popen(["bash", "./run.sh"], cwd=LAB, env=env, stdout=log, stderr=log)
        try:
            deadline = time.monotonic() + 90
            while process.poll() is None and time.monotonic() < deadline:
                # Wait for our own launcher even if another service owns the port.
                if "Control panel:" in log_path.read_text():
                    try:
                        request(url, "/api/state")
                    except URLError:
                        pass
                    else:
                        break
                time.sleep(.1)
            else:
                raise RuntimeError(f"Panel did not start at {url}:\n{log_path.read_text()}")
            yield url
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()


def record(url, preset):
    state = request(url, "/api/state")
    started = request(url, "/api/run", dict(epoch=state["epoch"], preset=preset, fast=True))
    deadline = time.monotonic() + 90
    while time.monotonic() < deadline:
        state = request(url, "/api/state")
        if state["epoch"] != started["epoch"]:
            raise RuntimeError(f"Another panel action interrupted {preset}")
        if state["error"]:
            raise RuntimeError(f"{preset}: {state['error']}")
        if not state["running"]:
            data = request(url, f"/api/flow?run={preset}")
            confirmed = request(url, "/api/state")
            if confirmed["epoch"] != started["epoch"]:
                raise RuntimeError(f"Another panel action replaced {preset}")
            run, = data["runs"]
            if (run["id"] != preset or run["source"] != "panel" or run.get("live")
                    or run["samples"][-1]["t"] != DURATION - TICK_MS):
                raise RuntimeError(f"Panel returned an incomplete flow for {preset}")
            return run | {"source": "recording"}
        time.sleep(.1)
    raise TimeoutError(f"Timed out recording {preset}")


def report_load(label):
    load, cpus = os.getloadavg(), os.cpu_count()
    print(f"{label}: load averages (1/5/15 min) {load}, CPUs {cpus}", flush=True)
    if cpus is not None and max(load) > cpus:
        print(f"Warning: load average exceeds the CPU count ({cpus}).", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--panel", help="use an already running instrumented panel")
    args = parser.parse_args()
    runs = []
    with panel_url(args.panel) as url:
        report_load("Before recording")
        for preset in PRESETS:
            run = record(url, preset)
            runs.append(run)
            print(preset, json.dumps(run["totals"], sort_keys=True), flush=True)
        report_load("After recording")

    data = flow_document(runs, "record_flow.py")
    encoded = (json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode()
    if len(encoded) > 600 * 1024:
        raise RuntimeError(f"Recording exceeds the flow budget: {len(encoded)} bytes")
    RECORDING.parent.mkdir(exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=RECORDING.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(encoded)
            stream.close()
            temporary.chmod(0o644)
            temporary.replace(RECORDING)
        finally:
            temporary.unlink(missing_ok=True)
    subprocess.run(["node", "scripts/sync-flows.mjs"], cwd=ROOT, check=True)


if __name__ == "__main__":
    main()
