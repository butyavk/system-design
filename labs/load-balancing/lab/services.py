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
        self.lab = body.get("lab", {})      # the web lab sets its own work time and illness, see record_lab.py
        self.jobs = []                      # seq, start and end of every piece of work, even for people who left
        self.state = "ready" if self.index <= c.START else "standby"
        self.ready_at = 0
        self.boot_ms = None         # when the last boot started, in ms from the start
        self.ready_ms = None        # when the last warm-up ended
        self.cutoff = None          # while draining: the last request the balancer sent before removing us
        self.drain_until = 0
        self.slots = asyncio.Semaphore(c.SLOTS)
        self.busy = self.waiting = 0
        self.received = self.served = self.expired = self.refused = 0

    def now_ms(self):
        return ms(self.start, time.monotonic())

    def ill(self, t_ms):
        ill = self.lab.get("ill", {})
        return ill if ill.get("backend") == self.index and t_ms >= ill["at_ms"] else {}

    def service_ms(self, t_ms):
        if "work_ms" in self.lab:
            return self.ill(t_ms).get("work_ms", self.lab["work_ms"])
        return c.service_ms(self.index, t_ms)

    def status(self):
        if self.state == "warming" and time.monotonic() >= self.ready_at:
            self.state = "ready"
            self.ready_ms = self.boot_ms + c.WARMUP_MS
        # Drained once every request the balancer sent before removing this backend has
        # arrived and finished. A request lost on the way cannot hold the drain forever.
        if (self.state == "draining" and not self.busy and not self.waiting
                and (self.received >= self.cutoff or time.monotonic() >= self.drain_until)):
            self.state = "standby"
        return self.state

    def stats(self):
        return dict(status=self.status(), busy=self.busy, waiting=self.waiting, received=self.received,
                    served=self.served, expired=self.expired, refused=self.refused, boot_ms=self.boot_ms, ready_ms=self.ready_ms,
                    service_ms=self.service_ms(self.now_ms()))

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
        if path == "/jobs":
            return 200, dict(busy=self.busy, waiting=self.waiting, jobs=self.jobs)
        if path == "/boot":
            # The process is already running. Boot models provisioning plus warm-up:
            # loading code, opening connections and filling local caches.
            if self.status() != "standby":
                return 409, {"error": self.state}
            self.state = "warming"
            booted = time.monotonic()
            self.boot_ms = ms(self.start, booted)
            self.ready_at = booted + c.WARMUP_MS / 1000
            return 200, self.stats()
        if path == "/drain":
            # The balancer has already taken this backend out of routing. Finish what it sent
            # before that (requests numbered up to cutoff) and accept nothing new.
            if self.status() != "ready":
                return 409, {"error": self.state}
            self.state = "draining"
            self.cutoff = int(body["cutoff"])
            self.drain_until = time.monotonic() + c.TIMEOUT_MS / 1000
            return 200, self.stats()
        if path == "/work":
            return await self.work(body)
        return 404, {"error": path}

    async def work(self, body):
        epoch, slots = self.epoch, self.slots
        state = self.status()
        if not (state == "ready" or state == "draining" and body.get("seq", float("inf")) <= self.cutoff):
            # Not in service: refuse at once, before any work, so the balancer can report it.
            self.refused += 1
            return 503, {"refused": state}
        arrived = time.monotonic()
        self.received += 1
        if self.ill(ms(self.start, arrived)).get("fail"):
            # The process is alive and passes health checks, but every real request fails at once.
            return 500, {"error": "broken"}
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
            work = self.service_ms(ms(self.start, started))
            try:
                await asyncio.sleep(work / 1000)
            finally:
                if epoch == self.epoch:
                    self.busy -= 1
                    if self.lab:
                        self.jobs.append((body["seq"], ms(self.start, started), self.now_ms()))
            if self.ill(self.now_ms()).get("fail"):
                return 500, {"error": "broken"}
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
        lab = body.get("lab", {})
        self.timeout_ms = lab.get("timeout_ms", c.TIMEOUT_MS)
        self.eject_after = lab.get("eject_after")   # errors in a row that take a backend out for eject_ms
        self.eject_ms = lab.get("eject_ms", 0)
        self.in_a_row = {i: 0 for i in range(1, c.BACKENDS + 1)}
        self.ejected = {}                           # backend: when it may get requests again
        self.ejections = []                         # backend and when it was taken out
        self.rng = random.Random(c.SEED)
        self.turn = 0
        self.healthy = []
        self.outstanding = {i: 0 for i in range(1, c.BACKENDS + 1)}
        self.routed = dict(self.outstanding)
        self.returned = dict(self.outstanding)
        self.timeouts = dict(self.outstanding)
        self.failed = dict(self.outstanding)   # refused or unreachable: not a timeout
        self.removed = set()                    # taken out of routing by the autoscaler
        self.joined = {}
        self.left = {}
        await self.check(self.epoch)
        self.checks = asyncio.create_task(self.health_loop(self.epoch))

    async def check(self, epoch):
        async def probe(index):
            try:
                status, reply = await request(f"backend{index}", "GET", "/health", {"epoch": epoch}, timeout=.2)
                return reply.get("status") if status in (200, 503) else None
            except (OSError, TimeoutError, ValueError):
                return None

        results = dict(zip(range(1, c.BACKENDS + 1), await asyncio.gather(
            *(probe(i) for i in range(1, c.BACKENDS + 1)))))
        if epoch != self.epoch:
            return
        # A removed backend comes back only after it has drained and been booted again.
        self.removed = {i for i in self.removed if results[i] in ("ready", "draining", None)}
        healthy = [i for i, status in results.items() if status == "ready" and i not in self.removed]
        now = ms(self.start, time.monotonic())
        for i in set(healthy) - set(self.healthy):
            self.joined.setdefault(i, now)
        for i in set(self.healthy) - set(healthy):
            self.left.setdefault(i, now)
        self.healthy = healthy

    async def remove(self, index):
        """Drain a backend: stop routing to it first, then let it finish what it already has."""
        if index not in self.healthy:
            return 409, {"error": "not in the pool"}
        self.removed.add(index)
        self.healthy = [i for i in self.healthy if i != index]
        self.left.setdefault(index, ms(self.start, time.monotonic()))
        # choose() and the routed count change together without an await, so this is
        # exactly the number of requests sent to the backend before it left the pool.
        return await request(f"backend{index}", "POST", "/drain", dict(epoch=self.epoch, cutoff=self.routed[index]))

    async def health_loop(self, epoch):
        while True:
            await asyncio.sleep(c.HEALTH_EVERY_MS / 1000)
            await self.check(epoch)

    def judge(self, index, ok):
        """Passive check: real replies, not /health, decide whether a backend is skipped for a while."""
        self.in_a_row[index] = 0 if ok else self.in_a_row[index] + 1
        if self.eject_after and self.in_a_row[index] >= self.eject_after:
            self.in_a_row[index] = 0
            self.ejected[index] = time.monotonic() + self.eject_ms / 1000
            self.ejections.append((index, ms(self.start, time.monotonic())))

    def choose(self):
        # If everything is ejected, a doubtful backend is better than none.
        healthy = [i for i in self.healthy if time.monotonic() >= self.ejected.get(i, 0)] or self.healthy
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
                    returned=self.returned, timeouts=self.timeouts, failed=self.failed,
                    joined=self.joined, left=self.left, ejections=self.ejections)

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
        if path == "/remove":
            return await self.remove(int(body["backend"]))
        return 404, {"error": path}

    async def forward(self):
        epoch, start = self.epoch, self.start
        arrived = time.monotonic()
        deadline = arrived + self.timeout_ms / 1000
        index = self.choose()
        if index is None:
            return 503, dict(events=[dict(t=ms(start, arrived), type="no_backend", at="balancer",
                                          to="clients", end=True)])
        via = f"backend-{index}"
        events = [dict(t=ms(start, arrived), type="route", at="balancer", to="backends", via=via,
                       data=dict(backend=index, outstanding=self.outstanding[index]))]
        counts = list(self.outstanding.values())
        self.outstanding[index] += 1
        self.routed[index] += 1
        seq = self.routed[index]
        try:
            status, reply = await request(f"backend{index}", "POST", "/work",
                                          dict(epoch=epoch, deadline=deadline, seq=seq), timeout=deadline - arrived)
        except TimeoutError:
            status, reply = 504, {}
        except (OSError, ValueError):
            status, reply = 502, {"unreachable": True}
        finally:
            if epoch == self.epoch:
                self.outstanding[index] -= 1
        if epoch != self.epoch:
            return 409, {"error": "old epoch"}
        self.judge(index, status == 200)
        if status == 200:
            self.returned[index] += 1
            if reply["position"]:
                events.append(dict(t=ms(start, reply["arrived"]), type="wait", at="backends", via=via,
                                   data=dict(position=reply["position"])))
            events.append(dict(t=ms(start, reply["started"]), type="work", at="backends", via=via,
                               data=dict(busy=reply["busy"], service_ms=reply["service_ms"])))
            events.append(dict(t=ms(start, reply["finished"]), type="done", at="backends", to="balancer", via=via))
            end, code = "reply", 200
        elif status == 504:
            # Only a reply that did not come within TIMEOUT_MS is a timeout.
            self.timeouts[index] += 1
            end, code = "timeout", 504
        else:
            self.failed[index] += 1
            end, code = {503: "refused", 500: "error"}.get(status, "unreachable"), 502
        finished = time.monotonic()
        events.append(dict(t=ms(start, finished), type=end, at="balancer", to="clients", via=via,
                           data=dict(ms=round((finished - arrived) * 1000), backend=index), end=True))
        return code, dict(backend=index, seq=seq, counts=counts, events=events)


async def main(name):
    if name not in c.SERVICES:
        raise ValueError(name)
    service = Balancer() if name == "balancer" else Backend(int(name.removeprefix("backend")))
    server = await serve(name, service.handle)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1]))
