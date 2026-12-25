"""Run the broker, a consumer, or the sink on a Unix socket."""
import asyncio
from collections import Counter
import os
from pathlib import Path
import sys
from zlib import crc32

from lab import config as c
from lab.broker import Broker
from lab.wire import serve

DIRECTORY = Path(os.environ.get("LAB_RUN", ".run"))


class Consumer:
    def __init__(self, settings, worker):
        self.settings = settings
        self.worker = worker
        self.lease = None
        self.done = self.due = 0

    def duration(self, event, tick):
        if "route" in self.settings:
            # The same event takes the same time in every run, whoever gets it.
            order, step = event[4:]
            return c.QUICK if crc32(f"{order}.{step}".encode()) % c.SLOW_EVERY else c.SLOW
        work = self.settings["work"]
        if self.settings["trigger"] == "slow" and tick >= c.TRIGGER:
            work += 2
        # Different orders take different amounts of work, reproducibly.
        return work + int((event[0] * 17 + self.worker * 3) % 7 < 2)

    def work(self, tick, lease, events):
        if self.lease != lease:
            self.lease = lease
            self.done = 0
            self.due = tick + self.duration(events[0], tick)
        applied = []
        if tick >= self.due:
            applied.append(events[self.done])
            self.done += 1
            if self.done < len(events):
                self.due = tick + self.duration(events[self.done], tick)
        return dict(done=self.done, events=applied)


class Sink:
    def __init__(self, settings):
        self.idempotent = settings["idempotent"]
        self.seen = set()
        self.highest = {}
        self.view = Counter()
        self.out_of_order = Counter()
        self.replayed = self.duplicates = 0
        self.status, self.latest = {}, {}
        self.mixed, self.newest, self.overtaken = set(), {}, set()

    def show(self, store, order, step):
        """The customer sees whatever arrived last, as in a view that simply overwrites the status."""
        if step < self.latest.get(order, 0):
            self.mixed.add(order)
        self.latest[order] = max(step, self.latest.get(order, 0))
        self.status[order] = step
        if step == 0:
            if order < self.newest.get(store, 0):
                self.overtaken.add(order)
            self.newest[store] = max(order, self.newest.get(store, 0))

    def orders(self):
        return dict(status=self.status, mixed=sorted(self.mixed), overtaken=sorted(self.overtaken))

    def apply(self, events):
        for event_id, store, sequence, _, *order in events:
            if event_id in self.seen:
                self.replayed += 1
                if not self.idempotent:
                    self.duplicates += 1
                continue
            self.seen.add(event_id)
            if sequence < self.highest.get(store, 0):
                self.out_of_order[store] += 1
            self.highest[store] = max(sequence, self.highest.get(store, 0))
            self.view[store] += 1
            if order:
                self.show(store, *order)
        return dict(applied=len(self.seen), duplicates=self.duplicates, replayed=self.replayed,
                    out_of_order=self.out_of_order, store_count=self.view.get(c.HOT_STORE, 0),
                    dedupe_ids=len(self.seen) if self.idempotent else 0)


async def main(service):
    epoch = -1
    model = None

    async def dispatch(request):
        nonlocal epoch, model
        op = request.pop("op")
        if op == "ping":
            return {}
        generation = request.pop("epoch")
        if op == "reset" and generation > epoch:
            settings = request["settings"]
            if service == "broker":
                model = Broker(settings)
            elif service == "sink":
                model = Sink(settings)
            else:
                model = Consumer(settings, c.WORKERS.index(service))
            epoch = generation
            return {"epoch": epoch}
        if generation != epoch or op == "reset":
            return dict(epoch=epoch, error="Stale generation")
        try:
            return dict(epoch=epoch, **getattr(model, op)(**request))
        except Exception as exc:
            return dict(epoch=epoch, error=f"{type(exc).__name__}: {exc}")

    DIRECTORY.mkdir(exist_ok=True)
    path = DIRECTORY / f"{service}.sock"
    path.unlink(missing_ok=True)
    server = await serve(DIRECTORY, service, dispatch)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1]))
