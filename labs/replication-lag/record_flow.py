#!/usr/bin/env python3
"""Record the replication-lag flow: any replica, primary after save, and carrying the write's LSN.

One command: python3 labs/replication-lag/record_flow.py [--panel URL]
Without --panel it starts the lab on PANEL_PORT (default 8193), runs each preset through the
panel API, keeps the panel's measured run, and writes flow/flow.json plus its public copy.
"""

import argparse
from contextlib import contextmanager
from datetime import date
import json
import os
from pathlib import Path
import re
import signal
import socket
import subprocess
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

from lab.flow import AFTER_USER, document

LAB = Path(__file__).resolve().parent
ROOT = LAB.parents[1]
RECORDING = LAB / "flow" / "flow.json"
PRESETS = ("any", "window", "write-lsn")
MAX_REQUESTS = 24
ATTEMPTS = 3
MAX_LOAD = 8            # one-minute load average above which timing-sensitive runs are not recorded
OPS = {">=": lambda a, b: a >= b, "<=": lambda a, b: a <= b, ">": lambda a, b: a > b,
       "<": lambda a, b: a < b, "==": lambda a, b: a == b}


def request(url, path, data=None):
    body = json.dumps(data).encode() if data is not None else None
    with urlopen(Request(url + path, body, {"Content-Type": "application/json"}), timeout=15) as reply:
        return json.load(reply)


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


def confirm_owner(process, port):
    """Whatever answers on the port must be the lab that was just launched, not another panel."""
    owners = listener_pids(port)
    if owners is None:
        raise SystemExit(f"Cannot confirm that the lab started here answers on port {port}: neither lsof nor ss "
                         "is available. Nothing was recorded; install one of them or pass --panel URL.")
    if not owners & family(process.pid):
        raise SystemExit(f"Port {port} is answered by process {', '.join(map(str, sorted(owners))) or 'unknown'}, "
                         "not by the lab that was launched. Nothing was recorded.")


@contextmanager
def panel_url(existing):
    if existing:
        yield existing.rstrip("/")
        return

    port = int(os.environ.get("PANEL_PORT", "8193"))
    if not 1 <= port <= 65535:
        raise ValueError("PANEL_PORT must be between 1 and 65535")
    url = f"http://127.0.0.1:{port}"
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.5):
            raise RuntimeError(f"{url} is already listening; pass --panel to use an existing panel")
    except (ConnectionRefusedError, TimeoutError):
        pass
    env = os.environ | {"PANEL_PORT": str(port), "PANEL_HOST": "127.0.0.1",
                        "PANEL_URL": url, "NO_OPEN": "1", "PYTHONDONTWRITEBYTECODE": "1"}
    with subprocess.Popen(["bash", "run.sh"], cwd=LAB, env=env, start_new_session=True) as process:
        try:
            deadline = time.monotonic() + 180
            while time.monotonic() < deadline:
                if process.poll() is not None:
                    raise RuntimeError(f"Panel launcher exited with code {process.returncode}")
                try:
                    request(url, "/api/flow")
                except (URLError, ConnectionError):
                    time.sleep(0.2)
                else:
                    confirm_owner(process, port)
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
    print(f"{label}: load {load[0]:.2f} {load[1]:.2f} {load[2]:.2f}", flush=True)
    cpus = os.cpu_count()
    if cpus and load[0] > cpus:
        print(f"Warning: one-minute load {load[0]:.2f} exceeds {cpus} CPUs; timings are less reliable.", flush=True)
    return load[0]


def wait_for_load(label, patience):
    """Wait for a quiet machine. Fail, before anything runs, when it does not calm down in time.

    It exits with SystemExit, not RuntimeError, so the attempt loop does not retry it.
    """
    deadline = time.monotonic() + patience
    while load_report(label) > MAX_LOAD:
        if time.monotonic() >= deadline:
            raise SystemExit(f"The one-minute load stayed above {MAX_LOAD} for {patience} s. "
                             "Nothing was recorded; try again on a quieter machine or raise --patience.")
        print(f"Waiting for the one-minute load to fall to {MAX_LOAD} or below.", flush=True)
        time.sleep(15)


def record(url, preset, patience):
    wait_for_load(f"{preset} before", patience)
    epoch = request(url, "/api/state")["epoch"]
    run_epoch = request(url, "/api/control", {"action": "run", "preset": preset, "epoch": epoch})["epoch"]
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        state = request(url, "/api/state")
        if state.get("epoch") != run_epoch or state.get("state") == "failed":
            raise RuntimeError(f"{preset}: run changed or failed ({state.get('error')})")
        if state["state"] == "complete":
            break
        time.sleep(.2)
    else:
        raise TimeoutError(f"{preset} did not finish")

    data = request(url, f"/api/flow?run={preset}")
    if request(url, "/api/state").get("epoch") != run_epoch:
        raise RuntimeError(f"{preset}: another experiment replaced this run")
    run = next((r for r in data["runs"] if r["id"] == preset and r["source"] == "panel"), None)
    if run is None or run.get("live"):
        raise RuntimeError(f"{preset}: the panel did not return its finished run")
    totals, summary = run["totals"], state["summary"]["all"]
    for key, name in (("ryw", "stale"), ("monotonic", "backward"), ("primary", "primary_reads"),
                      ("overloaded", "overloaded"), ("fallback", "fallback"), ("reads", "reads")):
        if totals[name] != summary[key]:
            raise RuntimeError(f"{preset}: flow {name} {totals[name]} differs from the panel's {summary[key]}")
    run["source"] = "recording"
    print(f"{preset}: reads {totals['reads']}, stale {totals['stale']} (after trigger {totals['stale_after']}), "
          f"backward {totals['backward']}, sent to primary {totals['primary_reads']}, refused {totals['overloaded']}, "
          f"slow {totals['slow']}, peak lag B {totals['peak_lag_b']} ms, read p99 {totals['read99']} ms, "
          f"{len(run['samples'])} samples, {len(run['requests'])} traced", flush=True)
    load_report(f"{preset} after")
    return run


def classify(before, after):
    """Name the instructive pair of twins that one traced request makes between two runs."""
    user = int(before["id"][1:].split("-")[0])
    late = user >= AFTER_USER
    if before["outcome"] == "stale" and before["summary"][0].endswith("after the new one") \
            and after["outcome"] in ("late", "ok"):
        return "backward"
    if before["outcome"] == "stale" and late and after["outcome"] == "error":
        return "refused"
    if before["outcome"] == "stale" and late and after["outcome"] == "late":
        return "moved"
    if before["outcome"] == "stale" and not late and after["outcome"] in ("late", "ok"):
        return "baseline"
    if before["outcome"] == "stale" and late and after["outcome"] == "ok":
        return "short-wait"
    if before["outcome"] == "ok" and after["outcome"] == "ok":
        return "normal"
    return None


QUOTA = {"refused": 3, "moved": 4, "backward": 3, "baseline": 3, "short-wait": 2, "normal": 4}


def prune(runs, story_id):
    """Keep the same few instructive requests in every run, so every request has its twin."""
    by_id = {run["id"]: {r["id"]: r for r in run["requests"]} for run in runs}
    before, after = by_id["any"], by_id["write-lsn"]
    chosen = {}
    taken = dict.fromkeys(QUOTA, 0)
    for request_id in sorted(before, key=lambda i: (int(i[1:].split("-")[0]), i)):
        if request_id not in after:
            continue
        kind = classify(before[request_id], after[request_id])
        if kind and taken[kind] < QUOTA[kind]:
            taken[kind] += 1
            chosen[request_id] = kind
    if story_id in before and story_id in after:
        chosen.setdefault(story_id, "story")
    missing = [kind for kind, count in taken.items() if kind in ("refused", "moved", "backward", "baseline", "normal")
               and not count]
    if missing:
        raise RuntimeError(f"no traced request of kind {', '.join(missing)}")
    keep = list(chosen)[:MAX_REQUESTS]
    for run in runs:
        run["requests"] = [r for r in run["requests"] if r["id"] in keep]
        if len(run["requests"]) < len(keep):
            raise RuntimeError(f"{run['id']}: a chosen request is missing from the run")
    return taken


def verify(data):
    runs = {r["id"]: r for r in data["runs"]}
    for question in data["questions"]:
        check = question["check"]
        actual = runs[check["run"]]["totals"][check["metric"]]
        if not OPS[check["op"]](actual, check["value"]):
            raise RuntimeError(f"{question['id']}: {check['metric']} is {actual}, expected {check['op']} {check['value']}")
    for pair in data["compare"]:
        for run, tone in ((runs[pair["before"]], "bad"), (runs[pair["after"]], "good")):
            if not any(cause["tone"] == tone for cause in run["causes"]):
                raise RuntimeError(f"{run['id']}: no measured {tone} cause")
    if runs["write-lsn"]["totals"]["overloaded"] < 1:
        raise RuntimeError("write-lsn: no read was refused, so the cost of the fix is missing")
    if runs["any"]["totals"]["stale_after"] < 1 or runs["write-lsn"]["totals"]["stale"] != 0:
        raise RuntimeError("the stale reads of the before run or their absence in the after run are not measured")
    for run in runs.values():
        if not 6 <= len(run["requests"]) <= 40:
            raise RuntimeError(f"{run['id']}: {len(run['requests'])} requests")
    for cue in data["story"]:
        if not any(r["id"] == cue.get("select") for r in runs[cue["run"]]["requests"]):
            raise RuntimeError(f"story {cue['step']}: the selected request is missing")


def build(url, patience):
    runs = [record(url, preset, patience) for preset in PRESETS]
    data = document(runs, source="record_flow.py", recorded=date.today().isoformat())
    story_id = next((cue.get("select") for cue in data["story"]), None)
    taken = prune(runs, story_id)
    print("traced requests kept:", ", ".join(f"{kind} {count}" for kind, count in taken.items()), flush=True)
    data = document(runs, source="record_flow.py", recorded=date.today().isoformat())
    verify(data)
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--panel", help="Use an already running replication-lag panel")
    parser.add_argument("--patience", type=int, default=600,
                        help="Seconds to wait for the one-minute load to fall to 8 (default 600)")
    args = parser.parse_args()
    data = None
    wait_for_load("start", args.patience)
    with panel_url(args.panel) as url:
        for attempt in range(1, ATTEMPTS + 1):
            try:
                data = build(url, args.patience)
                break
            except RuntimeError as error:
                print(f"Attempt {attempt} of {ATTEMPTS}: {error}", flush=True)
                if attempt == ATTEMPTS:
                    raise

    encoded = json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n"
    if len(encoded.encode("utf-8")) > 600 * 1024:
        raise RuntimeError("Recording exceeds the 600 KB flow budget")
    RECORDING.parent.mkdir(exist_ok=True)
    RECORDING.write_text(encoded, encoding="utf-8")
    subprocess.run(["node", "scripts/sync-flows.mjs"], cwd=ROOT, check=True)
    print(f"Wrote {RECORDING.relative_to(ROOT)}: {len(encoded.encode('utf-8')) // 1024} KB, "
          f"{len(data['runs'])} runs, {len(data['questions'])} questions", flush=True)
    load_report("done")


if __name__ == "__main__":
    main()
