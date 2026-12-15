#!/usr/bin/env python3
"""Start the ticket lab, record all presets and stop the processes we started."""
import json
import os
import socket
import subprocess
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PORT = int(os.environ.get("PANEL_PORT", "18401"))
URL = f"http://127.0.0.1:{PORT}"


def api(path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(URL + "/api/" + path, data, {"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=4) as response:
        return json.load(response)


def load():
    loads = os.getloadavg()
    print(f"os.getloadavg() = {loads}", flush=True)
    cpus = os.cpu_count()
    if cpus and loads[0] > cpus:
        print(f"Warning: the one-minute load exceeds the {cpus} logical CPUs.", flush=True)
    return loads


def wait_for_load():
    while load()[0] > 8:
        print("Waiting for the one-minute load to fall to 8 or below.", flush=True)
        time.sleep(30)


def summary(recording):
    """Refresh only this lab's entry, preserving formatting of other recordings."""
    keys = ["sold", "counter", "refused"]
    entry = {"flowOnly": True, "labels": [["Tickets", "Билеты"], ["DB counter", "Счётчик БД"],
                                         ["Refused", "Отказы"]],
             "runs": {r["id"]: [[str(r["totals"][k]) for k in keys]] for r in recording["runs"]}}
    path = ROOT.parents[1] / "src/data/lab-recordings.json"
    raw = path.read_text(encoding="utf-8")
    prefix = '  "ticket-oversell": '
    start = raw.index(prefix) if prefix in raw else 2
    end = start
    if prefix in raw:
        _, end = json.JSONDecoder().raw_decode(raw, start + len(prefix))
        end += 2  # comma and newline
    block = prefix + json.dumps(entry, ensure_ascii=False, indent=2).replace("\n", "\n  ") + ",\n"
    updated = raw[:start] + block + raw[end:]
    assert json.loads(updated)["ticket-oversell"] == entry
    path.write_text(updated, encoding="utf-8")


def record():
    with socket.socket() as probe:
        if probe.connect_ex(("127.0.0.1", PORT)) == 0:
            raise SystemExit(f"PANEL_PORT={PORT} is in use. Choose a free port.")
    wait_for_load()
    env = dict(os.environ, PANEL_PORT=str(PORT), NO_OPEN="1", PANEL_HOST="127.0.0.1",
               PANEL_URL=URL, PYTHONDONTWRITEBYTECODE="1")
    panel = subprocess.Popen(["./run.sh"], cwd=ROOT, env=env, start_new_session=True)
    try:
        deadline = time.monotonic() + 120
        while True:
            if panel.poll() is not None or time.monotonic() >= deadline:
                raise RuntimeError("The panel did not start.")
            try:
                api("stats")
                break
            except OSError:
                time.sleep(.2)
        for preset in ("read", "atomic", "hold"):
            wait_for_load()
            api("run", {"name": preset})
            deadline = time.monotonic() + 30
            while True:
                current = api("stats")["run"]
                if current["error"] or time.monotonic() >= deadline:
                    raise RuntimeError(f"Could not record {preset}: {current}")
                if not current["active"]:
                    break
                time.sleep(.25)
        recording = api("flow")
        if {run["id"] for run in recording["runs"]} != {"read", "atomic", "hold"}:
            raise RuntimeError("Expected a completed run of each preset.")
    finally:
        if panel.poll() is None:
            panel.terminate()
            try:
                panel.wait(timeout=10)
            except subprocess.TimeoutExpired:
                panel.kill()
                panel.wait()
    recording["source"] = "record_flow.py"
    for run in recording["runs"]:
        if not run["requests"] or not run["samples"]:
            raise RuntimeError(f"Incomplete measurement for {run['id']}")
        run["source"] = "recording"
        run.pop("live", None)
        run.pop("now", None)
        print(run["id"], json.dumps(run["totals"], sort_keys=True), flush=True)
    path = ROOT / "flow" / "flow.json"
    path.parent.mkdir(exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(recording, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    temporary.replace(path)
    summary(recording)
    subprocess.run(["node", "scripts/sync-flows.mjs"], cwd=ROOT.parents[1], check=True)
    print(f"Wrote {path} ({path.stat().st_size:,} bytes).", flush=True)
    load()


if __name__ == "__main__":
    record()
