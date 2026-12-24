"""A broken line between the shop and the provider: it loses chosen first messages in one of two directions."""
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import time


class Link(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, provider, requests=(), replies=()):
        super().__init__(("127.0.0.1", 0), Handler)
        self.provider = provider
        self.requests, self.replies = frozenset(requests), frozenset(replies)
        self.seen = set()
        self.events = []


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def lose(self, order, kind):
        self.server.events.append((time.monotonic_ns(), order, kind, None))
        # Closing now would tell the shop that something broke; silence ends when the shop hangs up.
        self.rfile.read(1)

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        order = json.loads(body)["order"]
        first = order not in self.server.seen
        self.server.seen.add(order)
        if first and order in self.server.requests:
            return self.lose(order, "lost-request")
        headers = {k: v for k, v in self.headers.items() if k in ("Content-Type", "Idempotency-Key")}
        client = HTTPConnection("127.0.0.1", self.server.provider, timeout=3)
        try:
            client.request("POST", self.path, body, headers)
            response = client.getresponse()
            data = response.read()
        finally:
            client.close()
        if first and order in self.server.replies:
            return self.lose(order, "lost-reply")
        self.send_response(response.status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
