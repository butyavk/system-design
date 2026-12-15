"""Follow orders through the model without touching it.

The panel hands this class what it already holds after each tick: arrivals, the batches
each consumer received, what each consumer applied, and the broker's summary. The class
only reads them. It keeps a timeline per order and one row per tick for the flow recording.
"""
from collections import deque
from zlib import crc32

from lab import config as c

# Orders followed one by one in a run (the request sample). Every total is counted over ALL orders
# on separate counters below; nothing a metric reports is read back from the sample.
CAP = 1500
WINDOW = 40         # busy share is measured over the last two model seconds
NODES = 4           # the flow diagram has four partitions and four consumers


class Tracer:
    def __init__(self, settings):
        self.s = settings
        self.parts = settings["partitions"]
        self.members = settings["consumers"] + (settings["trigger"] == "join")
        self.supported = self.parts <= NODES and self.members <= NODES
        self.orders = {}
        self.logs = [[] for _ in range(self.parts)]
        self.committed = [0] * self.parts
        self.leases = {}
        self.window = [deque(maxlen=WINDOW) for _ in range(NODES)]
        self.working = [0] * NODES
        self.owners = [None] * self.parts
        self.moves = []
        self.rows = []
        self.crash = None
        self.lost_tick = None
        self.appended = [0] * self.parts
        self.hot_appended = 0
        self.hot_parts = set()        # partitions that received an order of the hot store
        self.first_hot = None         # tick of the first hot order
        self.hot_partition = crc32(str(c.HOT_STORE).encode()) % self.parts
        self.waiting = {}             # other stores' orders in the hot partition: id -> arrival tick
        self.bystander_wait = 0       # longest first wait of those orders, in ticks
        self.first_kind = {}          # kind of apply ("stale", "repeat", "ignored") -> first tick
        self.fetched, self.commits, self.owner_of = {}, {}, {}
        self.sent, self.repeated = [0] * NODES, [0] * NODES
        self.seen, self.highest = set(), {}
        self.view = {}
        self.out_of_order = {}
        self.replayed = self.extra = 0
        self.lost = 0
        self.skew = 0     # events the sink saw that the tracer could not follow
        self.failure = None

    def tick(self, tick, arrivals, broker, workers, results, order, stats):
        """Never let a tracing defect stop an experiment: on any error, stop following."""
        if not self.supported:
            return
        try:
            self.follow(tick, arrivals, broker, workers, results, order, stats)
        except Exception as exc:
            self.supported, self.failure = False, f"{type(exc).__name__}: {exc}"

    def follow(self, tick, arrivals, broker, workers, results, order, stats):
        for partition, event in arrivals:
            self.append(tick, partition, event)
        jobs, source = broker["jobs"], broker["source"]
        for worker, job in jobs.items():
            self.fetch(tick, int(worker), source[worker], job)
        for i in order:
            for event in results[i]["events"]:
                self.apply(tick, workers[i], event)
        self.commit(tick, stats)
        self.watch(tick, stats)
        for worker in range(NODES):
            self.window[worker].append(int(str(worker) in jobs))
        self.rows.append(self.row(tick, stats))

    def append(self, tick, partition, event):
        log = self.logs[partition]
        self.appended[partition] += 1
        if event[1] == c.HOT_STORE:
            self.hot_appended += 1
            self.hot_parts.add(partition)
            self.first_hot = tick if self.first_hot is None else self.first_hot
        elif partition == self.hot_partition:
            self.waiting[event[0]] = tick
        if len(self.orders) < CAP:
            event_id, store, sequence, _ = event
            self.orders[event_id] = dict(
                id=event_id, p=partition, store=store, seq=sequence, t=tick, ahead=len(log) - self.committed[partition],
                fetch=[], apply=[], commit=None, lost=None, index=len(log))
        log.append(event[0])

    def fetch(self, tick, worker, partition, job):
        lease = (worker, job["lease"])
        if self.leases.get(worker, (None,))[0] == lease:
            return
        ids = [event[0] for event in job["events"]]
        self.leases[worker] = (lease, partition, ids)
        key = (partition, worker)
        self.fetched = {**self.fetched, key: self.fetched.get(key, 0) + len(ids)}
        self.owner_of[partition] = worker
        for event_id in ids:
            if event_id in self.orders:
                self.orders[event_id]["fetch"].append((tick, worker, len(ids)))

    def apply(self, tick, worker, event):
        event_id, store, sequence, _ = event
        self.sent[worker] += 1
        before = self.highest.get(store, 0)
        if event_id in self.seen:
            kind = "ignored" if self.s["idempotent"] else "repeat"
            self.replayed += 1
            self.extra += kind == "repeat"
            self.repeated[worker] += 1
        else:
            self.seen.add(event_id)
            kind = "first"
            arrived = self.waiting.pop(event_id, None)
            if arrived is not None:
                self.bystander_wait = max(self.bystander_wait, tick - arrived)
            if sequence < self.highest.get(store, 0):
                kind = "stale"
                self.out_of_order[store] = self.out_of_order.get(store, 0) + 1
            self.highest[store] = max(sequence, self.highest.get(store, 0))
            self.view[store] = self.view.get(store, 0) + 1
        self.first_kind.setdefault(kind, tick)
        if event_id in self.orders:
            self.orders[event_id]["apply"].append((tick, worker, kind, before))
        else:
            self.skew += 1

    def commit(self, tick, stats):
        for partition, offset in enumerate(stats["committed"]):
            before = self.committed[partition]
            if offset == before:
                continue
            worker = self.owner_of.get(partition, 0)
            key = (partition, worker)
            self.commits = {**self.commits, key: self.commits.get(key, 0) + offset - before}
            for event_id in self.logs[partition][before:offset]:
                if event_id in self.orders:
                    self.orders[event_id]["commit"] = (tick, worker)
            self.committed[partition] = offset

    def watch(self, tick, stats):
        if stats["crash_at"] is not None and self.crash is None:
            worker = stats["crashed"]
            lease = self.leases.get(worker)
            self.crash = dict(tick=stats["crash_at"], worker=worker, partition=lease[1] if lease else None)
        if stats["lost"] > self.lost and self.crash:
            self.lost_tick = tick
            ids = self.leases[self.crash["worker"]][2]
            for event_id in ids:
                order = self.orders.get(event_id)
                if order and not order["apply"]:
                    order["lost"] = tick
            self.lost = stats["lost"]
        for partition, owner in enumerate(stats["owners"]):
            if owner != self.owners[partition]:
                self.moves.append((tick, partition, self.owners[partition], owner))
                self.owners[partition] = owner

    def row(self, tick, stats):
        working = [window[-1] if window else 0 for window in self.window]
        busy = [round(100 * sum(w) / WINDOW) for w in self.window]
        return dict(t=tick, lag=stats["lag"], age=[round(v * c.TICK, 1) for v in stats["oldest"]], busy=busy,
                    working=working, owners=list(stats["owners"]), appended=list(self.appended),
                    fetched=self.fetched, commits=self.commits, sent=list(self.sent),
                    repeated=list(self.repeated), view=self.view.get(c.HOT_STORE, 0),
                    shown=len(self.seen), ooo=self.out_of_order.get(c.HOT_STORE, 0),
                    lost=stats["lost"], extra=self.extra, replayed=self.replayed,
                    crashed=stats["crashed"], commit_count=stats["commits"],
                    paused=round(sum(stats["paused"]) * c.TICK, 2))
