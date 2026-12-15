#!/usr/bin/env python3
"""Record the flow of the walkthrough runs into flow/flow.json.

    python3 labs/kafka-partitions/record_flow.py            # starts the lab, records, stops it
    python3 labs/kafka-partitions/record_flow.py --panel http://127.0.0.1:8198   # use a running panel

It runs the presets (hot -> salt, commit before / after -> idempotent) on the model clock,
which does not depend on how busy the machine is. The panel follows each order through its
partition, consumer and the sink, samples every tick, and detects causes from measured
thresholds (lib `lab.flow`). This script drives the runs, checks that the followed totals match
the panel's own summary, writes the recording and copies it to public/lab-flow.
"""
import argparse
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))

from lab import flow  # noqa: E402

PRESETS = ("hot", "salt", "before", "after", "idempotent")
FIRST_PORT = 18198


def call(base, path, body=None, timeout=60):
    data = None if body is None else json.dumps(body).encode()
    request = Request(base + path, data=data, headers={"Content-Type": "application/json"})
    with urlopen(request, timeout=timeout) as response:
        return json.load(response)


def free_port():
    port = int(os.environ.get("PANEL_PORT") or 0)
    if port:
        return port
    port = FIRST_PORT
    while True:
        with socket.socket() as probe:
            if probe.connect_ex(("127.0.0.1", port)) != 0:
                return port
        port += 1


def start_lab(port):
    log = tempfile.NamedTemporaryFile("w+", prefix="kafka-lab-", suffix=".log", delete=False)
    env = dict(os.environ, NO_OPEN="1", PANEL_PORT=str(port), PANEL_HOST="127.0.0.1")
    proc = subprocess.Popen(["./run.sh"], cwd=HERE, env=env, stdout=log, stderr=subprocess.STDOUT,
                            start_new_session=True)
    base = f"http://127.0.0.1:{port}"
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            log.seek(0)
            sys.exit(f"The lab did not start (it may already run from this folder; use --panel URL):\n{log.read()}")
        try:
            call(base, "/api/state", timeout=2)
            return proc, base, log
        except (URLError, OSError):
            time.sleep(.3)
    stop_lab(proc, log)
    sys.exit("The lab did not answer within 3 minutes.")


def stop_lab(proc, log):
    if proc.poll() is None:
        proc.send_signal(signal.SIGINT)
        try:
            proc.wait(20)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL)
    log.close()
    Path(log.name).unlink(missing_ok=True)


def run_preset(base, preset):
    state = call(base, "/api/state")
    call(base, "/api/run", dict(epoch=state["epoch"], preset=preset, pace=False))
    deadline = time.monotonic() + 240
    while time.monotonic() < deadline:
        state = call(base, "/api/state")
        if not state["running"]:
            break
        time.sleep(.1)
    else:
        sys.exit(f"{preset}: did not finish in 4 minutes")
    if state["error"]:
        sys.exit(f"{preset}: {state['error']}")
    return state["summary"]


def verify(preset, summary, run):
    """The followed totals must equal the panel's own summary of the same run."""
    totals = run["totals"]
    expect = dict(shown_hot=summary["store_count"], shown=summary["applied"], repeats=summary["duplicates"],
                  replayed=summary["replayed"], lost=summary["lost"], commits=summary["commits"],
                  out_of_order=summary["out_of_order"].get("3", 0), produced=summary["produced"])
    for key, value in expect.items():
        if totals[key] != value:
            sys.exit(f"{preset}: traced {key}={totals[key]} but the panel counted {value}")
    if totals["max_lag"] != max(summary["peak_lag"]) or totals["max_age"] != max(summary["peak_age"]):
        sys.exit(f"{preset}: traced peaks differ from the panel's")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--panel", help="URL of a running panel; otherwise the lab is started and stopped here")
    parser.add_argument("--no-sync", action="store_true", help="do not copy the recording to public/lab-flow")
    args = parser.parse_args()

    cpus = os.cpu_count() or 1
    print(f"Load at start (1/5/15 min): {[round(v, 2) for v in os.getloadavg()]}, CPUs: {cpus}", flush=True)
    proc = log = None
    if args.panel:
        base = args.panel.rstrip("/")
    else:
        port = free_port()
        print(f"Starting the lab on port {port}", flush=True)
        proc, base, log = start_lab(port)
    try:
        summaries = {}
        for preset in PRESETS:
            summaries[preset] = run_preset(base, preset)
            print(f"  {preset}: done at model time {summaries[preset]['t']} s", flush=True)
        document = call(base, "/api/flow")
        panel_state = call(base, "/api/state")
    finally:
        if proc:
            stop_lab(proc, log)
    wanted = {flow.run_id(preset): preset for preset in PRESETS}
    built = [run for run in document["runs"] if run["id"] in wanted and run["source"] == "panel"]
    built.sort(key=lambda run: list(wanted).index(run["id"]))
    if [run["id"] for run in built] != list(wanted):
        sys.exit(f"The panel returned runs {[r['id'] for r in document['runs']]}, expected {list(wanted)}")
    for run in built:
        verify(wanted[run["id"]], summaries[wanted[run["id"]]], run)
    recording = flow.recording_document(built)

    out = HERE / "flow" / "flow.json"
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps(recording, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"\nWrote {out.relative_to(ROOT)} ({out.stat().st_size / 1024:.0f} KB)")
    for run in recording["runs"]:
        t = run["totals"]
        print(f"  {run['id']:14} {run['role']:6} peak lag {t['max_lag']:>3}  oldest {t['max_age']:>4} s  spare {t['spare']}"
              f"  store #3 in view {t['shown_hot']:>3}/{t['hot_orders']}  out of order {t['out_of_order']:>2}"
              f"  lost {t['lost']}  extra notifications {t['repeats']}  replayed {t['replayed']}"
              f"  [{len(run['samples'])} samples, {len(run['requests'])} requests, {len(run['causes'])} causes]")
    load = os.getloadavg()
    print(f"Load at the end (1/5/15 min): {[round(v, 2) for v in load]}, panel host load: {[round(v, 2) for v in panel_state['load']]}")
    if max(load[0], panel_state["load"][0]) > cpus:
        print(f"WARNING: load exceeded the CPU count ({cpus}). The model clock does not depend on it, "
              "but re-record on a quiet machine if you want the load figures in the log to be clean.")

    if not args.no_sync:
        subprocess.run(["node", "scripts/sync-flows.mjs"], cwd=ROOT, check=True)
        check = subprocess.run(["node", "scripts/check-flows.mjs", str(out)], cwd=ROOT)
        sys.exit(check.returncode)


if __name__ == "__main__":
    main()
