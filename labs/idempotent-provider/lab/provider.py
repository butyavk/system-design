"""A standalone HTTP delivery provider. Only the lab observer reads the ledger."""
from concurrent.futures import Future, TimeoutError as FutureTimeout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import threading
import time

from . import config as c


class DispatchFailed(Exception):
    pass


class Ledger:
    def __init__(self, late=c.LATE, slow=c.SLOW_ORDER):
        self.late, self.slow = late, slow  # orders whose first reply or first dispatch takes too long
        self.lock = threading.Lock()
        self.keys = {}
        self.orders = set()
        self.slow_started = False
        self.retry_seen = threading.Event()  # a second attempt for the slow order arrived
        self.first_done = threading.Event()  # the first slow dispatch finished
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
                    if order == self.slow:
                        self.retry_seen.set()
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
                    # Nothing was dispatched: forget the key so a later retry can dispatch.
                    with self.lock:
                        self.keys.pop(key, None)
                    pending.set_exception(DispatchFailed())
                else:
                    pending.set_result(result)
        return result, delay

    def _send(self, order):
        if order == self.slow:
            with self.lock:
                first = not self.slow_started
                self.slow_started = True
            if first:
                # The slow dispatch takes SLOW_DISPATCH_MS, but never ends later than SLOW_TAIL_MS after
                # the retry arrives, so the retry's wait stays inside WAIT_MS even on a loaded machine.
                start = time.monotonic()
                if self.retry_seen.wait(c.SLOW_DISPATCH_MS / 1000):
                    left = c.SLOW_DISPATCH_MS / 1000 - (time.monotonic() - start)
                    time.sleep(max(0, min(left, c.SLOW_TAIL_MS / 1000)))
            else:
                # Without a shared key the retry is a second dispatch. It always finishes after the first.
                self.retry_seen.set()
                self.first_done.wait(c.TIMEOUT_MS / 1000)
                time.sleep(c.FOLLOWUP_MS / 1000)
        else:
            time.sleep(c.DISPATCH_MS / 1000)
        try:
            return self._record(order)
        finally:
            if order == self.slow:
                self.first_done.set()

    def _record(self, order):
        with self.lock:
            duplicate = order in self.orders
            self.orders.add(order)
            self.count += 1
            result = dict(dispatch=self.count, order=order)
            self.events.append((time.monotonic_ns(), order, "extra" if duplicate else "dispatch", self.count))
            return result, not duplicate and order in self.late and order != self.slow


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
            self.server.ledger = Ledger(**json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            return self.reply({})
        if self.path != "/dispatch":
            return self.send_error(404)
        try:
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            result, delay = self.server.ledger.dispatch(body, self.headers.get("Idempotency-Key"))
        except (TimeoutError, FutureTimeout):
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
