"""Local panel and independent telemetry observer."""
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import errno
import json
import mimetypes
import os
from pathlib import Path
import signal
import subprocess
import sys
import threading
import time
from urllib.parse import urlsplit
import webbrowser

from lab.flow import PRESET_IDS, build_run, document
from lab.service import http, traffic

ROOT = Path(__file__).resolve().parents[1]
GUIDE = ROOT.parent / "guide"
FILES = {"/": ROOT / "panel/index.html", "/trace": ROOT / "panel/trace.html",
         "/flow/recording.json": ROOT / "flow/flow.json"}
for file in ("language.js", "scenarios/idempotent-provider.json", "flow/player.js", "flow/panel.js", "flow/inline.js", "flow/player.css"):
    FILES["/guide/" + file] = GUIDE / file

lock = threading.Lock()
state = dict(epoch=0, running=False, error=False, preset=None)
runs = {}
recording = FILES["/flow/recording.json"]
recorded_questions = json.loads(recording.read_bytes())["questions"] if recording.exists() else []


def experiment(port, name):
    try:
        http(port, "/reset", {})
        log = []
        start = time.monotonic_ns()
        with ThreadPoolExecutor(max_workers=1) as pool:
            worker = pool.submit(traffic, port, name, log)
            while True:
                done = worker.done()
                if done:
                    worker.result()
                events = log.copy()
                ledger = http(port, "/ledger")
                events.extend((stamp, order, kind, "provider", None, {} if dispatch is None else dict(dispatch=dispatch))
                              for stamp, order, kind, dispatch in ledger)
                run = build_run(name, start, time.monotonic_ns(), events, live=not done)
                with lock:
                    runs[name] = run
                    if done:
                        state["running"] = False
                        return
                time.sleep(.075)
    except Exception:
        with lock:
            runs.pop(name, None)
            state.update(running=False, error=True)
        raise


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, value, status=200, mime="application/json"):
        data = value if isinstance(value, bytes) else json.dumps(value, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path in FILES and FILES[path].exists():
            file = FILES[path]
            return self.send(file.read_bytes(), mime=mimetypes.guess_type(file)[0])
        with lock:
            snapshot = runs.copy()
            info = state.copy()
        if path == "/api/state":
            return self.send(dict(info, totals={k: v["totals"] for k, v in snapshot.items()}))
        if path == "/api/flow":
            data = document([snapshot[k] for k in PRESET_IDS if k in snapshot])
            # Preserve predictions on untouched recordings in the merged Trace view.
            data["questions"].extend(q for q in recorded_questions if q["run"] not in snapshot)
            return self.send(data)
        self.send_error(404)

    def do_POST(self):
        if self.path != "/api/control":
            return self.send_error(404)
        try:
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if body["action"] != "run" or body["preset"] not in PRESET_IDS:
                raise ValueError
        except (TypeError, ValueError, KeyError):
            return self.send({"error": "invalid_preset"}, 400)
        name = body["preset"]
        with lock:
            if state["running"]:
                return self.send({"error": "busy"}, 409)
            runs.pop(name, None)
            state.update(epoch=state["epoch"] + 1, running=True, preset=name, error=False)
            epoch = state["epoch"]
        threading.Thread(target=experiment, args=(self.server.provider, name), daemon=True).start()
        self.send(dict(epoch=epoch))


def main():
    host = os.environ.get("PANEL_HOST", "127.0.0.1")
    port = int(os.environ.get("PANEL_PORT", "8202"))
    try:
        panel = ThreadingHTTPServer((host, port), Handler)
    except OSError as exc:
        if exc.errno != errno.EADDRINUSE:
            raise
        sys.exit(f"Port {port} is already in use on {host}. Try PANEL_PORT=18202 ./run.sh. "
                 f"/ Порт {port} на {host} занят. Попробуйте PANEL_PORT=18202 ./run.sh.")
    with panel:
        with subprocess.Popen([sys.executable, "-m", "lab.provider"], stdout=subprocess.PIPE, text=True) as provider:
            try:
                signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
                address = provider.stdout.readline().strip()
                if not address.isdecimal():
                    sys.exit("Provider failed to start. / Провайдер не запустился.")
                panel.provider = int(address)
                url = f"http://127.0.0.1:{panel.server_port}"
                print(f"Control panel: {url}", flush=True)
                if os.environ.get("NO_OPEN") != "1":
                    webbrowser.open(url)
                panel.serve_forever()
            except KeyboardInterrupt:
                pass
            finally:
                provider.terminate()
                provider.wait()


if __name__ == "__main__":
    main()
