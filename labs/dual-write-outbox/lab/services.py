"""Order writer, append-only broker, polling relay and shipping projection."""
import asyncio
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import sys
import time

from lab.config import PUBLISH_TIMEOUT, RESTART_DELAY, SLOW_PUBLISH, crashes, every
from lab.wire import Disconnected, call, serve


def connect(path):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA journal_mode=WAL")
    return db


def rows(db, sql, args=()):
    return [dict(row) for row in db.execute(sql, args)]


TRACE_LIMIT = 6000


class Service:
    def __init__(self, directory, config):
        self.directory = directory
        self.config = config
        self.trigger = float("inf")
        self.notes = []
        self.dropped = 0

    def note(self, kind, event_id, **data):
        """Remember one step of one event for the flow recording. It never touches the lab's state."""
        if len(self.notes) < TRACE_LIMIT:
            self.notes.append([time.monotonic(), kind, event_id, data])
        else:
            self.dropped += 1

    async def trace(self):
        return dict(events=self.notes, dropped=self.dropped)

    async def dispatch(self, message):
        op = message.pop("op")
        if op == "arm":
            self.trigger = message["trigger"]
        elif op == "ready":
            return {"epoch": self.directory.name}
        else:
            return await getattr(self, op)(**message)
        return {"ok": True}

    async def send(self, target, op, **fields):
        return await call(self.directory, target, op, **fields)

    async def publish(self, event):
        self.note("publish", event["id"])
        try:
            accepted = await self.send("broker", "publish", event=event, timeout=PUBLISH_TIMEOUT)
        except (TimeoutError, Disconnected):
            self.note("published", event["id"], result="timeout")
            return False
        self.note("published", event["id"], result="ok" if accepted else "rejected")
        return accepted


class Broker(Service):
    def __init__(self, directory, config):
        super().__init__(directory, config)
        self.db = connect(directory / "broker.sqlite")
        self.db.executescript("""
            CREATE TABLE log (offset INTEGER PRIMARY KEY, event TEXT);
            CREATE TABLE subscriber (offset INTEGER NOT NULL);
            INSERT INTO subscriber VALUES (0);
        """)
        self.ambiguous = set()

    async def publish(self, event):
        if self.trigger <= time.monotonic() < self.trigger + self.config["outage"]:
            self.note("refused", event["id"])
            return False
        if event["fault"] and self.config["slow"]:
            await asyncio.sleep(SLOW_PUBLISH)
        with self.db:
            cursor = self.db.execute("INSERT INTO log(event) VALUES (?)", (json.dumps(event),))
        slow_reply = (event["fault"] and every(event["id"], self.config["ambiguous"])
                      and event["id"] not in self.ambiguous)
        self.note("stored", event["id"], offset=cursor.lastrowid, ambiguous=bool(slow_reply))
        if slow_reply:
            self.ambiguous.add(event["id"])
            await asyncio.sleep(PUBLISH_TIMEOUT + 0.1)
        return True

    async def next_event(self):
        row = self.db.execute("""
            SELECT offset, event FROM log
            WHERE offset > (SELECT offset FROM subscriber) ORDER BY offset LIMIT 1
        """).fetchone()
        return [row["offset"], json.loads(row["event"])] if row else None

    async def ack(self, offset):
        with self.db:
            changed = self.db.execute("UPDATE subscriber SET offset = ? WHERE offset = ?",
                                      (offset, offset - 1)).rowcount
        return bool(changed)

    async def snapshot(self):
        published = self.db.execute("SELECT COUNT(*) FROM log").fetchone()[0]
        acked = self.db.execute("SELECT offset FROM subscriber").fetchone()[0]
        return dict(published=published, acked=acked, ambiguous=len(self.ambiguous))


class Orders(Service):
    def __init__(self, directory, config):
        super().__init__(directory, config)
        self.db = connect(directory / "orders.sqlite")
        self.reader = connect(directory / "orders.sqlite")
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS orders (order_id INTEGER PRIMARY KEY, version INTEGER, status TEXT);
            CREATE TABLE IF NOT EXISTS outbox (id INTEGER PRIMARY KEY, event TEXT, sent INTEGER DEFAULT 0);
        """)
        self.writer = asyncio.Lock()
        self.tx_ms = 0
        self.tx_started = None
        self.fault_write_waits = []
        self.rollbacks = 0
        self.crashes = 0

    async def write(self, event):
        arrived = time.monotonic()
        self.note("place", event["id"], order=event["order_id"], version=event["version"])
        async with self.writer:
            if event["fault"]:
                self.fault_write_waits.append((time.monotonic() - arrived) * 1000)
            return await self.write_order(event)

    async def write_order(self, event):
        mode = self.config["mode"]
        fault = event["fault"]
        rollback = fault and every(event["id"], self.config["rollback"])
        if mode == "publish-first" and not await self.publish(event):
            return False

        self.db.execute("BEGIN IMMEDIATE")
        self.tx_started = time.monotonic()
        self.note("begin", event["id"])
        try:
            self.db.execute("""
                INSERT INTO orders VALUES (?, ?, ?)
                ON CONFLICT(order_id) DO UPDATE SET version=excluded.version, status=excluded.status
            """, (event["order_id"], event["version"], event["status"]))
            if mode == "outbox":
                self.db.execute("INSERT INTO outbox(id, event) VALUES (?, ?)",
                                (event["id"], json.dumps(event)))
            if mode == "inside":
                rollback = not await self.publish(event) or rollback
            if rollback:
                self.db.rollback()
                self.rollbacks += 1
                self.note("rollback", event["id"])
                return False
            self.db.commit()
            self.note("commit", event["id"], outbox=mode == "outbox")
        finally:
            if self.db.in_transaction:
                self.db.rollback()
            self.tx_ms = max(self.tx_ms, (time.monotonic() - self.tx_started) * 1000)
            self.tx_started = None

        if mode == "db-first":
            if fault and crashes(event["id"], self.config["order_crash"]):
                # Drop the response and abandon this request's remaining work.
                self.crashes += 1
                self.note("crash", event["id"])
                await asyncio.sleep(RESTART_DELAY)
                raise Disconnected("order crashed after commit")
            return await self.publish(event)
        return True

    async def snapshot(self):
        age = (time.monotonic() - self.tx_started) * 1000 if self.tx_started else 0
        return dict(orders=rows(self.reader, "SELECT * FROM orders"),
                    backlog=self.reader.execute("SELECT COUNT(*) FROM outbox WHERE sent=0").fetchone()[0],
                    tx_ms=round(max(age, self.tx_ms), 1), tx_open=self.tx_started is not None,
                    fault_write_waits=self.fault_write_waits,
                    rollbacks=self.rollbacks, order_crashes=self.crashes)


class Relay(Service):
    def __init__(self, directory, config):
        super().__init__(directory, config)
        self.crashed = set()

    async def snapshot(self):
        return dict(relay_crashes=len(self.crashed))

    async def run(self):
        lanes = 1 if self.config["ordering"] == "single" else 2
        async with asyncio.TaskGroup() as group:
            for lane in range(lanes):
                group.create_task(self.poll(lane, lanes))

    async def poll(self, lane, lanes):
        ordering = self.config["ordering"]
        # A lane owns an entire key in partitioned mode, one version parity in parallel mode.
        expr = "json_extract(event, '$.order_id')" if ordering == "partitioned" else "id"
        with closing(connect(self.directory / "orders.sqlite")) as db:
            db.execute("PRAGMA busy_timeout=0")
            while True:
                now = time.monotonic()
                if self.trigger <= now < self.trigger + self.config["relay_pause"]:
                    await asyncio.sleep(0.02)
                    continue
                row = db.execute(f"""
                    SELECT event FROM outbox WHERE sent=0 AND {expr} % ? = ?
                    ORDER BY id LIMIT 1
                """, (lanes, lane)).fetchone()
                if row is None:
                    await asyncio.sleep(0.02)
                    continue
                event = json.loads(row["event"])
                if event["fault"] and event["paired"] and event["version"] == 1:
                    await asyncio.sleep(0.22)
                # A fetch started before the pause may finish; recheck before publication.
                if self.trigger <= time.monotonic() < self.trigger + self.config["relay_pause"]:
                    continue
                self.note("poll", event["id"])
                if not await self.publish(event):
                    await asyncio.sleep(0.06)
                    continue
                if (event["fault"] and every(event["id"], self.config["relay_crash"])
                        and event["id"] not in self.crashed):
                    # Lose the in-flight work. The durable row remains eligible on restart.
                    self.crashed.add(event["id"])
                    self.note("relay_crash", event["id"])
                    await asyncio.sleep(RESTART_DELAY)
                    continue
                # Another process can hold the SQLite writer lock. Retry the mark, not the publish.
                while True:
                    try:
                        with db:
                            db.execute("UPDATE outbox SET sent=1 WHERE id=?", (event["id"],))
                        self.note("marked", event["id"])
                        break
                    except sqlite3.OperationalError as exc:
                        if exc.sqlite_errorcode & 255 != sqlite3.SQLITE_BUSY:
                            raise
                        await asyncio.sleep(0.02)


class Shipping(Service):
    def __init__(self, directory, config):
        super().__init__(directory, config)
        self.db = connect(directory / "shipping.sqlite")
        self.db.executescript("""
            CREATE TABLE projection (
                order_id INTEGER PRIMARY KEY, version INTEGER, status TEXT
            );
            CREATE TABLE shipments (id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL);
            CREATE TABLE processed_events (id INTEGER PRIMARY KEY);
            CREATE TABLE deliveries (
                event_id INTEGER, duplicate INTEGER, applied INTEGER, regressed INTEGER,
                stale INTEGER, lag_ms REAL
            );
        """)
        self.crashed = set()

    def apply(self, event):
        event_id, order_id, version = event["id"], event["order_id"], event["version"]
        with self.db:
            seen = self.db.execute("SELECT 1 FROM deliveries WHERE event_id=? LIMIT 1",
                                   (event_id,)).fetchone() is not None
            current = self.db.execute("SELECT version FROM projection WHERE order_id=?",
                                      (order_id,)).fetchone()
            regressed = current is not None and current["version"] > version
            apply = True
            if self.config["dedup"]:
                apply = bool(self.db.execute("INSERT OR IGNORE INTO processed_events VALUES (?)",
                                             (event_id,)).rowcount)
            stale = apply and regressed and self.config["version_check"]
            apply = apply and not stale
            if apply:
                self.db.execute("""
                    INSERT INTO projection VALUES (?, ?, ?)
                    ON CONFLICT(order_id) DO UPDATE SET version=excluded.version,
                        status=excluded.status
                """, (order_id, version, event["status"]))
                if event["status"] == "placed":
                    self.db.execute("INSERT INTO shipments(order_id) VALUES (?)", (order_id,))
            lag = (time.monotonic() - event["created"]) * 1000 if apply and not seen else None
            self.db.execute("INSERT INTO deliveries VALUES (?, ?, ?, ?, ?, ?)",
                            (event_id, seen, apply, apply and regressed, stale, lag))
        return seen, apply

    async def run(self):
        while True:
            delivery = await self.send("broker", "next_event")
            if delivery is None:
                await asyncio.sleep(0.02)
                continue
            offset, event = delivery
            self.note("recv", event["id"], offset=offset)
            seen, applied = self.apply(event)
            self.note("apply", event["id"], seen=bool(seen), applied=bool(applied))
            if (event["fault"] and every(event["id"], self.config["consumer_crash"])
                    and event["id"] not in self.crashed):
                # Projection transaction is durable. The offset is still unacknowledged.
                self.crashed.add(event["id"])
                self.note("consumer_crash", event["id"])
                await asyncio.sleep(RESTART_DELAY)
                continue
            if not await self.send("broker", "ack", offset=offset):
                raise RuntimeError(f"Broker rejected offset {offset}")
            self.note("ack", event["id"], offset=offset)

    async def snapshot(self):
        return dict(projection=rows(self.db, "SELECT * FROM projection"),
                    shipment_counts=rows(self.db, """
                        SELECT order_id, COUNT(*) AS count FROM shipments GROUP BY order_id
                    """),
                    deliveries=rows(self.db, "SELECT * FROM deliveries"),
                    consumer_crashes=len(self.crashed))


async def main(directory, name):
    config = json.loads((directory / "settings.json").read_text())
    constructors = dict(orders=Orders, broker=Broker, relay=Relay, shipping=Shipping)
    service = constructors[name](directory, config)
    server = await serve(directory, name, service.dispatch)
    async with server, asyncio.TaskGroup() as group:
        group.create_task(server.serve_forever())
        if hasattr(service, "run"):
            group.create_task(service.run())


if __name__ == "__main__":
    asyncio.run(main(Path(sys.argv[1]), sys.argv[2]))
