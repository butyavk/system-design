"""A burst of purchases against one WAL database, with one connection per worker."""
import sqlite3
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Barrier, Lock

CAPACITY, BUYERS, APPS = 20, 60, 4
TTL_MS, PAY_MS, ABANDON_EVERY = 2000, 300, 4
SERVICE_MS, WRITE_MS, RESERVE_MS = 100, 6, 40


class Sale:
    def __init__(self, name, ttl=True, apps=APPS):
        self.name = name
        self.apps = apps
        self.ttl = ttl and name == "hold"
        self.lock = Lock()
        self.events = {i: [] for i in range(1, BUYERS + 1)}
        self.samples = []
        self.waiting = set()
        self.released = 0
        self.start = time.monotonic()

    def now(self):
        return round((time.monotonic() - self.start) * 1000)

    def event(self, i, kind, at="db", **extra):
        with self.lock:
            self.events[i].append(dict(t=self.now(), type=kind, at=at, **extra))
            if kind == "busy":
                self.waiting.add(i)
            elif kind == "acquired":
                self.waiting.remove(i)

    def begin(self, db, i):
        started = self.now()
        try:
            db.execute("BEGIN IMMEDIATE")
        except sqlite3.OperationalError as exc:
            if exc.sqlite_errorcode & 255 != sqlite3.SQLITE_BUSY:
                raise
            self.event(i, "busy")
            db.execute("PRAGMA busy_timeout=5000")
            db.execute("BEGIN IMMEDIATE")
            db.execute("PRAGMA busy_timeout=0")
            self.event(i, "acquired", data={"ms": self.now() - started})

    def finish(self, i, result):
        self.event(i, result, to="apps")
        self.event(i, "reply", "apps", to="buyers", end=True)

    def buy(self, db, i):
        if self.name in ("read", "recheck"):
            sold = db.execute("SELECT sold FROM concert").fetchone()[0]
            self.event(i, "read", data={"value": sold})
            # Processing outside the write transaction widens the race window.
            time.sleep(SERVICE_MS / 1000)
            if self.name == "recheck":
                sold = db.execute("SELECT sold FROM concert").fetchone()[0]
                self.event(i, "read", data={"value": sold})
            if sold >= CAPACITY:
                self.finish(i, "full")
                return
            self.begin(db, i)
            db.execute("UPDATE concert SET sold=?", (sold + 1,))
        else:
            time.sleep(SERVICE_MS / 1000)
            self.begin(db, i)
            if not db.execute("UPDATE concert SET sold=sold+1 WHERE sold<?", (CAPACITY,)).rowcount:
                db.commit()
                self.finish(i, "full")
                return
        db.execute("INSERT INTO tickets VALUES (?)", (i,))
        time.sleep(WRITE_MS / 1000)
        db.commit()
        self.finish(i, "sold")

    def reserve(self, db, i, retry=False):
        self.begin(db, i)
        occupied = db.execute("SELECT sold + (SELECT count(*) FROM holds) FROM concert").fetchone()[0]
        if occupied >= CAPACITY:
            db.commit()
            if retry:
                self.finish(i, "full")
            else:
                self.event(i, "queued", to="apps")
            return False
        abandon = not retry and (occupied + 1) % ABANDON_EVERY == 0
        db.execute("INSERT INTO holds VALUES (?,?,?)",
                   (i, self.now() + TTL_MS if self.ttl else None, abandon))
        db.commit()
        self.event(i, "reserved", to="apps")
        if abandon:
            self.event(i, "left", "apps", to="buyers", end=True)
        return True

    def pay(self, db, i):
        self.event(i, "pay", "apps", to="db")
        self.begin(db, i)
        if db.execute("DELETE FROM holds WHERE buyer=? AND (expires IS NULL OR expires>?)",
                      (i, self.now())).rowcount:
            db.execute("UPDATE concert SET sold=sold+1")
            db.execute("INSERT INTO tickets VALUES (?)", (i,))
            result = "sold"
        else:
            result = "full"
        db.commit()
        self.finish(i, result)

    def worker(self, path, replica, gate):
        with closing(sqlite3.connect(path, isolation_level=None)) as db:
            db.execute("SELECT sold FROM concert").fetchone()
            db.execute("PRAGMA busy_timeout=0")
            gate.wait()
            queue = []
            for i in range(replica, BUYERS + 1, self.apps):
                self.event(i, "check", "apps", to="db")
                if self.name != "hold":
                    self.buy(db, i)
                else:
                    time.sleep(RESERVE_MS / 1000)
                    if not self.reserve(db, i):
                        queue.append(i)
            if self.name != "hold":
                return
            gate.wait()
            time.sleep(PAY_MS / 1000)
            for (i,) in db.execute("SELECT buyer FROM holds WHERE NOT abandoned AND (buyer-1)%?=?",
                                   (self.apps, replica - 1)).fetchall():
                self.pay(db, i)
            gate.wait()
            if replica == 1:
                deadline = db.execute("SELECT max(expires) FROM holds").fetchone()[0]
                time.sleep(max(0, (deadline - self.now()) / 1000) if deadline else TTL_MS / 1000)
                with self.lock:
                    self.released = db.execute("DELETE FROM holds WHERE expires<=?", (self.now(),)).rowcount
                time.sleep(.25)
            gate.wait()
            reserved = []
            for i in queue:
                self.event(i, "retry", "apps", to="db")
                if self.reserve(db, i, retry=True):
                    reserved.append(i)
            time.sleep(PAY_MS / 1000)
            for i in reserved:
                self.pay(db, i)

    def sample(self, db):
        with self.lock:
            sold, counter, holds, stuck = db.execute("""
                SELECT (SELECT count(*) FROM tickets), sold, (SELECT count(*) FROM holds),
                       (SELECT count(*) FROM holds WHERE abandoned) FROM concert
            """).fetchone()
            finished = [i for i, events in self.events.items() if events[-1].get("end")]
            refused = sum(self.events[i][-2]["type"] == "full" for i in finished)
            active = {(i-1) % self.apps + 1 for i, events in self.events.items()
                      if len(events) > 1 and not events[-1].get("end")}
            operations = [event for trace in self.events.values() for event in trace]
            outgoing = sum(e.get("to") == "db" for e in operations)
            incoming = sum(e["at"] == "db" and e.get("to") == "apps" for e in operations)
            self.samples.append(dict(t=self.now(), sold=sold, counter=counter, holds=holds, stuck=stuck,
                                     released=self.released, waiting=len(self.waiting), refused=refused, done=len(finished),
                                     active=active, outgoing=outgoing, incoming=incoming))

    def run(self):
        with tempfile.TemporaryDirectory(prefix="ticket-sale-") as tmp, closing(
                sqlite3.connect(Path(tmp) / "sale.db", isolation_level=None)) as db:
            db.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE concert(sold INTEGER);
                INSERT INTO concert VALUES(0);
                CREATE TABLE tickets(buyer INTEGER PRIMARY KEY);
                CREATE TABLE holds(buyer INTEGER PRIMARY KEY, expires INTEGER, abandoned INTEGER);
            """)
            self.start = time.monotonic()
            for i in self.events:
                self.event(i, "send", "buyers", to="apps", via=f"app-{(i-1)%self.apps+1}")
            self.sample(db)
            gate = Barrier(self.apps, timeout=10)
            with ThreadPoolExecutor(self.apps) as pool:
                jobs = [pool.submit(self.worker, Path(tmp) / "sale.db", n, gate) for n in range(1, self.apps+1)]
                while not all(job.done() for job in jobs):
                    time.sleep(.05)
                    self.sample(db)
                for job in jobs:
                    job.result()
            self.sample(db)
