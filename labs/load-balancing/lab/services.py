"""The balancer and backend processes. Run each one in its own process:
python -m lab.services balancer | backend1 … backend5
"""
import asyncio
import random
import sys
import time

from . import config as c
from .wire import request, serve


def ms(start, stamp):
    return max(0, round((stamp - start) * 1000))


class Backend:
    """A worker with SLOTS parallel slots and a FIFO line in front of them."""

    def __init__(self, index):
        self.index = index
        self.epoch = None
        self.state = "standby"

    def reset(self, body):
        self.epoch = body["epoch"]
        self.start = body["start"]
        self.state = "ready" if self.index <= c.START else "standby"
        self.ready_at = 0
        self.slots = asyncio.Semaphore(c.SLOTS)
        self.busy = self.waiting = 0
        self.received = self.served = self.expired = 0

    def now_ms(self):
        return ms(self.start, time.monotonic())

    def status(self):
        if self.state == "warming" and time.monotonic() >= self.ready_at:
            self.state = "ready"
        if self.state == "draining" and not self.busy and not self.waiting:
            self.state = "standby"
        return self.state

    def stats(self):
        return dict(status=self.status(), busy=self.busy, waiting=self.waiting, received=self.received,
                    served=self.served, expired=self.expired, service_ms=c.service_ms(self.index, self.now_ms()))

    async def handle(self, method, path, body):
        if path == "/ping":
            return 200, {"ok": True}
        if path == "/reset":
            self.reset(body)
            return 200, {"epoch": self.epoch}
        if self.epoch is None or body.get("epoch", self.epoch) != self.epoch:
            return 409, {"error": "old epoch"}
        if path == "/health":
            status = self.status()
            return (200 if status == "ready" else 503), {"status": status}
        if path == "/stats":
            return 200, self.stats()
        if path == "/boot":
            # The process is already running. Boot models provisioning plus warm-up:
            # loading code, opening connections and filling local caches.
            if self.status() != "standby":
                return 409, {"error": self.state}
            self.state = "warming"
            self.ready_at = time.monotonic() + c.WARMUP_MS / 1000
            return 200, self.stats()
        if path == "/drain":
            if self.status() != "ready":
                return 409, {"error": self.state}
            self.state = "draining"
            return 200, self.stats()
        if path == "/work":
            return await self.work(body)
        return 404, {"error": path}

    async def work(self, body):
        epoch, slots = self.epoch, self.slots
        arrived = time.monotonic()
        self.received += 1
        position = self.waiting + 1 if self.busy >= c.SLOTS else 0
        self.waiting += 1
        await slots.acquire()
        try:
            if epoch != self.epoch:
                return 409, {"error": "old epoch"}
            self.waiting -= 1
            started = time.monotonic()
            if started >= body["deadline"]:
                # The balancer has already given up. Skip the work instead of doing it for nobody.
                self.expired += 1
                return 504, {"expired": True}
            self.busy += 1
            busy = self.busy
            work = c.service_ms(self.index, ms(self.start, started))
            try:
                await asyncio.sleep(work / 1000)
            finally:
                if epoch == self.epoch:
                    self.busy -= 1
            self.served += 1
            return 200, dict(arrived=arrived, started=started, finished=time.monotonic(),
                             position=position, busy=busy, service_ms=work)
        finally:
            slots.release()


class Balancer:
    """Routes each request to one healthy backend and gives up after TIMEOUT_MS."""

    def __init__(self):
        self.epoch = None
        self.checks = None

    async def reset(self, body):
        if self.checks:
            self.checks.cancel()
            await asyncio.gather(self.checks, return_exceptions=True)
        self.epoch = body["epoch"]
        self.start = body["start"]
        self.algorithm = body["algorithm"]
        self.rng = random.Random(c.SEED)
        self.turn = 0
        self.healthy = []
        self.outstanding = {i: 0 for i in range(1, c.BACKENDS + 1)}
        self.routed = dict(self.outstanding)
        self.returned = dict(self.outstanding)
        self.timeouts = dict(self.outstanding)
        self.joined = {}
        self.left = {}
        await self.check(self.epoch)
        self.checks = asyncio.create_task(self.health_loop(self.epoch))

    async def check(self, epoch):
        async def probe(index):
            try:
                status, _ = await request(f"backend{index}", "GET", "/health", {"epoch": epoch}, timeout=.2)
                return status == 200
            except (OSError, TimeoutError, ValueError):
                return False

        results = await asyncio.gather(*(probe(i) for i in range(1, c.BACKENDS + 1)))
        if epoch != self.epoch:
            return
        healthy = [i for i, ok in zip(range(1, c.BACKENDS + 1), results) if ok]
        now = ms(self.start, time.monotonic())
        for i in set(healthy) - set(self.healthy):
            self.joined.setdefault(i, now)
        for i in set(self.healthy) - set(healthy):
            self.left.setdefault(i, now)
        self.healthy = healthy

    async def health_loop(self, epoch):
        while True:
            await asyncio.sleep(c.HEALTH_EVERY_MS / 1000)
            await self.check(epoch)

    def choose(self):
        healthy = self.healthy
        if not healthy:
            return None
        if self.algorithm == "round_robin":
            choice = healthy[self.turn % len(healthy)]
        elif self.algorithm == "least_outstanding":
            fewest = min(self.outstanding[i] for i in healthy)
            tied = [i for i in healthy if self.outstanding[i] == fewest]
            choice = tied[self.turn % len(tied)]
        elif self.algorithm == "p2c":
            if len(healthy) == 1:
                choice = healthy[0]
            else:
                a, b = self.rng.sample(healthy, 2)
                choice = a if self.outstanding[a] <= self.outstanding[b] else b
        else:
            choice = self.rng.choice(healthy)
        self.turn += 1
        return choice

    def stats(self):
        return dict(healthy=self.healthy, outstanding=self.outstanding, routed=self.routed,
                    returned=self.returned, timeouts=self.timeouts, joined=self.joined, left=self.left)

    async def handle(self, method, path, body):
        if path == "/ping":
            return 200, {"ok": True}
        if path == "/reset":
            await self.reset(body)
            return 200, {"epoch": self.epoch, "healthy": self.healthy}
        if path == "/stats" and self.epoch is not None and body.get("epoch", self.epoch) == self.epoch:
            return 200, self.stats()
        if self.epoch is None or body.get("epoch") != self.epoch:
            return 409, {"error": "old epoch"}
        if path == "/request":
            return await self.forward()
        return 404, {"error": path}

    async def forward(self):
        epoch, start = self.epoch, self.start
        arrived = time.monotonic()
        deadline = arrived + c.TIMEOUT_MS / 1000
        index = self.choose()
        if index is None:
            return 503, dict(events=[dict(t=ms(start, arrived), type="no_backend", at="balancer",
                                          to="clients", end=True)])
        via = f"backend-{index}"
        events = [dict(t=ms(start, arrived), type="route", at="balancer", to="backends", via=via,
                       data=dict(backend=index, outstanding=self.outstanding[index]))]
        self.outstanding[index] += 1
        self.routed[index] += 1
        try:
            status, reply = await request(f"backend{index}", "POST", "/work",
                                          dict(epoch=epoch, deadline=deadline), timeout=deadline - arrived)
        except TimeoutError:
            status, reply = 504, {}
        except (OSError, ValueError):
            status, reply = 502, {}
        finally:
            if epoch == self.epoch:
                self.outstanding[index] -= 1
        if epoch != self.epoch:
            return 409, {"error": "old epoch"}
        if status == 200:
            self.returned[index] += 1
            if reply["position"]:
                events.append(dict(t=ms(start, reply["arrived"]), type="wait", at="backends", via=via,
                                   data=dict(position=reply["position"])))
            events.append(dict(t=ms(start, reply["started"]), type="work", at="backends", via=via,
                               data=dict(busy=reply["busy"], service_ms=reply["service_ms"])))
            events.append(dict(t=ms(start, reply["finished"]), type="done", at="backends", to="balancer", via=via))
            end = "reply"
        else:
            self.timeouts[index] += 1
            end = "timeout"
        finished = time.monotonic()
        events.append(dict(t=ms(start, finished), type=end, at="balancer", to="clients", via=via,
                           data=dict(ms=round((finished - arrived) * 1000)), end=True))
        return 200 if status == 200 else 504, dict(backend=index, events=events)


async def main(name):
    if name not in c.SERVICES:
        raise ValueError(name)
    service = Balancer() if name == "balancer" else Backend(int(name.removeprefix("backend")))
    server = await serve(name, service.handle)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1]))
