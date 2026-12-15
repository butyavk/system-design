#!/usr/bin/env python3
"""Record the flow of the walkthrough runs into flow/flow.json.

    python3 labs/dual-write-outbox/record_flow.py                                # starts the lab, records, stops it
    python3 labs/dual-write-outbox/record_flow.py --panel http://127.0.0.1:8192  # use a running panel

It runs the walkthrough presets one after another (db-first, outbox, dedup). The services note
each step of each order on the shared monotonic clock; the panel turns the notes into the
recording (`lab/flow.py`). This script checks that what the notes counted equals what the
panel's own reconciliation counted, retries a run whose fault schedule did not play out (a
heavily loaded machine can stretch the timing), writes the recording and copies it to
public/lab-flow. Run it on a quiet machine: the numbers it prints depend on timing a little.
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

FIRST_PORT = 18192
ATTEMPTS = 3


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
    log = tempfile.NamedTemporaryFile("w+", prefix="outbox-lab-", suffix=".log", delete=False)
    env = dict(os.environ, NO_OPEN="1", PANEL_PORT=str(port), PANEL_HOST="127.0.0.1")
    proc = subprocess.Popen(["./run.sh"], cwd=HERE, env=env, stdout=log, stderr=subprocess.STDOUT,
                            start_new_session=True)
    base = "http://127.0.0.1:{0}".format(port)
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            log.seek(0)
            sys.exit("The lab did not start (it may already run from this folder; use --panel URL):\n"
                     + log.read())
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
    """Run one preset to the end. Returns the panel's last reconciliation."""
    call(base, "/api/run", dict(preset=preset))
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        state = call(base, "/api/state")
        if state["state"] == "done":
            return state["history"]
        if state["state"] == "error":
            sys.exit("{0}: {1}".format(preset, state["error"]))
        time.sleep(.1)
    sys.exit("{0}: did not finish in a minute".format(preset))


def problems(preset, totals, end, history):
    """What the notes counted must equal the panel's reconciliation, and the fault schedule must have played."""
    found = []
    pairs = dict(saved="orders", rollbacks="rollbacks", lost="order_crashes", duplicates="duplicates",
                 extra="extra_shipments", shipments="shipments", published="published",
                 relay_crashes="relay_crashes", consumer_crashes="consumer_crashes", ambiguous="ambiguous",
                 unheard="missing")
    for key, theirs in pairs.items():
        if totals[key] != end[theirs]:
            found.append("notes counted {0}={1}, reconciliation {2}={3}".format(key, totals[key], theirs, end[theirs]))
    peak = max(sample["backlog"] for sample in history)
    if abs(totals["backlog"] - peak) > 2:
        found.append("peak backlog {0} in the notes, {1} in the reconciliation".format(totals["backlog"], peak))
    if preset == "db-first" and totals["lost"] < 6:
        found.append("only {0} orders lost, the lab's own check expects 6 or more".format(totals["lost"]))
    if preset != "db-first":
        if min(totals["ambiguous"], totals["relay_crashes"], totals["consumer_crashes"]) < 2:
            found.append("fewer than two of each repeated-publish failure")
        if totals["backlog"] < flow.BACKLOG_WARN:
            found.append("the outbox backlog stayed under {0}".format(flow.BACKLOG_WARN))
        if totals["lost"]:
            found.append("{0} events lost with an outbox".format(totals["lost"]))
        if preset == "outbox" and totals["extra"] != totals["duplicates"]:
            found.append("not every repeated delivery made an extra shipment")
        if preset == "dedup" and (totals["extra"] or totals["skipped"] != totals["duplicates"]):
            found.append("dedup did not skip every repeated delivery")
    return found


def record(base, preset):
    for attempt in range(1, ATTEMPTS + 1):
        history = run_preset(base, preset)
        built = call(base, "/api/flow?run=" + preset)
        run = next((r for r in built["runs"] if r["id"] == preset and r["source"] == "panel"), None)
        if run is None:
            sys.exit("The panel returned no run {0}: {1}".format(preset, [r["id"] for r in built["runs"]]))
        found = problems(preset, run["totals"], history[-1], history)
        if not found:
            return run
        print("  {0}: attempt {1} rejected: {2}".format(preset, attempt, "; ".join(found)), flush=True)
    sys.exit("{0}: the run did not match the reconciliation after {1} attempts".format(preset, ATTEMPTS))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--panel", help="URL of a running panel; otherwise the lab is started and stopped here")
    parser.add_argument("--no-sync", action="store_true", help="do not copy the recording to public/lab-flow")
    args = parser.parse_args()

    cpus = os.cpu_count() or 1
    print("Load at start (1/5/15 min): {0}, CPUs: {1}".format([round(v, 2) for v in os.getloadavg()], cpus),
          flush=True)
    if os.getloadavg()[0] > cpus:
        print("WARNING: the machine is busy. Timing-dependent numbers such as the backlog peak will be noisy; "
              "wait for a quieter moment if you can.", flush=True)
    proc = log = None
    if args.panel:
        base = args.panel.rstrip("/")
    else:
        port = free_port()
        print("Starting the lab on port {0}".format(port), flush=True)
        proc, base, log = start_lab(port)
    peak_load = 0.0
    try:
        runs = []
        for preset in flow.FLOW_PRESETS:
            runs.append(record(base, preset))
            peak_load = max(peak_load, os.getloadavg()[0])
            print("  {0}: recorded".format(preset), flush=True)
        call(base, "/api/reset", {})
    finally:
        if proc:
            stop_lab(proc, log)
    recording = flow.recording_document(runs)

    out = HERE / "flow" / "flow.json"
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps(recording, ensure_ascii=False, separators=(",", ":")) + "\n")
    print("\nWrote {0} ({1:.0f} KB)".format(out.relative_to(ROOT), out.stat().st_size / 1024))
    for run in recording["runs"]:
        t = run["totals"]
        print("  {0:9} {1:6} saved {2:>2}  lost {3}  peak backlog {4:>2}  repeated deliveries {5:>2}  extra shipments {6:>2}"
              "  skipped {7:>2}  log repeats {8}  [{9} samples, {10} requests, {11} causes, {12} ms]".format(
                  run["id"], run["role"], t["saved"], t["lost"], t["backlog"], t["duplicates"], t["extra"],
                  t["skipped"], t["log_repeats"], len(run["samples"]), len(run["requests"]), len(run["causes"]),
                  run["duration"]))
    load = os.getloadavg()
    print("Load at the end (1/5/15 min): {0}; highest 1-minute load after a run: {1}".format(
        [round(v, 2) for v in load], round(peak_load, 2)))
    if max(load[0], peak_load) > cpus:
        print("WARNING: load exceeded the CPU count ({0}). Re-record on a quiet machine for clean figures.".format(cpus))

    if not args.no_sync:
        subprocess.run(["node", "scripts/sync-flows.mjs"], cwd=str(ROOT), check=True)
        check = subprocess.run(["node", "scripts/check-flows.mjs", str(out)], cwd=str(ROOT))
        sys.exit(check.returncode)


if __name__ == "__main__":
    main()
