"""The append-only log and the coordinator for one consumer group."""
from dataclasses import dataclass, field

from lab import config as c


@dataclass
class Partition:
    log: list = field(default_factory=list)
    committed: int = 0
    applied: int = 0
    owner: int | None = None
    ready: int = 0
    paused: int = 0


@dataclass
class Member:
    last_poll: int
    last_heartbeat: int
    next_poll: int
    cursor: int


@dataclass
class Batch:
    partition: int
    start: int
    end: int
    started: int
    done: int = 0


class Broker:
    def __init__(self, settings):
        self.s = settings
        self.parts = [Partition() for _ in range(settings["partitions"])]
        self.members = {}
        self.batches = {}
        self.crashed = None
        self.crash_at = None
        self.rejoin = {}
        self.rebalances = self.evictions = self.commits = 0
        self.skipped = 0
        self.touched = set()
        for i in range(settings["consumers"]):
            self.join(i, 0)
        self.assign(0, initial=True)

    def join(self, worker, tick):
        # Workers have different poll phases even when started together.
        self.members[worker] = Member(tick, tick, tick + worker % 4, worker)

    def commit(self, part, end):
        part.committed = end
        self.commits += 1

    def revoke(self, worker):
        batch = self.batches.pop(worker, None)
        if batch and self.s["commit"] == "before":
            self.skipped += batch.end - batch.start - batch.done
            self.parts[batch.partition].applied = batch.end

    def assign(self, tick, initial=False):
        members = sorted(self.members)
        targets = dict.fromkeys(members, 0)
        for index in range(len(self.parts)):
            if members:
                targets[members[index % len(members)]] += 1
        owners = []
        for part in self.parts:
            owner = part.owner
            if targets.get(owner, 0):
                targets[owner] -= 1
                owners.append(owner)
            else:
                owners.append(None)
        available = iter(owner for owner, count in targets.items() for _ in range(count))
        for index, part in enumerate(self.parts):
            owner = owners[index] if owners[index] is not None else next(available, None)
            if initial or part.owner != owner or self.s["protocol"] == "eager":
                batch = self.batches.get(part.owner)
                if batch and batch.partition == index:
                    self.revoke(part.owner)
                part.owner = owner
                if not initial:
                    self.touched.add(index)
                    part.ready = tick + c.HANDOFF
        self.rebalances += not initial

    def step(self, tick, arrivals):
        for partition, event in arrivals:
            self.parts[partition].log.append(event)
        changed = False
        trigger = self.s["trigger"]
        if trigger == "join" and tick == c.TRIGGER:
            self.join(self.s["consumers"], tick)
            changed = True
        if trigger == "join" and tick == c.LEAVE:
            worker = self.s["consumers"]
            self.members.pop(worker, None)
            self.rejoin.pop(worker, None)
            changed = True
        if trigger == "crash" and tick >= c.TRIGGER and self.crash_at is None:
            for worker, batch in sorted(self.batches.items()):
                if 0 < batch.done < batch.end - batch.start:
                    self.crashed, self.crash_at = worker, tick
                    break
        for worker, member in list(self.members.items()):
            if worker != self.crashed:
                member.last_heartbeat = tick
            session_expired = tick - member.last_heartbeat >= self.s["session"]
            poll_expired = worker != self.crashed and tick - member.last_poll >= self.s["poll"]
            if session_expired or poll_expired:
                del self.members[worker]
                self.evictions += 1
                changed = True
                if poll_expired:
                    self.rejoin[worker] = tick + c.HANDOFF + worker % 4 + 1
        for worker, ready in list(self.rejoin.items()):
            if tick >= ready:
                self.join(worker, tick)
                del self.rejoin[worker]
                changed = True
        if changed:
            self.assign(tick)
        for part in self.parts:
            if part.owner is None or tick < part.ready:
                part.paused += 1

        jobs, source = {}, {}
        for worker, member in self.members.items():
            if worker == self.crashed:
                continue
            batch = self.batches.get(worker)
            if batch is None and tick >= member.next_poll:
                member.last_poll = tick
                for offset in range(len(self.parts)):
                    index = (member.cursor + offset) % len(self.parts)
                    part = self.parts[index]
                    if part.owner == worker and part.ready <= tick and part.committed < len(part.log):
                        start = part.committed
                        end = min(start + self.s["batch"], len(part.log))
                        batch = self.batches[worker] = Batch(index, start, end, tick)
                        member.cursor = index + 1
                        if self.s["commit"] == "before":
                            self.commit(part, end)
                        break
            if batch:
                part = self.parts[batch.partition]
                jobs[worker] = dict(lease=batch.started, events=part.log[batch.start:batch.end])
                source[worker] = batch.partition
        return {"jobs": jobs, "source": source}

    def finish(self, tick, progress):
        for worker, done in progress:
            batch = self.batches[worker]
            batch.done = done
            part = self.parts[batch.partition]
            part.applied = max(part.applied, batch.start + done)
            if batch.start + done == batch.end:
                if self.s["commit"] == "after":
                    self.commit(part, batch.end)
                del self.batches[worker]
                self.members[worker].next_poll = tick + 2
        return dict(lag=[len(p.log) - p.committed for p in self.parts],
                    oldest=[tick - p.log[p.applied][3] if p.applied < len(p.log) else 0
                            for p in self.parts],
                    owners=[p.owner if p.ready <= tick else None for p in self.parts],
                    paused=[p.paused for p in self.parts], touched=sorted(self.touched),
                    rebalances=self.rebalances, evictions=self.evictions, commits=self.commits,
                    lost=self.skipped, crash_at=self.crash_at,
                    committed=[p.committed for p in self.parts], crashed=self.crashed)
