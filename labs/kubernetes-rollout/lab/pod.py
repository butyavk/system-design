"""One pod: a small HTTP server on a Unix socket.

GET /work?ms=N answers after N ms once the pod has warmed up and with 503 before.
GET /ready is the readiness endpoint, GET /healthz the liveness endpoint and
GET /stats reports the memory the pod would use, which the controller compares
with the limit. SIGTERM either kills the process at once (the default action)
or, with --drain, closes the listener and exits after the requests in flight.
"""
import argparse
import asyncio
import json
import os
import signal
import sys
import time
from urllib.parse import parse_qs, urlsplit


class Pod:
    def __init__(self, args):
        self.args = args
        self.started = time.monotonic()
        self.inflight = 0
        self.peak = 0
        self.served = 0
        self.terminating = False
        self.idle = asyncio.Event()
        self.idle.set()

    def warm(self):
        return (time.monotonic() - self.started) * 1000 >= self.args.warmup

    def memory(self):
        base, per = self.args.base, self.args.per
        loaded = min(1, (time.monotonic() - self.started) * 1000 / max(self.args.warmup, 1))
        return round(base * (.5 + .5 * loaded) + per * self.inflight)

    async def work(self, ms):
        if not self.warm():
            return 503, {"error": "warming up"}
        self.inflight += 1
        self.idle.clear()
        self.peak = max(self.peak, self.memory())
        try:
            await asyncio.sleep(ms / 1000)
            self.served += 1
            return 200, {"pod": self.args.name, "version": self.args.version}
        finally:
            self.inflight -= 1
            if not self.inflight:
                self.idle.set()

    def stats(self):
        current = self.memory()
        peak, self.peak = max(self.peak, current), current
        return {"inflight": self.inflight, "mem": peak, "warm": self.warm(), "served": self.served}

    async def handle(self, reader, writer):
        try:
            line = await reader.readline()
            while (await reader.readline()).strip():
                pass
            parts = line.decode().split()
            path = parts[1] if len(parts) > 1 else "/"
            if path.startswith("/work"):
                query = parse_qs(urlsplit(path).query)
                status, body = await self.work(int(query.get("ms", [self.args.service])[0]))
            elif path == "/ready":
                ready = self.warm() and not self.terminating
                status, body = (200 if ready else 503), {"ready": ready}
            elif path == "/healthz":
                status, body = 200, {"alive": True}
            elif path == "/stats":
                status, body = 200, self.stats()
            else:
                status, body = 404, {"error": "not found"}
            payload = json.dumps(body).encode()
            reason = {200: "OK", 404: "Not Found", 503: "Service Unavailable"}[status]
            writer.write(f"HTTP/1.0 {status} {reason}\r\nContent-Type: application/json\r\n"
                         f"Content-Length: {len(payload)}\r\nConnection: close\r\n\r\n".encode() + payload)
            await writer.drain()
        except (ConnectionError, UnicodeDecodeError, ValueError):
            pass
        finally:
            writer.close()

    async def run(self):
        parent = self.args.controller
        # The controller may have died between starting this process and now: then nobody
        # would ever stop it, so do not even open the socket.
        if os.getppid() != parent:
            sys.exit(1)
        server = await asyncio.start_unix_server(self.handle, self.args.socket)
        stop = asyncio.Event()
        if self.args.drain:
            asyncio.get_running_loop().add_signal_handler(signal.SIGTERM, stop.set)
        while not stop.is_set():
            # Exit with the controller even if it was killed without cleanup.
            if os.getppid() != parent:
                return
            try:
                await asyncio.wait_for(stop.wait(), .5)
            except TimeoutError:
                pass
        # Graceful shutdown: refuse new connections, finish what is in flight, exit 0.
        self.terminating = True
        server.close()
        await self.idle.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--name", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--socket", required=True)
    parser.add_argument("--warmup", type=int, required=True)
    parser.add_argument("--service", type=int, required=True)
    parser.add_argument("--base", type=int, required=True)
    parser.add_argument("--per", type=int, required=True)
    parser.add_argument("--drain", action="store_true")
    parser.add_argument("--controller", type=int, required=True, help="PID of the controller that started the pod")
    asyncio.run(Pod(parser.parse_args()).run())


if __name__ == "__main__":
    main()
