"""Deterministic chat experiment. Each run has an independent SQLite log."""
from contextlib import closing
import sqlite3


SCHEMA = """
CREATE TABLE messages (
    seq INTEGER PRIMARY KEY,
    client_id TEXT NOT NULL,
    idempotency_key TEXT UNIQUE
);
"""


class Experiment:
    def __init__(self, database, dedup):
        self.database = database
        self.dedup = dedup
        self.online = True
        self.delivered = []
        self.sender = {}
        self.timeline = []
        self.attempts = 0

    def record(self, event, **details):
        rows = self.database.execute("SELECT seq, client_id FROM messages ORDER BY seq").fetchall()
        messages = dict(rows)
        visible = set(self.delivered)
        self.timeline.append({
            "event": event,
            **details,
            "online": self.online,
            "sender": dict(self.sender),
            "stored": [{"seq": seq, "id": client_id} for seq, client_id in rows],
            "delivered": [{"seq": seq, "id": messages[seq]} for seq in self.delivered],
            "attempts": self.attempts,
            "duplicates": len(self.delivered) - len({messages[seq] for seq in self.delivered}),
            "missing": sorted(set(messages) - visible),
        })

    def send(self, client_id, *, ack=True, signal=True):
        retry = client_id in self.sender
        self.attempts += 1
        self.sender[client_id] = None
        self.record("retry" if retry else "send", id=client_id)
        key = client_id if self.dedup else None
        with self.database:
            insert = self.database.execute(
                "INSERT INTO messages (client_id, idempotency_key) VALUES (?, ?) "
                "ON CONFLICT (idempotency_key) DO NOTHING",
                (client_id, key),
            )
            inserted = insert.rowcount == 1
            seq = insert.lastrowid if inserted else self.database.execute(
                "SELECT seq FROM messages WHERE idempotency_key = ?", (key,),
            ).fetchone()[0]
        self.record("commit" if inserted else "reuse", id=client_id, seq=seq)
        if inserted and signal:
            self.signal(seq)
        if ack:
            self.sender[client_id] = seq
        self.record("ack" if ack else "ack-lost", id=client_id, seq=seq)
        return seq

    def signal(self, seq):
        if not self.online:
            self.record("missed-signal", seq=seq)
        elif seq in self.delivered:
            self.record("ignore-signal", seq=seq)
        else:
            self.delivered.append(seq)
            self.record("deliver", seq=seq)

    def set_online(self, online):
        self.online = online
        self.record("reconnect" if online else "disconnect")

    def catch_up(self, cursor):
        rows = self.database.execute("SELECT seq FROM messages WHERE seq > ? ORDER BY seq", (cursor,))
        replayed = []
        for (seq,) in rows:
            if seq not in self.delivered:
                self.delivered.append(seq)
                replayed.append(seq)
        self.record("read-history", cursor=cursor, replayed=replayed)


def run_experiment(preset):
    with closing(sqlite3.connect(":memory:")) as database:
        database.execute(SCHEMA)
        experiment = Experiment(database, dedup=preset != "duplicate")
        experiment.record("start")
        if preset in ("duplicate", "dedup"):
            experiment.send("A", ack=False)
            experiment.send("A")
        else:
            experiment.send("A")
            cursor = experiment.delivered[-1]
            experiment.set_online(False)
            experiment.send("B")
            experiment.send("C")
            experiment.set_online(True)
            seq = experiment.send("D", signal=False)
            if preset == "catch-up":
                # The live notification arrives after the history read has returned the same row.
                experiment.catch_up(cursor)
            experiment.signal(seq)
        return experiment.timeline
