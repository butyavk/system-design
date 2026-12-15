#!/usr/bin/env python3
"""Record the charge comparisons through the real panel and sync the public copy."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import Request, urlopen

sys.dont_write_bytecode = True

from panel.charge_flow import ATOMIC, RACE, RECORDING, RESTORED, UNAVAILABLE, document

LAB = Path(__file__).resolve().parent
ROOT = LAB.parents[1]
PORT_VARIABLES = ("MONOLITH_PORT", "USER_SERVICE_PORT", "BILLING_SERVICE_PORT", "PROVIDER_PORT", "INGRESS_PORT")
FAULT = "billing_bug_select"
OUTAGE = "billing_down"
WEIGHT = "billing_ingress_service_pct"


def request(panel, path, data=None, *, post=False):
    body = json.dumps(data).encode() if data is not None else None
    message = Request(panel + path, body, {"Content-Type": "application/json"}, method="POST" if post else "GET")
    with urlopen(message, timeout=30) as response:
        return json.load(response)


def port_number(value):
    port = int(value)
    if not 1 <= port <= 65535:
        raise ValueError(f"Invalid process port: {value}")
    return port


def free(port):
    with socket.socket() as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind(("127.0.0.1", port))
        except OSError:
            return False
        return True


def choose_ports():
    ports = {"PANEL_PORT": port_number(os.environ.get("PANEL_PORT", "18090"))}
    ports.update({name: port_number(os.environ[name]) for name in PORT_VARIABLES if name in os.environ})
    if len(set(ports.values())) != len(ports):
        raise ValueError("Each lab process needs its own port.")
    for name, port in ports.items():
        if not free(port):
            raise RuntimeError(f"{name}={port} is in use; choose another port or pass --panel URL.")
    candidates = iter(range(ports["PANEL_PORT"] + 1, 65_536))
    for name in PORT_VARIABLES:
        if name not in ports:
            try:
                ports[name] = next(port for port in candidates if port not in ports.values() and free(port))
            except StopIteration:
                raise RuntimeError("Cannot find enough free ports above PANEL_PORT.") from None
    return {name: str(port) for name, port in ports.items()}


@contextmanager
def panel_url(existing):
    if existing:
        yield existing.rstrip("/")
        return
    ports = choose_ports()
    url = f"http://127.0.0.1:{ports['PANEL_PORT']}"
    with tempfile.TemporaryDirectory(prefix="seam-flow-") as directory:
        log_path = Path(directory) / "panel.log"
        env = dict(os.environ, **ports, NO_OPEN="1", PANEL_HOST="127.0.0.1",
                   LAB_RUN_DIR=directory, PYTHONDONTWRITEBYTECODE="1")
        with log_path.open("w") as log:
            process = subprocess.Popen(["bash", "run.sh"], cwd=LAB, env=env, stdout=log,
                                       stderr=subprocess.STDOUT, start_new_session=True)
            try:
                deadline = time.monotonic() + 150
                while time.monotonic() < deadline:
                    if process.poll() is not None:
                        raise RuntimeError(f"Lab exited with code {process.returncode}.")
                    if f"Control panel: http://localhost:{ports['PANEL_PORT']}" in log_path.read_text():
                        break
                    time.sleep(0.2)
                else:
                    raise TimeoutError("Lab did not start within 150 seconds.")
                yield url
            except BaseException:
                print(log_path.read_text()[-4000:], flush=True)
                raise
            finally:
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=15)
                    except subprocess.TimeoutExpired:
                        os.killpg(process.pid, signal.SIGKILL)
                        process.wait()


def report_load(label):
    load = os.getloadavg()
    print(f"{label}: load {load[0]:.2f} {load[1]:.2f} {load[2]:.2f}", flush=True)
    cpus = os.cpu_count()
    if cpus and any(value > cpus for value in load):
        print(f"Warning: load exceeds the CPU count ({cpus}).", flush=True)
    return load[0]


def wait_for_load(label):
    while report_load(label) > 8:
        print("Waiting for the one-minute load to fall to 8 or below.", flush=True)
        time.sleep(15)


@contextmanager
def controlled_flags(panel):
    initial = request(panel, "/api/state")["flags"]
    modified = {}

    def flag(name, value):
        current = modified.get(name, initial[name])
        if current != value:
            response = request(panel, "/api/flags", {"name": name, "value": value}, post=True)
            if not response.get("ok"):
                raise RuntimeError(f"Could not set {name}: {response}")
            modified[name] = value

    try:
        flag("traffic_on", 0)
        deadline = time.monotonic() + 20
        while request(panel, "/api/state")["pending"]:
            if time.monotonic() >= deadline:
                raise TimeoutError("Existing charge traffic did not drain.")
            time.sleep(0.1)
        yield flag, initial
    finally:
        for name in reversed(list(modified)):
            flag(name, initial[name])


def record(panel, preset, route):
    wait_for_load(preset)
    response = request(panel, f"/api/billing/burst?route={route}&guided=true", post=True)
    run, = request(panel, f"/api/flow?run={preset}")["runs"]
    totals = run["totals"]
    measured = {"ok": totals["accepted"], "business": totals["refused"], "balance": totals["balance"]}
    if (run.get("live") or run["source"] != "panel" or len(run["requests"]) != run["config"]["charges"]
            or any(response.get(key) != value for key, value in measured.items())):
        raise RuntimeError(f"Trace for {preset} disagrees with the charge burst: {totals} / {response}")
    print(f"{preset}: {json.dumps(totals)}", flush=True)
    report_load(f"{preset} finished")
    return dict(run, source="recording")


def write_recording(recording):
    RECORDING.parent.mkdir(exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=RECORDING.parent, delete=False) as stream:
        path = Path(stream.name)
        try:
            json.dump(recording, stream, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
            stream.write("\n")
            stream.close()
            path.chmod(0o644)
            path.replace(RECORDING)
        finally:
            path.unlink(missing_ok=True)
    subprocess.run(["node", "scripts/sync-flows.mjs"], cwd=ROOT, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--panel", help="Use an already running charge panel")
    args = parser.parse_args()
    wait_for_load("Recording start")
    with panel_url(args.panel) as panel, controlled_flags(panel) as (flag, initial):
        flag(OUTAGE, 0)
        flag(FAULT, 1)
        race = record(panel, RACE, "shop")
        flag(FAULT, 0)
        atomic = record(panel, ATOMIC, "shop")

        if not initial["billing_cleanup_mono_api"]:
            flag(WEIGHT, 100)
        flag(OUTAGE, 1)
        unavailable = record(panel, UNAVAILABLE, "service")
        flag(OUTAGE, 0)
        restored = record(panel, RESTORED, "service")

    recording = document((race, atomic, unavailable, restored), "record_flow.py")
    if len(recording["questions"]) != 4 or any(not run["causes"] for run in recording["runs"]):
        raise RuntimeError("Observed charge outcomes did not support all comparisons.")
    write_recording(recording)


if __name__ == "__main__":
    main()
