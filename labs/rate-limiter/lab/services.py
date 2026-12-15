"""In-memory store, gateway and backend processes."""
import asyncio
from collections import deque
import math
import os
from pathlib import Path
import sys
import time

from . import config as c
from .flow import event
from .wire import Disconnected, call, serve

DIRECTORY = Path(os.environ.get("LAB_RUN", ".run"))


class Quotas:
    def __init__(self):
        self.entries = {}

    def decide(self, algorithm, key, arrival, limit, capacity):
        if algorithm == "fixed":
            window = int(arrival)
            count = self.entries.get((key, window), 0)
            if count < limit:
                self.entries[key, window] = count + 1
                return 0
            return window + 1 - arrival

        now = time.monotonic()
        if algorithm == "sliding":
            log = self.entries.setdefault(key, deque())
            while log and log[0] <= now - 1:
                log.popleft()
            if len(log) >= limit:
                return log[0] + 1 - now
            log.append(now)
            return 0

        tokens, last = self.entries.get(key, (capacity, now))
        tokens = min(capacity, tokens + (now - last) * limit)
        if tokens < 1:
            self.entries[key] = tokens, now
            return (1 - tokens) / limit
        self.entries[key] = tokens - 1, now
        return 0

    def size(self, key, algorithm, arrival):
        if algorithm == "fixed":
            return int((key, int(arrival)) in self.entries)
        if algorithm == "token":
            return 2 if key in self.entries else 0
        cutoff = time.monotonic() - 1
        return sum(ts > cutoff for ts in self.entries.get(key, ()))


class Service:
    def __init__(self, name):
        self.name = name
        self.epoch = None

    def reset(self, epoch, settings):
        self.epoch = epoch
        self.settings = settings
        self.quota = Quotas()
        self.edge = Quotas()
        self.ops = 0
        self.fault = None
        self.active = self.waiting = 0
        self.slots = asyncio.Semaphore(c.SLOTS)
        self.received = self.replied = 0
        self.bot_arrivals = []

    async def dispatch(self, request):
        op = request["op"]
        if op == "ping":
            return {"ok": True}
        epoch = request["epoch"]
        if op == "reset":
            self.reset(epoch, request["settings"])
            return {"epoch": epoch}
        if epoch != self.epoch:
            return {"stale": True}
        if op == "fault" and self.name == "store":
            self.fault = request["fault"]
            return {"ok": True}
        if op == "sample":
            if self.name == "backend":
                t = int(request["arrival"] * 1000)
                return dict(active=self.active, queue=self.waiting, received=self.received,
                            replied=self.replied,
                            bot_rolling=sum(t - 1000 < tick <= t for tick in self.bot_arrivals))
            quota = self.quota if self.name == "store" else self.edge
            algorithm = self.settings["algorithm"]
            size = quota.size("bot", algorithm, request["arrival"]) if algorithm != "off" else 0
            return {"ops": self.ops, "state": size, "received": self.received, "replied": self.replied}
        if self.name == "backend":
            return await self.backend(request, epoch)
        if self.name == "store":
            return await self.store(op, request, epoch)
        return await self.gateway(request, epoch)

    async def backend(self, request, epoch):
        self.received += 1
        if "bot_tick" in request:
            self.bot_arrivals.append(request["bot_tick"])
        start = request.get("trace_start")
        trace = [] if start is not None else None
        if self.active + self.waiting >= c.SLOTS + c.QUEUE:
            self.replied += 1
            if trace is not None:
                trace.append(event(start, "queue-full", "backend", data={"queue": self.waiting}))
            return dict(status=503, trace=trace) if trace is not None else {"status": 503}
        slots = self.slots
        if trace is not None and slots.locked():
            trace.append(event(start, "wait", "backend", data={"position": self.waiting + 1}))
        self.waiting += 1
        async with slots:
            if self.epoch != epoch:
                return {"stale": True}
            self.waiting -= 1
            self.active += 1
            if trace is not None:
                trace.append(event(start, "work", "backend", data={"busy": self.active}))
            try:
                await asyncio.sleep(c.SERVICE_TIME)
                if self.epoch != epoch:
                    return {"stale": True}
                self.replied += 1
                return dict(status=200, trace=trace) if trace is not None else {"status": 200}
            finally:
                if self.epoch == epoch:
                    self.active -= 1

    async def store(self, op, request, epoch):
        self.received += 1
        if self.fault == "down":
            raise Disconnected("store unavailable")
        self.ops += 1
        await asyncio.sleep(c.SLOW_DELAY if self.fault == "slow" else c.STORE_DELAY)
        if self.epoch != epoch:
            return {"stale": True}
        self.replied += 1
        key, arrival = request["key"], request["arrival"]
        if op == "get":
            return {"count": self.quota.entries.get((key, int(arrival)), 0)}
        if op == "set":
            self.quota.entries[key, int(arrival)] = request["count"]
            return {"ok": True}
        delay = self.quota.decide(self.settings["algorithm"], key, arrival, c.LIMIT, c.BURST)
        return {"delay": delay}

    async def gateway(self, request, epoch):
        start = time.monotonic()
        algorithm = self.settings["algorithm"]
        key, arrival = request["key"], request["arrival"]
        delay = 0
        degraded = False
        trace_start = request.get("trace_start")
        trace = [] if trace_start is not None else None
        replica = f"gateway-{int(self.name.removeprefix('gateway')) + 1}" if trace is not None else None

        async def store(op, **fields):
            if trace is not None:
                trace.append(event(trace_start, op, "gateway-1", to="store", via=replica))
            result = await call(DIRECTORY, "store", op, epoch=epoch, key=key, arrival=arrival, **fields)
            if result.get("stale"):
                raise Disconnected("stale store reply")
            if trace is not None:
                trace.append(event(trace_start, "store-reply", "store", to="gateway-1", via=replica))
            return result

        if algorithm != "off" and self.settings["scope"] == "local":
            delay = self.edge.decide(algorithm, key, arrival, c.LIMIT, c.BURST)
            if trace is not None:
                trace.append(event(trace_start, "local-check", "gateway-1", via=replica))
        elif algorithm != "off":
            try:
                async with asyncio.timeout(c.TIMEOUT):
                    if self.settings["write"] == "split":
                        count = (await store("get"))["count"]
                        if count >= c.LIMIT:
                            delay = int(arrival) + 1 - arrival
                        else:
                            # Model work between the read and the write. A separate
                            # request can read the same value during this interval.
                            await asyncio.sleep(.020)
                            await store("set", count=count + 1)
                    else:
                        delay = (await store("decide"))["delay"]
            except (OSError, Disconnected, TimeoutError):
                if epoch != self.epoch:
                    return {"stale": True}
                if trace is not None:
                    trace.append(event(trace_start, "store-fault", "store", to="gateway-1", via=replica))
                degraded = True
                fallback = self.settings["fallback"]
                if fallback == "closed":
                    delay = 1
                elif fallback == "local":
                    delay = self.edge.decide("fixed", key, arrival, c.LIMIT // c.GATEWAYS, 0)
                    if trace is not None:
                        trace.append(event(trace_start, "local-check", "gateway-1", via=replica))

        if epoch != self.epoch:
            return {"stale": True}
        decision = (time.monotonic() - start) * 1000
        trace_fields = {"trace": trace} if trace is not None else {}
        if delay > 0:
            if trace is not None:
                trace.append(event(trace_start, "deny", "gateway-1", via=replica))
            return {"status": 429, "retry_after": max(1, math.ceil(delay)),
                    "decision": decision, "degraded": degraded} | trace_fields
        backend_fields = {"bot_tick": round(arrival * 1000)} if key == "bot" else {}
        if trace is not None:
            trace.append(event(trace_start, "forward", "gateway-1", to="backend", via=replica))
            backend_fields["trace_start"] = trace_start
        result = await call(DIRECTORY, "backend", "request", epoch=epoch, **backend_fields)
        if trace is not None:
            trace.extend(result.pop("trace", []))
            reply_type = "backend-refusal" if result.get("status") == 503 else "backend-reply"
            trace.append(event(trace_start, reply_type, "backend", to="gateway-1", via=replica))
        return result | {"decision": decision, "degraded": degraded} | trace_fields


async def main(name):
    if name not in c.SERVICES:
        raise ValueError(name)
    path = DIRECTORY / f"{name}.sock"
    path.unlink(missing_ok=True)
    server = await serve(DIRECTORY, name, Service(name).dispatch)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1]))
