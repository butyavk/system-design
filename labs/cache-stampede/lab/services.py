"""The cache, database and app instances. Run each service in its own process."""
import asyncio
import random
import sys
import time
from collections import Counter

from lab import config as c, policy, wire


class Service:
    def __init__(self):
        self.epoch = 0

    async def dispatch(self, request):
        epoch, op = request["epoch"], request["op"]
        if op == "reset" and epoch > self.epoch:
            self.epoch = epoch
            self.reset(request)
            return {"epoch": epoch}
        if epoch != self.epoch:
            return {"status": "old"}
        return await self.handle(op, request)


class Cache(Service):
    def reset(self, request):
        self.entries = {}
        self.leases = {}
        self.version = 0
        self.token = 0
        self.observed = 0
        self.observe = request.get("flow", False)

    def put(self, key, item):
        self.version += 1
        self.entries[key] = dict(item, version=self.version)

    def get(self, key, now):
        item = self.entries.get(key)
        if item and item["hard"] <= now:
            del self.entries[key]
            return None
        return item

    async def handle(self, op, r):
        # No await here: a cache command is atomic in the cache process.
        now = time.monotonic()
        if op == "flush":
            self.entries.clear()
            self.leases.clear()
            return {"ok": True}
        if op == "seed":
            rng = random.Random(12)
            cfg, trigger, at = r["cfg"], r["trigger"], r["at"]
            for key in range(c.KEYS):
                soft = at + 100
                if trigger == "wave":
                    soft = at + rng.uniform(-1, 1) * c.LEAD * cfg["jitter"] / 100
                if trigger == "hot" and key == 0 and cfg["xfetch"]:
                    soft = at
                self.put(key, policy.entry(now, soft - now, c.query_time(key), cfg["swr"], key))
            return {"ok": True}
        if op == "flow":
            hot = self.entries.get(0)
            return dict(commands=self.observed, hot_ready=int(bool(hot and hot["soft"] > now)),
                        hot_lease=int(self.leases.get(0, (None, 0))[1] > now))
        if self.observe and op != "expire":
            self.observed += 1
        key = r["key"]
        item = self.get(key, now)
        if op == "get":
            return {"item": item}
        if op == "del":
            self.entries.pop(key, None)
            return {"ok": True}
        if op == "expire":
            if item:
                self.put(key, policy.entry(now, 0, item["delta"], r["swr"], item["value"]))
            return {"ok": True}
        token, until = self.leases.get(key, (None, 0))
        if op == "add":
            version = item["version"] if item else None
            if until > now or version != r["version"]:
                return {"token": None}
            self.token += 1
            self.leases[key] = self.token, now + c.LEASE_FOR
            return {"token": self.token}
        if op == "release":
            if token == r["token"]:
                self.leases.pop(key, None)
            return {"ok": True}
        if op == "set":
            if r["token"] is not None and (token != r["token"] or until <= now):
                return {"ok": False}
            self.put(key, r["item"])
            return {"ok": True}
        raise ValueError(op)


class Database(Service):
    def __init__(self):
        super().__init__()
        self.workers = []

    def reset(self, request):
        for worker in self.workers:
            worker.cancel()
        if self.workers:
            while not self.queue.empty():
                self.queue.get_nowait()[0].set_result({"status": "old"})
        self.queue = asyncio.Queue(c.QUEUE)
        self.busy = 0
        self.rows = {}
        self.hot = Counter()
        self.flow_counts = Counter()
        self.observe = request.get("flow", False)
        self.paths = {}
        self.at = request["at"]
        self.workers = [asyncio.create_task(self.work(self.epoch)) for _ in range(c.WORKERS)]

    def row(self):
        second = int((time.monotonic() - self.at) // 1)
        for old in tuple(self.rows):
            if old < second - 60:
                del self.rows[old]
        row = self.rows.setdefault(second, Counter())
        # Reads and queued jobs can span a second boundary. Include the work
        # already in progress before the next completion frees a worker.
        row["concurrent"] = max(row["concurrent"], self.busy)
        row["queue"] = max(row["queue"], self.queue.qsize() - (c.WORKERS - self.busy))
        return row

    async def work(self, epoch):
        while True:
            result, key, path = await self.queue.get()
            if path is not None:
                path.append([time.monotonic(), "working"])
            self.busy += 1
            self.row()
            try:
                await asyncio.sleep(c.query_time(key))
                self.row()["done"] += 1
                if key == 0:
                    self.hot["done"] += 1
                if self.observe:
                    self.flow_counts["done"] += 1
                    if key == 0:
                        self.flow_counts["hot_done"] += 1
                if path is not None:
                    path.append([time.monotonic(), "done"])
                result.set_result({"status": "ok", "value": key})
            except asyncio.CancelledError:
                if not result.done():
                    result.set_result({"status": "old"})
                raise
            finally:
                if epoch == self.epoch:
                    self.busy -= 1

    async def handle(self, op, r):
        if op == "paths":
            return self.paths
        if op == "stats":
            if self.busy:
                self.row()
            return {"rows": self.rows, "hot": self.hot}
        if op == "flow":
            return dict(self.flow_counts, busy=self.busy, queue=self.queue.qsize(),
                        hot_attempts=self.hot["attempts"])
        if r["sent"] < self.epoch:
            return {"status": "old"}
        row = self.row()
        row["attempts"] += 1
        if self.observe:
            self.flow_counts["attempts"] += 1
        if r["key"] == 0:
            self.hot["attempts"] += 1
            row["popular"] += 1
            row["phone_" + r["caller"]] += 1
            if r["leased"]:
                row["lease_" + r["caller"]] += 1
        if r["early"]:
            row["early"] += 1
        path = None
        if "tid" in r:
            path = self.paths.setdefault(r["tid"], [])
            path.append([time.monotonic(), "refused" if self.queue.full() else "admitted",
                         self.busy, self.queue.qsize()])
        if self.queue.full():
            row["rejected"] += 1
            if self.observe:
                self.flow_counts["rejected"] += 1
            return {"status": "db_reject"}
        row["admitted"] += 1
        if r["key"] == 0:
            self.hot["admitted"] += 1
        result = asyncio.get_running_loop().create_future()
        self.queue.put_nowait((result, r["key"], path))
        row["queue"] = max(row["queue"], max(0, self.queue.qsize() - (c.WORKERS - self.busy)))
        # The real queue remains bounded; the app can time out while admitted work continues.
        return await result


def mark(r, event):
    if "steps" in r:
        r["steps"].append([time.monotonic(), event])


class App(Service):
    def __init__(self, name):
        super().__init__()
        self.tasks = set()
        self.name = name

    def reset(self, request):
        for task in self.tasks:
            task.cancel()
        self.active = {}
        self.paths = {}
        self.loads = 0
        self.rng = random.Random(self.name)

    def task(self, coro):
        task = asyncio.create_task(coro)
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)
        return task

    async def cache(self, r, op, **kwargs):
        return await wire.call("cache", dict(op=op, epoch=r["epoch"], key=r["key"], **kwargs))

    async def load(self, r, early, token):
        cfg = r["cfg"]
        try:
            if r["epoch"] != self.epoch:
                return {"status": "old"}
            if cfg["limit"] and self.loads >= cfg["limit"]:
                return {"status": "shed"}
            self.loads += 1
            try:
                start = time.monotonic()
                mark(r, "query")
                reply = await wire.call("db", dict(r, op="query", early=early, caller=self.name,
                                                   leased=token is not None), c.load_timeout(r["key"]))
                if reply["status"] == "ok":
                    now = time.monotonic()
                    await self.cache(r, "set", item=policy.refreshed(now, now - start, cfg, reply["value"]), token=token)
                    mark(r, "filled")
                return reply
            except TimeoutError:
                return {"status": "timeout"}
            finally:
                if r["epoch"] == self.epoch:
                    self.loads -= 1
        finally:
            if token is not None and r["epoch"] == self.epoch:
                await self.cache(r, "release", token=token)

    async def refresh(self, r, item, kind):
        try:
            cfg = r["cfg"]
            token = None
            if cfg["lease"] or kind == "stale":
                until = time.monotonic() + c.load_timeout(r["key"])
                while True:
                    if r["epoch"] != self.epoch:
                        return {"status": "old"}
                    lease = await self.cache(r, "add", version=item["version"] if item else None)
                    token = lease.get("token")
                    if token is not None:
                        mark(r, "lease")
                        break
                    if kind != "miss":
                        return {"status": "hit"}
                    # Another loader has the lease. Poll for its value, with a bounded wait.
                    if time.monotonic() >= until:
                        return {"status": "timeout"}
                    if "steps" in r and r["steps"][-1][1] != "wait":
                        mark(r, "wait")
                    await asyncio.sleep(0.010)
                    item = (await self.cache(r, "get")).get("item")
                    if item and item["soft"] > time.monotonic():
                        mark(r, "shared")
                        return {"status": "ok", "value": item["value"], "from_lease": True}
            return await self.load(r, kind == "early", token)
        except (OSError, ValueError, TimeoutError):
            return {"status": "unavailable"}

    async def handle(self, op, r):
        if op == "paths":
            return self.paths
        if "tid" not in r:
            return await self.read(r)
        r["steps"] = []
        if r.get("keep"):
            # A background refresh outlives the reply, so its steps are collected after the run.
            self.paths[r["tid"]] = r["steps"]
        reply = await self.read(r)
        return dict(reply, steps=r["steps"])

    async def read(self, r):
        mark(r, "lookup")
        if r["sent"] < self.epoch:
            return {"status": "old"}
        try:
            item = (await self.cache(r, "get")).get("item")
        except (OSError, ValueError, TimeoutError):
            return {"status": "unavailable"}
        if r["epoch"] != self.epoch:
            return {"status": "old"}
        key, cfg, now = r["key"], r["cfg"], time.monotonic()
        if item and now < item["soft"]:
            if not cfg["xfetch"] or not policy.early(now, item, cfg["beta"], self.rng):
                mark(r, "hit")
                return {"status": "hit", "value": item["value"]}
            kind = "early"
        elif item and cfg["swr"] and now < item["hard"]:
            kind = "stale"
        else:
            kind = "miss"
            mark(r, "miss")
        coalesce = cfg["single"] or kind == "stale"
        job = self.active.get(key) if coalesce else None
        if job is None:
            job = self.task(self.refresh(r, item, kind))
            if coalesce:
                self.active[key] = job

                def forget(done):
                    if self.active.get(key) is done:
                        self.active.pop(key)

                job.add_done_callback(forget)
        if kind == "stale":
            return {"status": "stale", "age": now - item["soft"], "value": item["value"]}
        reply = await asyncio.shield(job)
        if kind == "early":
            # The reader had a fresh value even if its refresh failed.
            return {"status": "hit", "value": item["value"]}
        return reply


if __name__ == "__main__":
    name = sys.argv[1]
    factory = {"cache": Cache, "db": Database}.get(name)
    service = factory() if factory else App(name)
    asyncio.run(wire.serve(name, service.dispatch))
