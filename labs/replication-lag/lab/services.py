"""Five Unix-socket services. Each database process owns a SQLite file."""

import asyncio
from collections import Counter
import random
import sqlite3
import sys
import time
from pathlib import Path

from lab.config import ACK_TIMEOUT, APPS, CAPACITY, STORES
from lab.wire import Disconnected, call, serve

UNAVAILABLE = (OSError, TimeoutError, Disconnected)


class Store:
    def __init__(self, directory, name):
        self.directory = directory
        self.name = name
        self.leader = name == STORES[0]
        self.db = sqlite3.connect(directory / f"{name}.sqlite")
        self.db.executescript("""
            CREATE TABLE changes (lsn INTEGER PRIMARY KEY, user INTEGER, name TEXT, created REAL);
            CREATE TABLE profiles (user INTEGER PRIMARY KEY, name TEXT, lsn INTEGER);
        """)
        self.position = 0
        self.applied_at = {}
        self.readers = 0
        self.following = None
        self.random = random.Random(17 if name == STORES[1] else 59)
        self.slots = None
        self.read_time = 0

    def apply(self, rows):
        with self.db:
            self.db.executemany("INSERT INTO changes VALUES (?, ?, ?, ?)", rows)
            self.db.executemany("""
                INSERT INTO profiles VALUES (?, ?, ?)
                ON CONFLICT(user) DO UPDATE SET name=excluded.name, lsn=excluded.lsn
            """, [(user, name, lsn) for lsn, user, name, _ in rows])
        self.position = rows[-1][0]
        now = time.monotonic()
        for row in rows:
            self.applied_at[row[0]] = now

    async def replicate(self, config, trigger):
        # Draw jitter once per next log entry. The head of the queue gates every later entry.
        lag = None
        while True:
            try:
                rows = await call(self.directory, STORES[0], "log", after=self.position)
            except UNAVAILABLE:
                await asyncio.sleep(0.025)
                continue
            if rows:
                if lag is None:
                    lag = self.random.randrange(config["jitter_ms"] + 1)
                now = time.monotonic()
                fault = config["fault"]
                extra = config["spike_ms"] if fault == "heavy" or (
                    fault == "spike" and self.name == STORES[2]) else 0
                delay = config["base_ms"] + lag + (extra if now >= trigger else 0)
                if now - rows[0][3] >= delay / 1000:
                    self.apply(rows[:1])
                    lag = None
                    continue
            await asyncio.sleep(0.02)

    def profile(self, user):
        name, lsn = self.db.execute("SELECT name, lsn FROM profiles WHERE user = ?",
                                    (user,)).fetchone() or ("Alex", 0)
        return dict(name=name, version=lsn, lsn=self.position, store=self.name)

    async def queued_read(self, user):
        """The web lab: a busy store makes the read wait in line instead of refusing it."""
        arrived = time.monotonic()
        async with self.slots:
            started = time.monotonic()
            await asyncio.sleep(self.read_time)
            return dict(self.profile(user), arrived=arrived, started=started, at=time.monotonic())

    async def dispatch(self, message):
        op = message["op"]
        if op == "configure":
            if "slots" in message["config"]:
                self.slots = asyncio.Semaphore(message["config"]["slots"][self.name])
                self.read_time = message["config"]["read_ms"] / 1000
            if not self.leader:
                self.following = asyncio.create_task(self.replicate(message["config"], message["trigger"]))
            return {}
        if op in ("freeze", "promote"):
            if self.following:
                self.following.cancel()
                await asyncio.gather(self.following, return_exceptions=True)
                self.following = None
            if op == "promote":
                self.leader = True
            return self.position
        if op == "position":
            return dict(lsn=self.position, readers=self.readers)
        if op == "applied":
            # Flow recording only: when this store applied each requested log position.
            return {str(lsn): self.applied_at.get(lsn) for lsn in message["lsns"]}
        if op == "log":
            return self.db.execute("SELECT * FROM changes WHERE lsn > ? ORDER BY lsn LIMIT 64",
                                   (message["after"],)).fetchall()
        if op == "write":
            if not self.leader:
                return dict(error="unavailable")
            lsn = self.position + 1
            self.apply([(lsn, message["user"], message["name"], time.monotonic())])
            return dict(lsn=lsn, at=self.applied_at[lsn]) if message.get("trace") else dict(lsn=lsn)
        if op == "read":
            if self.slots:
                return await self.queued_read(message["user"])
            if self.leader and self.readers >= CAPACITY:
                return dict(error="overloaded")
            self.readers += 1
            try:
                await asyncio.sleep(0.12 if self.leader else 0.008)
                reply = self.profile(message["user"])
                return dict(reply, at=time.monotonic()) if message.get("trace") else reply
            finally:
                self.readers -= 1
        raise ValueError(op)


class App:
    def __init__(self, directory):
        self.directory = directory
        # Flow recording counters. They only count calls and never change them.
        self.sent = Counter()
        self.back = Counter()
        self.waiting = 0

    async def rpc(self, store, op, **data):
        self.sent[store] += 1
        try:
            reply = await call(self.directory, store, op, **data)
        except UNAVAILABLE:
            return dict(error="unavailable")
        self.back[store] += 1
        return reply

    async def positions(self, replicas):
        replies = await asyncio.gather(*(self.rpc(store, "position") for store in replicas))
        return {store: reply["lsn"] for store, reply in zip(replicas, replies) if "lsn" in reply}

    async def dispatch(self, request):
        if request["op"] == "ping":
            return {}
        if request["op"] == "stats":
            return dict(sent=dict(self.sent), back=dict(self.back), waiting=self.waiting)
        leader = request["leader"]
        replicas = request["replicas"]
        user = request["user"]
        config = request["config"]
        # Only a bounded sample of requests asks for a trace of the hops it takes.
        trace = [] if request.get("trace") else None

        def note(kind, at, to=None, **data):
            if trace is not None:
                trace.append(dict(t=time.monotonic(), type=kind, at=at, to=to, data=data))

        def done(reply):
            return dict(reply, trace=trace) if trace is not None else reply

        if request["op"] == "write":
            note("write", "app", leader)
            reply = await self.rpc(leader, "write", user=user, name=request["name"], trace=trace is not None)
            if trace is not None and "lsn" in reply:
                trace.append(dict(t=reply["at"], type="commit", at=leader, to=None, data=dict(lsn=reply["lsn"])))
            note("ack", leader, "app", lsn=reply.get("lsn"), error=reply.get("error"))
            if "error" in reply or config["commit"] == "async":
                return done(reply)
            note("sync-wait", "app")
            deadline = time.monotonic() + ACK_TIMEOUT
            while time.monotonic() < deadline:
                positions = await self.positions(replicas)
                if max(positions.values(), default=0) >= reply["lsn"]:
                    note("sync-ok", max(positions, key=positions.get), "app", lsn=reply["lsn"])
                    return done(reply)
                await asyncio.sleep(0.02)
            note("sync-timeout", "app", ack_ms=round(ACK_TIMEOUT * 1000))
            return done(dict(error="ack-timeout"))

        route = config["route"]
        replica = replicas[request["turn"] % len(replicas)] if replicas else leader
        target = replica
        fallback = False
        floor = 0
        positions = {}
        if route == "primary" or (route == "window" and
                time.monotonic() - request["saved_at"] < config["window_ms"] / 1000):
            target = leader
            if route == "window":
                note("window", "app", leader, age=round((time.monotonic() - request["saved_at"]) * 1000),
                     window_ms=config["window_ms"])
        elif route == "sticky" and replicas:
            target = replicas[user % len(replicas)]
        elif route in ("write-lsn", "seen-lsn", "bounded"):
            floor = request["seen"] if route == "seen-lsn" else request["written"]
            candidates = [replica] if route == "write-lsn" else replicas
            started = time.monotonic()
            deadline = started + config["wait_ms"] / 1000
            probing = True
            try:
                while True:
                    positions = await self.positions(candidates)
                    eligible = [store for store in positions if positions[store] >= floor]
                    if eligible:
                        target = replica if replica in eligible else max(eligible, key=positions.get)
                    if trace is not None:
                        # Only the replicas this read asked about appear in its trace. After a promotion
                        # there may be none to ask, and the read still waits and falls back as it always did.
                        if probing:
                            for store in candidates:
                                trace.append(dict(t=started, type="check", at="app", to=store, data=dict(floor=floor)))
                        if eligible:
                            note("caught-up", target, "app", applied=positions[target], floor=floor,
                                 waited=round((time.monotonic() - started) * 1000))
                        elif probing and positions:
                            best = max(positions, key=positions.get)
                            note("behind", best, "app", applied=positions[best], floor=floor)
                    if eligible:
                        break
                    if probing:
                        probing = False
                        self.waiting += 1
                    if time.monotonic() >= deadline:
                        # `asked` is the replica that was polled when only one was; else the count.
                        asked = dict(asked=len(candidates), replica=candidates[0] if len(candidates) == 1 else None)
                        if route == "bounded":
                            note("bounded-timeout", "app", wait_ms=config["wait_ms"], **asked)
                            return done(dict(error="consistency-timeout", primary=False, fallback=False))
                        target = leader
                        fallback = True
                        note("give-up", "app", leader, wait_ms=config["wait_ms"], **asked)
                        break
                    await asyncio.sleep(0.02)
            finally:
                if not probing:
                    self.waiting -= 1
        note("read", "app", target)
        reply = await self.rpc(target, "read", user=user, trace=trace is not None)
        if trace is not None:
            trace.append(dict(t=reply.get("at", time.monotonic()), type="reply", at=target, to="app",
                              data=dict(store=target, version=reply.get("version"), applied=reply.get("lsn"),
                                        error=reply.get("error"))))
        if "lsn" in reply and reply["lsn"] < floor:
            reply = dict(error="consistency-timeout")
        if trace is not None:
            reply = dict(reply, asked=positions)
        return done(dict(reply, primary=target == leader, fallback=fallback))


async def main(directory, name):
    service = App(directory) if name in APPS else Store(directory, name)
    server = await serve(directory, name, service.dispatch)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main(Path(sys.argv[1]), sys.argv[2]))
