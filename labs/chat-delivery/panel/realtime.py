"""One isolated, ephemeral messenger per browser page. One socket per device."""
import asyncio
import json
import re
import sqlite3
from urllib.parse import urlsplit

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

router = APIRouter()
DEVICES = ("alice", "phone", "laptop", "vera")
CHATS = {"direct": ("phone", "laptop"), "group": ("phone", "laptop", "vera"), "pair": ("vera",)}
LIMIT = 100
sessions = {}


class Gateway:
    """Logical gateway. Only its own writer task writes to each socket."""

    def __init__(self, number):
        self.number = number
        self.connections = {}

    def push(self, device, packet):
        outbox = self.connections.get(device)
        if outbox is not None:
            outbox.put_nowait(packet)


class Session:
    def __init__(self, gateways, shards):
        self.nodes = [Gateway(i + 1) for i in range(gateways)]
        self.directory = {device: self.nodes[i % gateways] for i, device in enumerate(DEVICES)}
        self.stores = [sqlite3.connect(":memory:", isolation_level=None) for _ in range(shards)]
        for store in self.stores:
            store.execute("""CREATE TABLE history (
                chat TEXT, seq INTEGER, cid TEXT, body TEXT,
                PRIMARY KEY(chat,seq), UNIQUE(chat,cid))""")
        self.counts = [0] * shards
        self.acks = {}
        self.routes = 0

    def shard(self, chat):
        return tuple(CHATS).index(chat) % len(self.stores)

    def online(self, device):
        return device in self.directory[device].connections

    def report(self, **packet):
        self.directory["alice"].push("alice", packet)

    def presence(self):
        self.report(kind="presence", nodes={k: n.number for k, n in self.directory.items()},
                    online=[d for d in DEVICES if self.online(d)])

    def route(self, device, chat, seq, body, replay=False):
        # Cross-node sends use the directory. A successful write isn't an ACK.
        target = self.directory[device]
        if not self.online(device):
            self.report(kind="offline", chat=chat, seq=seq, device=device)
            return
        if target != self.directory["alice"] and not replay:
            self.routes += 1
        self.report(kind="sync" if replay else "route", chat=chat, seq=seq,
                    device=device, routes=self.routes)
        target.push(device, dict(kind="message", chat=chat, seq=seq, body=body))

    def reconnect(self, device):
        for chat, members in CHATS.items():
            if device not in members:
                continue
            store = self.stores[self.shard(chat)]
            for seq, body in store.execute("SELECT seq,body FROM history WHERE chat=? ORDER BY seq", (chat,)):
                if (chat, seq, device) not in self.acks:
                    self.route(device, chat, seq, body, replay=True)

    def publish(self, chat, cid, body):
        shard = self.shard(chat)
        store = self.stores[shard]
        old = store.execute("SELECT seq FROM history WHERE chat=? AND cid=?", (chat, cid)).fetchone()
        if old:
            self.report(kind="duplicate", chat=chat, seq=old[0])
            return
        if sum(self.counts) >= LIMIT:
            self.report(kind="limit")
            return
        # No await between sequence allocation and commit on the one event loop.
        seq = store.execute("SELECT count(*)+1 FROM history WHERE chat=?", (chat,)).fetchone()[0]
        store.execute("INSERT INTO history VALUES (?,?,?,?)", (chat, seq, cid, body))
        self.counts[shard] += 1
        self.report(kind="stored", chat=chat, seq=seq, cid=cid, shard=shard + 1, body=body,
                    counts=self.counts.copy(), members=CHATS[chat])
        for device in CHATS[chat]:
            self.route(device, chat, seq, body)

    def receive(self, device, packet):
        chat, kind = packet.get("chat"), packet.get("kind")
        if not isinstance(chat, str) or chat not in CHATS:
            return
        if device == "alice" and kind == "send":
            cid, body = packet.get("cid"), packet.get("body")
            if (isinstance(cid, str) and 0 < len(cid) <= 64 and isinstance(body, str)
                    and 0 < len(body.strip()) <= 160):
                self.publish(chat, cid, body)
            return
        seq = packet.get("seq")
        if device not in CHATS[chat] or type(seq) is not int or not 1 <= seq <= LIMIT:
            return
        key = chat, seq, device
        previous = self.acks.get(key)
        if kind == "delivered" and previous is None:
            store = self.stores[self.shard(chat)]
            if not store.execute("SELECT 1 FROM history WHERE chat=? AND seq=?", (chat, seq)).fetchone():
                return
        elif not (kind == "read" and previous == "delivered"):
            return
        self.acks[key] = kind
        self.report(kind=kind, chat=chat, seq=seq, device=device)


async def write(socket, outbox):
    while True:
        await socket.send_json(await outbox.get())


@router.websocket("/ws/{room}/{device}")
async def connect(socket: WebSocket, room: str, device: str, gateways: int = 2, shards: int = 2):
    origin = socket.headers.get("origin")
    if (not re.fullmatch("[a-f0-9]{32}", room) or device not in DEVICES
            or not 1 <= gateways <= 4 or not 1 <= shards <= 3
            or (origin and urlsplit(origin).netloc != socket.headers.get("host"))):
        await socket.close(code=1008)
        return
    await socket.accept()
    if room not in sessions:
        sessions[room] = Session(gateways, shards)
    session = sessions[room]
    node = session.directory[device]
    if (session.online(device) or len(session.nodes) != gateways or len(session.stores) != shards):
        await socket.close(code=1008)
        return
    outbox = asyncio.Queue()
    node.connections[device] = outbox
    writer = asyncio.create_task(write(socket, outbox))
    try:
        session.presence()
        session.reconnect(device)
        while True:
            raw = await socket.receive_text()
            if len(raw) > 2048:
                await socket.close(code=1009)
                break
            packet = json.loads(raw)
            if isinstance(packet, dict):
                session.receive(device, packet)
    except (WebSocketDisconnect, ValueError):
        pass
    finally:
        writer.cancel()
        del node.connections[device]
        session.presence()
        if not any(n.connections for n in session.nodes):
            del sessions[room]
            for store in session.stores:
                store.close()
        await asyncio.gather(writer, return_exceptions=True)
