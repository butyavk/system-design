"""A small chat server for the web lab: one sender, one friend, a SQLite log. Every line on a socket is one JSON message."""
import asyncio
import json
import sqlite3
import time

SCHEMA = """
CREATE TABLE log (
    row INTEGER PRIMARY KEY,
    text TEXT NOT NULL,
    number INTEGER UNIQUE
);
"""


class Server:
    def __init__(self):
        self.database = sqlite3.connect(":memory:")
        self.database.execute(SCHEMA)
        self.friend = None
        self.events = []

    def note(self, kind, row):
        self.events.append((time.monotonic_ns(), kind, row))

    def save(self, text, number):
        """Without a number SQLite sees NULL, and NULLs never conflict: every request becomes a new row."""
        with self.database:
            insert = self.database.execute(
                "INSERT INTO log (text, number) VALUES (?, ?) ON CONFLICT (number) DO NOTHING", (text, number))
        if insert.rowcount == 1:
            return insert.lastrowid, True
        return self.database.execute("SELECT row FROM log WHERE number = ?", (number,)).fetchone()[0], False

    def receive(self, packet, client):
        kind = packet["type"]
        if kind == "send":
            row, new = self.save(packet["text"], packet.get("number"))
            self.note("save" if new else "known", row)
            if new and self.friend:
                write(self.friend, type="message", row=row, text=packet["text"])
            elif new:
                self.note("nobody", row)
            write(client, type="saved", row=row)
        elif kind == "listen":
            self.friend = client
        elif kind == "missed":
            for row, text in self.database.execute("SELECT row, text FROM log WHERE row > ? ORDER BY row", (packet["after"],)).fetchall():
                write(client, type="message", row=row, text=text, late=True)
        elif kind == "report":
            log = self.database.execute("SELECT row, text, number FROM log ORDER BY row").fetchall()
            write(client, log=log, events=self.events)

    async def serve(self, reader, writer):
        try:
            async for line in reader:
                self.receive(json.loads(line), writer)
        finally:
            if self.friend is writer:
                self.friend = None
            writer.close()


def write(writer, **packet):
    writer.write(json.dumps(packet, ensure_ascii=False).encode() + b"\n")


async def main():
    server = await asyncio.start_server(Server().serve, "127.0.0.1", 0)
    print(server.sockets[0].getsockname()[1], flush=True)
    await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main())
