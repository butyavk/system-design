"""Independent DNS, cache and origin processes with a shared model clock."""
import asyncio
from collections import Counter, deque
import os
import random
from pathlib import Path
import sys

from lab import config as c
from lab.wire import serve

DIRECTORY = Path(os.environ.get("LAB_RUN", ".run"))
PLAYER = "panel"


def reply(request, ok=True, **fields):
    response = dict(to=request["src"], id=request["id"], ok=ok, **fields)
    if "trace" in request:
        response["trace"] = request["trace"]
    return response


class Resolver:
    def __init__(self, name, settings):
        self.settings = settings
        self.edges = c.EDGES[:int(settings["edges"])]
        self.ttl = c.TTL[settings["ttl"]]
        # In the failover experiment the first lookup can hit an already-aged
        # cached answer. Use the same relative phases in both TTL presets.
        phases = random.Random(settings.get("seed", 42))
        self.initial_ttls = [1 + int(phases.random() * self.ttl) for _ in range(c.VIEWERS)]

    def advance(self, tick, inbox):
        down = self.settings["event"] == "down" and tick >= c.EVENT
        edges = self.edges[1:] if down else self.edges
        outgoing = []
        for request in inbox:
            viewer = request["id"]
            ttl = self.ttl
            if self.settings["event"] == "down" and request["initial"] and not down:
                ttl = self.initial_ttls[viewer]
            edge, extra = edges[viewer % len(edges)], {}
            if self.settings.get("backup"):
                # Spread the viewers of a failed edge over all the others.
                others = [other for other in edges if other != edge]
                extra["backup"] = others[viewer // len(edges) % len(others)]
            outgoing.append(reply(request, edge=edge, expiry=tick + ttl, **extra))
        return outgoing, {"queries": len(inbox)}


class Origin:
    def __init__(self, name, settings):
        self.active = []
        self.waiting = deque()
        self.by_key = Counter()

    def advance(self, tick, inbox):
        outgoing = [reply(request) for due, request in self.active if due <= tick]
        self.active = [(due, request) for due, request in self.active if due > tick]
        while self.waiting and len(self.active) < c.SLOTS:
            _, request = self.waiting.popleft()
            self.start(tick, request)
        self.by_key.update(request["key"] for request in inbox)
        for request in inbox:
            if len(self.active) < c.SLOTS:
                self.start(tick, request)
            elif len(self.waiting) < c.QUEUE:
                self.waiting.append((tick, request))
            else:
                outgoing.append(reply(request, False))
        depth = len(self.waiting)
        oldest = tick - self.waiting[0][0] if self.waiting else 0
        return outgoing, dict(requests=len(inbox), queue=depth, oldest=oldest,
                              active=len(self.active), errors=sum(not r["ok"] for r in outgoing),
                              by_key=dict(self.by_key))

    def start(self, tick, request):
        due = tick + 1 + c.transfer(request["key"], c.EGRESS_PER_SLOT)
        self.active.append((due, request))


class Cache:
    def __init__(self, name, settings):
        self.name = name
        self.settings = settings
        self.shield = name == "shield"
        self.collapse = self.shield or settings["collapse"] == "on"
        self.upstream = "shield" if not self.shield and settings["shield"] == "on" else "origin"
        self.cache = set()
        self.warmed = set()
        self.used = set()
        self.flights = {}
        self.by_key = {}
        self.delivery = []
        self.serial = 0

    def advance(self, tick, inbox):
        outgoing = []
        hits = requests = dead = joined = 0
        traces = []
        event = self.settings["event"] if self.name == c.EDGES[0] and tick >= c.EVENT else None
        if not self.shield and tick == 0 and self.settings["warm"] == "on":
            keys = ["manifest", *(f"{i}:{quality}" for i in range(2) for quality in c.SIZES)]
            inbox = [*inbox, *(dict(src="warm", id=key, key=key) for key in keys)]
        for request in inbox:
            if "ok" in request:
                key, waiters = self.flights.pop(request["id"])
                if self.collapse:
                    del self.by_key[key]
                if request["ok"]:
                    self.cache.add(key)
                for waiter in waiters:
                    self.deliver(tick, waiter, request["ok"], event)
                continue
            key = request["key"]
            viewer = request["src"] == PLAYER
            requests += viewer
            if event == "down":
                decision = "dead"
                dead += viewer
                self.deliver(tick, request, False, event)
            elif key in self.cache:
                decision = "hit"
                hits += viewer
                self.deliver(tick, request, True, event, hit=True)
            else:
                if self.collapse and key in self.by_key:
                    decision = "join"
                    joined += 1
                    self.flights[self.by_key[key]][1].append(request)
                else:
                    self.serial += 1
                    self.flights[self.serial] = (key, [request])
                    if self.collapse:
                        self.by_key[key] = self.serial
                    decision = "miss"
                    upstream = dict(to=self.upstream, src=self.name, id=self.serial, key=key)
                    if "trace" in request:
                        upstream["trace"] = request["trace"]
                    outgoing.append(upstream)
            if "trace" in request:
                traces.append((request["trace"], decision))

        waiting = sum(len(waiters) for _, waiters in self.flights.values())
        for due, request in self.delivery:
            if due <= tick:
                outgoing.append(request)
        self.delivery = [(due, request) for due, request in self.delivery if due > tick]
        return outgoing, dict(hits=hits, requests=requests, dead=dead,
                              waiting=waiting, joined=joined, traces=traces,
                              warm=sum(map(c.size, self.warmed)),
                              unused=sum(map(c.size, self.warmed - self.used)))

    def deliver(self, tick, request, ok, event, hit=False):
        key = request["key"]
        if request["src"] == "warm":
            if ok:
                self.warmed.add(key)
            return
        if ok and request["src"] == PLAYER:
            self.used.add(key)
        rate = c.EDGE_SLOW if event == "slow" else c.EDGE_NORMAL
        delay = 2 if self.shield else c.transfer(key, rate) if ok else 1
        self.delivery.append((tick + delay, reply(request, ok, hit=hit, transfer=delay)))


async def main(name):
    epoch = -1
    model = None
    next_tick = 0
    cls = {"origin": Origin, "dns": Resolver}.get(name, Cache)

    async def dispatch(request):
        nonlocal epoch, model, next_tick
        op = request["op"]
        if op == "ping":
            return {"ready": True}
        if op == "reset" and request["epoch"] > epoch:
            model = cls(name, request["settings"])
            epoch, next_tick = request["epoch"], 0
            return {"epoch": epoch}
        if op != "tick" or model is None or request["epoch"] != epoch or request["tick"] != next_tick:
            return {"error": f"{name}: unexpected epoch, operation or tick"}
        messages, metrics = model.advance(next_tick, request["inbox"])
        next_tick += 1
        return {"messages": messages, "metrics": metrics, "epoch": epoch}

    path = DIRECTORY / f"{name}.sock"
    path.unlink(missing_ok=True)
    server = await serve(DIRECTORY, name, dispatch)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1]))
