"""Five cache servers and a slow database. Run each one in its own process: `python services.py server3`."""
import asyncio
import json
import sys
import time

WORKERS, QUERY = 4, .133  # the database builds 30 pages a second
ANSWER = .028  # a cache server answers 35 people a second, one after another
QUEUE = 12  # the line in front of a server or the database; whoever comes later gets an error


async def call(name, message):
    reader, writer = await asyncio.open_unix_connection(f"{name}.sock")
    try:
        writer.write(json.dumps(message).encode() + b"\n")
        await writer.drain()
        return json.loads(await reader.readline())
    finally:
        writer.close()


class Line:
    """A bounded line in front of a few workers. `log` keeps when each request came, started and finished."""

    def __init__(self, workers, pause):
        self.free, self.pause = workers, pause
        self.waiting = asyncio.Queue()
        self.log = []

    async def serve(self, page):
        entry = [page, time.monotonic(), None, None]
        self.log.append(entry)
        if self.free:
            self.free -= 1
        elif self.waiting.qsize() == QUEUE:
            return False
        else:
            turn = asyncio.get_running_loop().create_future()
            self.waiting.put_nowait(turn)
            await turn
        entry[2] = time.monotonic()
        await asyncio.sleep(self.pause)
        entry[3] = time.monotonic()
        if self.waiting.empty():
            self.free += 1
        else:
            self.waiting.get_nowait().set_result(None)
        return True


class Database:
    def __init__(self):
        self.reset()

    def reset(self, _=None):
        self.line = Line(WORKERS, QUERY)

    async def read(self, page):
        return {"page": page} if await self.line.serve(page) else {"error": "database"}


class Server:
    def __init__(self):
        self.reset([])

    def reset(self, pages):
        self.line = Line(1, ANSWER)
        self.copies = {page: page for page in pages}
        self.asked = {}

    async def read(self, page):
        if not await self.line.serve(page):
            return {"error": "server"}
        if page in self.copies:
            return {"page": self.copies[page], "copy": True}
        # Several people may want a page that is on its way: the server asks the database once.
        if page not in self.asked:
            self.asked[page] = asyncio.create_task(self.fetch(page))
        return await self.asked[page]

    async def fetch(self, page):
        reply = await call("db", {"op": "read", "page": page})
        if "page" in reply:
            self.copies[page] = reply["page"]
        del self.asked[page]
        return reply


async def main(name):
    service = Database() if name == "db" else Server()

    async def handle(reader, writer):
        request = json.loads(await reader.readline())
        if request["op"] == "read":
            reply = await service.read(request["page"])
        else:
            reply = service.line.log if request["op"] == "log" else service.reset(request["pages"])
        writer.write(json.dumps(reply).encode() + b"\n")
        writer.close()

    async with await asyncio.start_unix_server(handle, f"{name}.sock") as server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1]))
