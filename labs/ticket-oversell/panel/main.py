"""Local experiment controls and live snapshots."""
import json
import errno
import mimetypes
import os
import traceback
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock, Thread
from urllib.parse import urlsplit

from lab.flow import LABELS, build, document
from lab.sale import Sale

ROOT = Path(__file__).resolve().parents[1]
GUIDE = ROOT.parent / "guide"
lock = Lock()
runs = {}
current = None
error = False


def experiment(sale):
    global current, error
    try:
        sale.run()
        result = build(sale, False)
        with lock:
            runs[sale.name] = result
    except Exception:
        traceback.print_exc()
        error = True
    finally:
        with lock:
            current = None


class Handler(BaseHTTPRequestHandler):
    def respond(self, data, mime="application/json", status=200):
        if not isinstance(data, bytes):
            data = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path in ("/api/stats", "/api/flow"):
            with lock:
                snapshot = runs.copy()
                if current and current.samples:
                    snapshot[current.name] = build(current, True)
                state = dict(active=current is not None, error=error)
            if path == "/api/stats":
                return self.respond(dict(run=state, results={k: v["totals"] for k, v in snapshot.items()}))
            return self.respond(document([snapshot[k] for k in LABELS if k in snapshot]))
        files = {"/": ROOT / "panel/index.html", "/trace": ROOT / "panel/trace.html",
                 "/flow/recording.json": ROOT / "flow/flow.json"}
        file = files.get(path)
        if path.startswith("/guide/"):
            file = (GUIDE / path.removeprefix("/guide/")).resolve()
            if not file.is_relative_to(GUIDE):
                return self.send_error(404)
        if not file or not file.is_file():
            return self.send_error(404)
        self.respond(file.read_bytes(), mimetypes.guess_type(file)[0] or "application/octet-stream")

    def do_POST(self):
        global current, error
        if self.path != "/api/run" or self.headers.get_content_type() != "application/json":
            return self.send_error(400)
        try:
            size = int(self.headers["Content-Length"])
            if not 0 < size <= 1024:
                raise ValueError
            body = json.loads(self.rfile.read(size))
            if body["name"] not in LABELS or not isinstance(body.get("ttl", True), bool):
                raise ValueError
        except (ValueError, KeyError, TypeError):
            return self.send_error(400)
        with lock:
            if current:
                return self.respond({"active": True}, status=409)
            error = False
            current = Sale(body["name"], body.get("ttl", True))
            Thread(target=experiment, args=(current,)).start()
        self.respond({"active": True})


if __name__ == "__main__":
    port = int(os.getenv("PANEL_PORT", "8201"))
    host = os.getenv("PANEL_HOST", "127.0.0.1")
    try:
        server = ThreadingHTTPServer((host, port), Handler)
    except OSError as exc:
        if exc.errno != errno.EADDRINUSE:
            raise
        raise SystemExit(f"Port {port} is already in use on {host}, or another lab from this folder is running. "
                         f"Try PANEL_PORT=18201 ./run.sh.") from exc
    with server:
        url = os.getenv("PANEL_URL", f"http://{host}:{port}")
        print(f"Control panel: {url}", flush=True)
        if os.getenv("NO_OPEN") != "1":
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
