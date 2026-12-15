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
import re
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
MAX_LOAD = 8                # one-minute load average above which timing-sensitive runs are not recorded


def call(base, path, body=None, timeout=60):
    data = None if body is None else json.dumps(body).encode()
    request = Request(base + path, data=data, headers={"Content-Type": "application/json"})
    with urlopen(request, timeout=timeout) as response:
        return json.load(response)


def listening(port):
    with socket.socket() as probe:
        probe.settimeout(0.5)
        return probe.connect_ex(("127.0.0.1", port)) == 0


def free_port():
    chosen = os.environ.get("PANEL_PORT")
    if chosen:
        if not chosen.isdigit() or not 1 <= int(chosen) <= 65535:
            sys.exit("PANEL_PORT must be an integer from 1 to 65535.")
        port = int(chosen)
        if listening(port):
            sys.exit("Port {0} is already in use. Pick a free PANEL_PORT, or pass --panel URL to use "
                     "the panel that runs there.".format(port))
        return port
    port = FIRST_PORT
    while listening(port):
        port += 1
    return port


def listener_pids(port):
    """Processes that listen on the port, or None when neither lsof nor ss is available."""
    for command in (["lsof", "-nP", "-iTCP:{0}".format(port), "-sTCP:LISTEN", "-t"],
                    ["ss", "-ltnpH", "sport = :{0}".format(port)]):
        try:
            out = subprocess.run(command, capture_output=True, text=True, timeout=10).stdout
        except (OSError, subprocess.TimeoutExpired):
            continue
        return {int(n) for n in (out.split() if command[0] == "lsof" else re.findall(r"pid=(\d+)", out))}
    return None


def family(root):
    """The process and all its descendants."""
    out = subprocess.run(["ps", "-A", "-o", "pid=,ppid="], capture_output=True, text=True).stdout
    children = {}
    for line in out.splitlines():
        pid, parent = (int(x) for x in line.split())
        children.setdefault(parent, []).append(pid)
    found, queue = {root}, [root]
    while queue:
        for child in children.get(queue.pop(), []):
            if child not in found:
                found.add(child)
                queue.append(child)
    return found


def wait_for_load(patience):
    """Wait for a quiet machine. Fail, before anything runs, when it does not calm down in time."""
    deadline = time.monotonic() + patience
    while True:
        load = os.getloadavg()[0]
        print("Load (1 min): {0:.2f}".format(load), flush=True)
        if load <= MAX_LOAD:
            return
        if time.monotonic() >= deadline:
            sys.exit("The one-minute load stayed above {0} for {1} s. Nothing was recorded; try again on a "
                     "quieter machine or raise --patience.".format(MAX_LOAD, patience))
        print("Waiting for the one-minute load to fall to {0} or below.".format(MAX_LOAD), flush=True)
        time.sleep(15)


def start_lab(port):
    log = tempfile.NamedTemporaryFile("w+", prefix="outbox-lab-", suffix=".log", delete=False)
    env = dict(os.environ, NO_OPEN="1", PANEL_PORT=str(port), PANEL_HOST="127.0.0.1")
    proc = subprocess.Popen(["./run.sh"], cwd=HERE, env=env, stdout=log, stderr=subprocess.STDOUT,
                            start_new_session=True)
    # From here on the lab runs: any failure, including a reply that is not JSON, stops it first.
    try:
        base = "http://127.0.0.1:{0}".format(port)
        deadline = time.monotonic() + 180
        while time.monotonic() < deadline:
            if proc.poll() is not None:
                log.seek(0)
                sys.exit("The lab did not start (it may already run from this folder; use --panel URL):\n"
                         + log.read())
            try:
                call(base, "/api/state", timeout=2)
            except (URLError, OSError):
                time.sleep(.3)
                continue
            # Something answered. Make sure it is the lab that was just launched, not another panel.
            owners = listener_pids(port)
            if owners is None:
                sys.exit("Cannot confirm that the lab started here answers on port {0}: neither lsof nor ss is "
                         "available. Nothing was recorded; install one of them or pass --panel URL.".format(port))
            if not owners & family(proc.pid):
                sys.exit("Port {0} is answered by process {1}, not by the lab that was launched. "
                         "Nothing was recorded.".format(port, ", ".join(map(str, sorted(owners))) or "unknown"))
            return proc, base, log
        sys.exit("The lab did not answer within 3 minutes.")
    except BaseException:
        stop_lab(proc, log)
        raise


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
    """Run one preset to the end. Returns the panel's reconciliation history.

    The reconciliation ends the experiment; the services' notes are fetched a moment later. A run whose
    notes are missing or cut short has no flow, so it fails here and is never recorded.
    """
    epoch = call(base, "/api/run", dict(preset=preset))["epoch"]
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        state = call(base, "/api/state")
        if state.get("epoch") != epoch:
            sys.exit("{0}: another experiment replaced this run".format(preset))
        if state["state"] == "error":
            sys.exit("{0}: {1}".format(preset, state["error"]))
        if state["state"] == "done":
            if state["trace"] == "pending":
                time.sleep(.1)
                continue
            if state["trace"] != "ready":
                sys.exit("{0}: the services' notes were not collected ({1}); the run has no flow".format(
                    preset, state["trace_error"] or state["trace"]))
            return state["history"]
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
        if totals["relay_replays"] != totals["relay_crashes"]:
            found.append("{0} relay crashes, but the relay published the same event again after {1}".format(
                totals["relay_crashes"], totals["relay_replays"]))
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
        if run is None or run.get("live"):
            sys.exit("The panel returned no finished run {0}: {1}".format(preset, [r["id"] for r in built["runs"]]))
        found = problems(preset, run["totals"], history[-1], history)
        if not found:
            return run
        print("  {0}: attempt {1} rejected: {2}".format(preset, attempt, "; ".join(found)), flush=True)
    sys.exit("{0}: the run did not match the reconciliation after {1} attempts".format(preset, ATTEMPTS))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--panel", help="URL of a running panel; otherwise the lab is started and stopped here")
    parser.add_argument("--no-sync", action="store_true", help="do not copy the recording to public/lab-flow")
    parser.add_argument("--patience", type=int, default=600,
                        help="seconds to wait for the one-minute load to fall to {0} (default 600)".format(MAX_LOAD))
    args = parser.parse_args()

    cpus = os.cpu_count() or 1
    print("Load at start (1/5/15 min): {0}, CPUs: {1}".format([round(v, 2) for v in os.getloadavg()], cpus),
          flush=True)
    wait_for_load(args.patience)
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
            wait_for_load(args.patience)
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
