#!/usr/bin/env python3
"""Record the walkthrough runs into flow/flow.json.

    python3 labs/consistent-hashing/record_flow.py                        # starts the lab, records, stops it
    python3 labs/consistent-hashing/record_flow.py --panel http://127.0.0.1:8199   # use a running panel

It runs the four presets (modulo, sparse, ring, hot) in the panel, as the page buttons do, and
reads them back from GET /api/flow. The panel replays the same 100,000 key lookups in every run on
a model clock, so the recording does not depend on how busy the machine is: a second recording is
identical to the first apart from its date. The script checks that the traced totals agree with the
panel's own /api/measure numbers, writes the recording and copies it to public/lab-flow.
"""
import argparse
import datetime
import json
import os
import re
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import time
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import urlopen

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
FIRST_PORT = 18198

# The same settings the preset buttons of the panel send.
DEFAULTS = dict(algorithm="modulo", nodes=4, change="add", replicas=128, hot_percent=0)
PRESETS = {
    "modulo": {},
    "sparse": dict(algorithm="ring", replicas=1),
    "ring": dict(algorithm="ring"),
    "hot": dict(algorithm="ring", hot_percent=40),
}


def call(base, path, timeout=120):
    with urlopen(base + path, timeout=timeout) as response:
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


def port_busy(port):
    with socket.socket() as probe:
        return probe.connect_ex(("127.0.0.1", port)) == 0


def listener_pids(port):
    """Processes that listen on the port, or None when neither lsof nor ss is available."""
    for command in (["lsof", "-nP", f"-iTCP:{port}", "-sTCP:LISTEN", "-t"],
                    ["ss", "-ltnpH", f"sport = :{port}"]):
        try:
            out = subprocess.run(command, capture_output=True, text=True, timeout=10).stdout
        except (OSError, subprocess.TimeoutExpired):
            continue
        return {int(n) for n in (out.split() if command[0] == "lsof" else re.findall(r"pid=(\d+)", out))}
    return None


def parent_of(pid):
    out = subprocess.run(["ps", "-o", "ppid=", "-p", str(pid)], capture_output=True, text=True).stdout.strip()
    return int(out) if out else 0


def launched_here(proc, port):
    """True when the process that listens on the port is the launched lab or one of its children,
    False when it is another process, None when no tool can tell (no lsof or ss)."""
    pids = listener_pids(port)
    if pids is None:
        return None
    for pid in pids:
        for _ in range(8):
            if pid == proc.pid:
                return True
            pid = parent_of(pid)
    return False


def wait_for_load(patience, limit):
    """Wait until the one-minute load is at most `limit`; stop before the run if it never is."""
    deadline = time.monotonic() + patience
    while True:
        load = os.getloadavg()[0]
        if not limit or load <= limit:
            return
        if time.monotonic() >= deadline:
            sys.exit(f"The one-minute load stayed at {load:.1f}, above {limit}, for {patience} s. Nothing was recorded. "
                     "Try again on a quieter machine or raise --max-load.")
        print(f"Waiting for the one-minute load to fall to {limit} (now {load:.1f})", flush=True)
        time.sleep(15)


def start_lab(port):
    log = tempfile.NamedTemporaryFile("w+", prefix="consistent-hashing-", suffix=".log", delete=False)
    env = dict(os.environ, NO_OPEN="1", PANEL_PORT=str(port), PANEL_HOST="127.0.0.1")
    proc = subprocess.Popen(["./run.sh"], cwd=HERE, env=env, stdout=log, stderr=subprocess.STDOUT,
                            start_new_session=True)
    # From here on the lab runs: any failure, including a reply that is not JSON, stops it first.
    try:
        base = f"http://127.0.0.1:{port}"
        deadline = time.monotonic() + 180
        while time.monotonic() < deadline:
            if proc.poll() is not None:
                log.seek(0)
                sys.exit(f"The lab did not start (it may already run from this folder; use --panel URL):\n{log.read()}")
            try:
                call(base, "/api/measure", timeout=2)
            except (URLError, OSError):
                time.sleep(.3)
                continue
            # Something answered. Accept it only if the launched lab owns the port, not a panel that was already there.
            owned = launched_here(proc, port)
            if owned is None:
                sys.exit(f"Cannot confirm that the lab started here answers on port {port}: neither lsof nor ss "
                         "is available. Nothing was recorded; install one of them or pass --panel URL.")
            if owned and proc.poll() is None:
                return proc, base, log
            sys.exit(f"Port {port} answers, but not from the lab started here. Nothing was recorded.")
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


def verify(preset, measured, run):
    """The traced totals must agree with the numbers the panel itself reports for the same setting."""
    totals = run["totals"]
    keys, requests = measured["key_count"], measured["request_count"]
    after = measured["after"]
    expect = dict(moved_keys=measured["moved"], max_keys=round(max(s["keys"] for s in after) * 100 / keys, 1))
    for key, value in expect.items():
        if totals[key] != value:
            sys.exit(f"{preset}: traced {key}={totals[key]} but the panel measured {value}")
    estimate = max(s["requests"] for s in after) * 100 / requests
    if abs(totals["busiest_traffic"] - estimate) > 1.5:
        sys.exit(f"{preset}: busiest node traffic {totals['busiest_traffic']}% differs from the panel's estimate {estimate:.1f}%")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--panel", help="URL of a running panel; otherwise the lab is started and stopped here")
    parser.add_argument("--no-sync", action="store_true", help="do not copy the recording to public/lab-flow")
    parser.add_argument("--patience", type=int, default=600,
                        help="seconds to wait for the one-minute load to fall to --max-load (default 600)")
    parser.add_argument("--max-load", type=float, default=8,
                        help="record only when the one-minute load is at most this; 0 does not wait (default 8)")
    args = parser.parse_args()

    cpus = os.cpu_count() or 1
    print(f"Load at start (1/5/15 min): {[round(v, 2) for v in os.getloadavg()]}, CPUs: {cpus}", flush=True)
    wait_for_load(args.patience, args.max_load)
    proc = log = None
    if args.panel:
        base = args.panel.rstrip("/")
    else:
        port = free_port()
        if port_busy(port):
            sys.exit(f"Port {port} is already in use. Choose another PANEL_PORT, or pass --panel URL to record from it.")
        print(f"Starting the lab on port {port}", flush=True)
        proc, base, log = start_lab(port)
    try:
        measured = {}
        for preset, settings in PRESETS.items():
            query = urlencode({**DEFAULTS, **settings})
            measured[preset] = call(base, "/api/measure?" + query)
            print(f"  {preset}: ran", flush=True)
        document = call(base, "/api/flow")
    finally:
        if proc:
            stop_lab(proc, log)

    runs = {run["id"]: run for run in document["runs"]}
    if list(runs) != list(PRESETS) or any(run["source"] != "panel" for run in runs.values()):
        sys.exit(f"Expected the runs {list(PRESETS)} made in the panel, got "
                 f"{[(r['id'], r['source']) for r in document['runs']]}")
    for preset, run in runs.items():
        verify(preset, measured[preset], run)
        run["source"] = "recording"
    document["source"] = "record_flow.py"
    document["recorded"] = datetime.date.today().isoformat()

    out = HERE / "flow" / "flow.json"
    out.parent.mkdir(exist_ok=True)
    text = json.dumps(document, ensure_ascii=False, separators=(",", ":")) + "\n"
    previous = out.read_text() if out.exists() else ""
    out.write_text(text)
    print(f"\nWrote {out.relative_to(ROOT)} ({out.stat().st_size / 1024:.0f} KB)")
    if previous:
        same = {**json.loads(previous), "recorded": ""} == {**json.loads(text), "recorded": ""}
        print("Same as the previous recording apart from its date." if same else "Differs from the previous recording.")
    for run in document["runs"]:
        t = run["totals"]
        print(f"  {run['id']:7} {run['role']:6} moved {t['moved']:>5}% ({t['moved_keys']:>4} keys, {t['old_to_old']:>4} between old nodes)"
              f"  largest share {t['max_keys']:>4}% on N{t['big']}  lowest hit rate {t['hit_low']:>4}%  recovers in {t['cold_ms']:>4} ms"
              f"  origin peak {t['origin_peak']:>3}%  busiest node peak {t['busiest_peak']:>3}%  late {t['late']:>5}"
              f"  [{len(run['samples'])} samples, {len(run['requests'])} requests, {len(run['causes'])} causes]")
    load = os.getloadavg()
    print(f"Load at the end (1/5/15 min): {[round(v, 2) for v in load]}")
    if load[0] > cpus:
        print(f"WARNING: the load exceeded the CPU count ({cpus}). The model clock does not depend on it, "
              "so the recording is unaffected, but the machine was busy.")

    if not args.no_sync:
        subprocess.run(["node", "scripts/sync-flows.mjs"], cwd=ROOT, check=True)
        check = subprocess.run(["node", "scripts/check-flows.mjs", str(out)], cwd=ROOT)
        sys.exit(check.returncode)


if __name__ == "__main__":
    main()
