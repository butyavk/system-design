#!/usr/bin/env python3
"""Record the retry storm walkthrough from a local panel."""

import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

from lab import flow
from lab.presets import EXPERIMENTS

LAB = Path(__file__).resolve().parent
ROOT = LAB.parents[1]
PRESETS = ("e1", "e4")
SEED = 63016
LEAD = 10
STALL = 5
OBSERVE = 50


def api(base, path, data=None):
    body = json.dumps(data).encode() if data is not None else None
    with urlopen(Request(base + path, data=body, headers={"Content-Type": "application/json"}), timeout=5) as reply:
        return json.load(reply)


def switch(base, name, value, **metadata):
    api(base, "/api/config", {"name": name, "value": value, **metadata})


@contextmanager
def headless(port):
    env = dict(os.environ, PANEL_PORT=port, PANEL_HOST="127.0.0.1", NO_OPEN="1", PYTHONDONTWRITEBYTECODE="1")
    base = f"http://127.0.0.1:{port}"
    env["PANEL_URL"] = base
    with tempfile.TemporaryFile() as log:
        process = subprocess.Popen(["bash", "run.sh"], cwd=LAB, env=env, stdout=log,
                                   stderr=subprocess.STDOUT, start_new_session=True)
        try:
            # Wait for this process's readiness message so an already-running panel
            # on the same port can never be mistaken for the one we started.
            deadline = time.monotonic() + 120
            while time.monotonic() < deadline and process.poll() is None:
                if f"Control panel: {base}\n".encode() in os.pread(log.fileno(), 65536, 0):
                    yield base
                    return
                time.sleep(0.2)
            raise RuntimeError("Headless panel did not start")
        except Exception:
            log.seek(0)
            print(log.read().decode(errors="replace")[-4000:], flush=True)
            raise
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait()


def wait_for_idle(base):
    deadline = time.monotonic() + 25
    while time.monotonic() < deadline:
        rows = api(base, "/api/state")["seconds"][-2:]
        if len(rows) == 2 and all("back.queue" in row and
                                  not any(row.get(key, 0) for key in
                                          ("back.queue", "client.users", "front.attempts", "back.arrived", "back.done"))
                                  for row in rows):
            return
        time.sleep(0.35)
    raise RuntimeError("Traffic from the previous run did not drain")


def panel_run(base, preset):
    runs = api(base, "/api/flow?run=" + preset)["runs"]
    if len(runs) != 1 or runs[0]["source"] != "panel":
        raise RuntimeError(f"{preset}: the panel did not capture this run")
    return runs[0]


def load():
    averages = tuple(round(value, 2) for value in os.getloadavg())
    cpus = os.cpu_count() or 1
    print(f"load averages {averages}, CPU count {cpus}", flush=True)
    if averages[0] > cpus:
        print(f"WARNING: one-minute load {averages[0]} exceeds {cpus} CPUs", flush=True)
    return averages


def wait_for_load(max_load=8):
    while os.getloadavg()[0] > max_load:
        print(f"Waiting to record below load {max_load}: {os.getloadavg()[0]:.2f}", flush=True)
        time.sleep(15)
    load()


def record(base, preset, settings):
    api(base, "/api/reset", {})
    wait_for_idle(base)
    for name, value in settings.items():
        switch(base, name, value)
    print(f"{preset} start", flush=True)
    load()
    switch(base, "traffic_on", 1, preset=preset, seed=SEED)
    started = time.monotonic()
    time.sleep(0.5)
    active = panel_run(base, preset)
    if not active.get("live") or active.get("now", 0) <= 0:
        raise RuntimeError(f"{preset}: no moving live timeline")
    time.sleep(max(0, started + LEAD - time.monotonic()))
    api(base, "/api/trigger", {"name": "backend_stall", "seconds": STALL})
    time.sleep(STALL + OBSERVE)
    switch(base, "traffic_on", 0)
    run = panel_run(base, preset)
    if run.get("live") or "trigger" not in run:
        raise RuntimeError(f"{preset}: missing trigger or unfinished run")
    run["source"] = "recording"
    print(f"{preset} totals {json.dumps(run['totals'], sort_keys=True)}", flush=True)
    load()
    return run


def select_pairs(before, after):
    before_paths = {path["pair"]: path for path in before["requests"]}
    after_paths = {path["pair"]: path for path in after["requests"]}
    common = sorted(before_paths.keys() & after_paths.keys(), key=lambda key: before_paths[key]["events"][0]["t"])
    selected = []

    def pick(run, paths, label, predicate, order):
        candidates = [paths[key] for key in common if predicate(paths[key]) and key not in {pair for pair, _ in selected}]
        if not candidates:
            raise RuntimeError(f"{run['id']}: could not pair {label[0].lower()}")
        selected.append((min(candidates, key=order)["pair"], label))

    def began(path):
        return path["events"][0]["t"]

    trigger = before["trigger"]["t"]
    release = next(cause["from"] for cause in before["causes"] if cause["id"] == "released")
    after_release = next(cause["from"] for cause in after["causes"] if cause["id"] == "released")
    pick(before, before_paths, ["Retries during the stall", "Повторы во время замедления"],
         lambda p: trigger <= began(p) < release and p["outcome"] != "ok", lambda p: p["rank"])
    pick(before, before_paths, ["Reply just before the stall", "Ответ перед замедлением"],
         lambda p: began(p) < trigger and p["outcome"] == "ok", lambda p: -began(p))
    pick(before, before_paths, ["Normal request", "Обычный запрос"],
         lambda p: began(p) < trigger and p["outcome"] == "ok", began)
    pick(before, before_paths, ["Request as the backend stalls", "Запрос в начале замедления"],
         lambda p: trigger - 500 <= began(p) < release,
         lambda p: (p["outcome"] != "timeout", abs(began(p) - trigger)))
    pick(before, before_paths, ["Request after the stall", "Запрос после замедления"],
         lambda p: began(p) >= release, began)
    pick(after, after_paths, ["Request late in the run", "Запрос ближе к концу прогона"],
         lambda p: began(p) >= after_release and p["outcome"] == "ok", lambda p: -began(p))

    for run, paths in ((before, before_paths), (after, after_paths)):
        run["requests"] = [{**paths[key], "label": label, "rank": rank}
                           for rank, (key, label) in enumerate(selected)]
    for run in (before, after):
        run["config"].update(arrival_seed=SEED, lead_s=LEAD, stall_s=STALL)


def save(base):
    if api(base, "/api/config")["traffic_on"]:
        raise RuntimeError("The panel already has traffic running; stop that run before recording")
    runs = []
    try:
        for preset in PRESETS:
            wait_for_load()
            runs.append(record(base, preset, EXPERIMENTS[preset]))
    finally:
        api(base, "/api/reset", {})
    select_pairs(*runs)
    result = flow.document(runs, "record_flow.py")
    result.update(flow.teaching(runs))
    if len(result["questions"]) < 4 or not any(cause["id"] == "recovered" for cause in runs[1]["causes"]):
        raise RuntimeError("The run did not demonstrate the expected retry and recovery checks")
    flow.RECORDING.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=flow.RECORDING.parent,
                                     prefix=".flow-", delete=False) as temp:
        temp_path = Path(temp.name)
        try:
            json.dump(result, temp, ensure_ascii=False, separators=(",", ":"))
            temp.write("\n")
            temp.flush()
            temp_path.chmod(0o644)
            temp_path.replace(flow.RECORDING)
        finally:
            temp_path.unlink(missing_ok=True)
    subprocess.run(["node", "scripts/sync-flows.mjs"], cwd=ROOT, check=True)
    print(f"Wrote {flow.RECORDING.stat().st_size} bytes", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--panel", help="reuse an idle local panel")
    args = parser.parse_args()
    try:
        if args.panel:
            save(args.panel.rstrip("/"))
        else:
            with headless(os.environ.get("PANEL_PORT", "18190")) as base:
                save(base)
    except (RuntimeError, URLError) as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    main()
