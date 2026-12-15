"""A standalone HTTP delivery provider. Only the lab observer reads the ledger."""
from concurrent.futures import Future
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import threading
import time

from . import config as c


class DispatchFailed(Exception):
    pass


class Ledger:
    def __init__(self):
        self.lock = threading.Lock()
        self.keys = {}
        self.orders = set()
        self.slow_started = False
        self.events = []
        self.count = 0

    def dispatch(self, body, key):
        order = body["order"]
        with self.lock:
            entry = self.keys.get(key)
            if entry is not None:
                original, pending = entry
                if original != body:
                    raise ValueError("Key reused with a different body")
                if not pending.done():
                    self.events.append((time.monotonic_ns(), order, "wait", None))
            elif key:
                pending = Future()
                self.keys[key] = body, pending

        if entry is not None:
            # Another HTTP handler owns the operation. Never wait under the lock.
            result = pending.result(timeout=c.WAIT_MS / 1000)
            with self.lock:
                self.events.append((time.monotonic_ns(), order, "replay", result["dispatch"]))
            return result, False

        result = None
        try:
            result, delay = self._send(order)
        except Exception as exc:
            raise DispatchFailed() from exc
        finally:
            if key:
                if result is None:
                    pending.set_exception(DispatchFailed())
                else:
                    pending.set_result(result)
        return result, delay

    def _send(self, order):
        duration = c.DISPATCH_MS
        if order == c.SLOW_ORDER:
            # A second independent dispatch finishes after the first, within the retry deadline.
            with self.lock:
                duration = c.FOLLOWUP_MS if self.slow_started else c.SLOW_DISPATCH_MS
                self.slow_started = True
        time.sleep(duration / 1000)
        with self.lock:
            duplicate = order in self.orders
            self.orders.add(order)
            self.count += 1
            result = dict(dispatch=self.count, order=order)
            self.events.append((time.monotonic_ns(), order, "extra" if duplicate else "dispatch", self.count))
            return result, not duplicate and order in c.LATE and order != c.SLOW_ORDER


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, value, status=200):
        data = json.dumps(value).encode()
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass  # A late reply cannot undo a dispatch.

    def do_GET(self):
        if self.path != "/ledger":
            return self.send_error(404)
        ledger = self.server.ledger
        with ledger.lock:
            self.reply(ledger.events.copy())

    def do_POST(self):
        if self.path == "/reset":
            self.server.ledger = Ledger()
            return self.reply({})
        if self.path != "/dispatch":
            return self.send_error(404)
        try:
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            result, delay = self.server.ledger.dispatch(body, self.headers.get("Idempotency-Key"))
        except TimeoutError:
            return self.reply({"error": "in_progress"}, 409)
        except DispatchFailed:
            return self.reply({"error": "dispatch_failed"}, 500)
        except (ValueError, TypeError, KeyError):
            return self.reply({"error": "invalid_dispatch"}, 422)
        if delay:
            time.sleep(c.DELAY_MS / 1000)
        self.reply(result)


if __name__ == "__main__":
    try:
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    except OSError as exc:
        raise SystemExit(f"Cannot bind the provider to a free port on 127.0.0.1 ({exc.strerror}). "
                         "Free a local port and retry. / Освободите локальный порт и повторите запуск.")
    with server:
        server.ledger = Ledger()
        print(server.server_port, flush=True)
        server.serve_forever()
