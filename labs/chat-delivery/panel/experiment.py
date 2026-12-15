"""Run the chat presets against a fresh SQLite log and modeled devices."""
from contextlib import closing
from dataclasses import dataclass, field
import sqlite3


SCHEMA = """
CREATE TABLE messages (
    seq INTEGER PRIMARY KEY,
    client_id TEXT NOT NULL,
    idempotency_key TEXT UNIQUE
);
"""
PRESETS = ("duplicate", "dedup", "live-only", "catch-up")
PRIMARY_DEVICE = "phone"
TRACE_DEVICES = (PRIMARY_DEVICE, "laptop", "tablet")


@dataclass
class Device:
    online: bool = True
    delivered: list[int] = field(default_factory=list)

    def signal(self, seq):
        if not self.online:
            return "missed-signal"
        if seq in self.delivered:
            return "ignore-signal"
        self.delivered.append(seq)
        return "deliver"

    def catch_up(self, rows):
        replayed = []
        for (seq,) in rows:
            if seq not in self.delivered:
                self.delivered.append(seq)
                replayed.append(seq)
        return replayed


class Experiment:
    def __init__(self, database, dedup, devices):
        self.database = database
        self.dedup = dedup
        self.devices = {name: Device() for name in devices}
        self.sender = {}
        self.attempts = 0

    def record(self, event, *, observations=None, **details):
        rows = self.database.execute("SELECT seq, client_id FROM messages ORDER BY seq").fetchall()
        messages = dict(rows)
        primary = self.devices[PRIMARY_DEVICE]
        visible = set(primary.delivered)
        return {
            "event": event,
            **details,
            "online": primary.online,
            "sender": dict(self.sender),
            "stored": [{"seq": seq, "id": client_id} for seq, client_id in rows],
            "delivered": [{"seq": seq, "id": messages[seq]} for seq in primary.delivered],
            "attempts": self.attempts,
            "duplicates": len(primary.delivered) - len({messages[seq] for seq in primary.delivered}),
            "missing": sorted(set(messages) - visible),
        }, observations

    def send(self, client_id, *, ack=True, signal=True):
        retry = client_id in self.sender
        self.attempts += 1
        self.sender[client_id] = None
        yield self.record("retry" if retry else "send", id=client_id)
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
        yield self.record("commit" if inserted else "reuse", id=client_id, seq=seq)
        if inserted and signal:
            yield self.signal(seq)
        if ack:
            self.sender[client_id] = seq
        yield self.record("ack" if ack else "ack-lost", id=client_id, seq=seq)
        return seq

    def signal(self, seq):
        outcomes = {name: device.signal(seq) for name, device in self.devices.items()}
        return self.record(outcomes[PRIMARY_DEVICE], seq=seq, observations=outcomes)

    def set_online(self, online):
        for device in self.devices.values():
            device.online = online
        return self.record("reconnect" if online else "disconnect")

    def catch_up(self, cursors):
        replayed = {}
        for name, cursor in cursors.items():
            rows = self.database.execute("SELECT seq FROM messages WHERE seq > ? ORDER BY seq", (cursor,))
            replayed[name] = self.devices[name].catch_up(rows)
        return self.record("read-history", cursor=cursors[PRIMARY_DEVICE],
                           replayed=replayed[PRIMARY_DEVICE], observations=replayed)


def experiment_steps(preset, devices=TRACE_DEVICES):
    with closing(sqlite3.connect(":memory:")) as database:
        database.execute(SCHEMA)
        experiment = Experiment(database, dedup=preset != "duplicate", devices=devices)
        yield experiment.record("start")
        if preset in ("duplicate", "dedup"):
            yield from experiment.send("A", ack=False)
            yield from experiment.send("A")
        else:
            yield from experiment.send("A")
            cursors = {name: device.delivered[-1] for name, device in experiment.devices.items()}
            yield experiment.set_online(False)
            yield from experiment.send("B")
            yield from experiment.send("C")
            yield experiment.set_online(True)
            seq = yield from experiment.send("D", signal=False)
            if preset == "catch-up":
                # The live notification arrives after the history read has returned the same row.
                yield experiment.catch_up(cursors)
            yield experiment.signal(seq)


def run_experiment(preset):
    return [frame for frame, _ in experiment_steps(preset, devices=(PRIMARY_DEVICE,))]
