"""Five Unix-socket services. Each database process owns a SQLite file."""

import asyncio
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
        self.readers = 0
        self.following = None
        self.random = random.Random(17 if name == STORES[1] else 59)

    def apply(self, rows):
        with self.db:
            self.db.executemany("INSERT INTO changes VALUES (?, ?, ?, ?)", rows)
            self.db.executemany("""
                INSERT INTO profiles VALUES (?, ?, ?)
                ON CONFLICT(user) DO UPDATE SET name=excluded.name, lsn=excluded.lsn
            """, [(user, name, lsn) for lsn, user, name, _ in rows])
        self.position = rows[-1][0]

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

    async def dispatch(self, message):
        op = message["op"]
        if op == "configure":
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
        if op == "log":
            return self.db.execute("SELECT * FROM changes WHERE lsn > ? ORDER BY lsn LIMIT 64",
                                   (message["after"],)).fetchall()
        if op == "write":
            if not self.leader:
                return dict(error="unavailable")
            lsn = self.position + 1
            self.apply([(lsn, message["user"], message["name"], time.monotonic())])
            return dict(lsn=lsn)
        if op == "read":
            if self.leader and self.readers >= CAPACITY:
                return dict(error="overloaded")
            self.readers += 1
            try:
                await asyncio.sleep(0.12 if self.leader else 0.008)
                row = self.db.execute("SELECT name, lsn FROM profiles WHERE user = ?",
                                      (message["user"],)).fetchone()
                name, lsn = row or ("Alex", 0)
                return dict(name=name, version=lsn, lsn=self.position, store=self.name)
            finally:
                self.readers -= 1
        raise ValueError(op)


class App:
    def __init__(self, directory):
        self.directory = directory

    async def rpc(self, store, op, **data):
        try:
            return await call(self.directory, store, op, **data)
        except UNAVAILABLE:
            return dict(error="unavailable")

    async def positions(self, replicas):
        replies = await asyncio.gather(*(self.rpc(store, "position") for store in replicas))
        return {store: reply["lsn"] for store, reply in zip(replicas, replies) if "lsn" in reply}

    async def dispatch(self, request):
        if request["op"] == "ping":
            return {}
        leader = request["leader"]
        replicas = request["replicas"]
        user = request["user"]
        config = request["config"]
        if request["op"] == "write":
            reply = await self.rpc(leader, "write", user=user, name=request["name"])
            if "error" in reply or config["commit"] == "async":
                return reply
            deadline = time.monotonic() + ACK_TIMEOUT
            while time.monotonic() < deadline:
                positions = await self.positions(replicas)
                if max(positions.values(), default=0) >= reply["lsn"]:
                    return reply
                await asyncio.sleep(0.02)
            return dict(error="ack-timeout")

        route = config["route"]
        replica = replicas[request["turn"] % len(replicas)] if replicas else leader
        target = replica
        fallback = False
        floor = 0
        if route == "primary" or (route == "window" and
                time.monotonic() - request["saved_at"] < config["window_ms"] / 1000):
            target = leader
        elif route == "sticky" and replicas:
            target = replicas[user % len(replicas)]
        elif route in ("write-lsn", "seen-lsn", "bounded"):
            floor = request["seen"] if route == "seen-lsn" else request["written"]
            candidates = [replica] if route == "write-lsn" else replicas
            deadline = time.monotonic() + config["wait_ms"] / 1000
            while True:
                positions = await self.positions(candidates)
                eligible = [store for store in positions if positions[store] >= floor]
                if eligible:
                    target = replica if replica in eligible else max(eligible, key=positions.get)
                    break
                if time.monotonic() >= deadline:
                    if route == "bounded":
                        return dict(error="consistency-timeout", primary=False, fallback=False)
                    target = leader
                    fallback = True
                    break
                await asyncio.sleep(0.02)
        reply = await self.rpc(target, "read", user=user)
        if "lsn" in reply and reply["lsn"] < floor:
            reply = dict(error="consistency-timeout")
        return dict(reply, primary=target == leader, fallback=fallback)


async def main(directory, name):
    service = App(directory) if name in APPS else Store(directory, name)
    server = await serve(directory, name, service.dispatch)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main(Path(sys.argv[1]), sys.argv[2]))
