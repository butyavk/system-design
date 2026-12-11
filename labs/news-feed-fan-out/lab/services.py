"""Local services. Each process owns its state and accepts only its current epoch."""
import asyncio
from collections import defaultdict, deque
import os
from pathlib import Path
import sys
import time

from . import config as c
from .wire import call, serve

DIRECTORY = Path(os.environ.get("LAB_RUN", ".run"))
AUTHORS = c.BIG + c.ORDINARY


class Service:
    epoch = None

    def __init__(self, name):
        self.name = name

    async def dispatch(self, request):
        op = request.pop("op")
        epoch = request.pop("epoch", None)
        if op == "ping":
            return True
        if op == "reset":
            self.epoch = epoch
            await self.reset(request["settings"])
            return True
        if epoch != self.epoch:
            return {"obsolete": True}
        return await getattr(self, op)(**request)

    async def rpc(self, name, op, **fields):
        return await call(DIRECTORY, name, op, epoch=self.epoch, **fields)


class Graph(Service):
    async def reset(self, settings):
        self.by_user = [c.followees(user) for user in range(c.USERS)]
        self.by_author = [[] for _ in range(AUTHORS)]
        for user, authors in enumerate(self.by_user):
            for author in authors:
                self.by_author[author].append(user)

    async def following(self, user):
        return [[a, len(self.by_author[a])] for a in self.by_user[user]]

    async def followers(self, author):
        return self.by_author[author]


class Store(Service):
    async def reset(self, settings):
        self.posts = {a: deque([(a + 1, a, 0)], maxlen=c.TOP) for a in range(AUTHORS)}
        self.next_id = AUTHORS + 1
        self.deleted = set()
        self.slots = asyncio.Semaphore(c.READ_SLOTS)
        self.pending = self.reads = self.errors = self.rebuild_reads = self.status_reads = 0

    async def post(self, author):
        post = (self.next_id, author, time.monotonic())
        self.next_id += 1
        self.posts[author].appendleft(post)
        return post

    async def delete(self, post_id):
        self.deleted.add(post_id)
        return True

    async def read(self, authors, ids=None, rebuild=False):
        reads = 1 if ids is not None else len(authors)
        if self.pending >= 12:
            self.errors += 1
            return None
        epoch = self.epoch
        slots = self.slots
        self.pending += 1
        try:
            async with slots:
                if epoch != self.epoch:
                    return None
                self.reads += reads
                self.rebuild_reads += reads if rebuild else 0
                self.status_reads += reads if ids is not None else 0
                await asyncio.sleep(reads * c.READ_SECONDS)
                if epoch != self.epoch:
                    return None
                if ids is not None:
                    return [post_id for post_id in ids if post_id in self.deleted]
                return [post for a in authors for post in self.posts[a] if post[0] not in self.deleted]
        finally:
            if epoch == self.epoch:
                self.pending -= 1

    async def stats(self):
        return dict(reads=self.reads, store_errors=self.errors, pending=self.pending,
                    rebuild_reads=self.rebuild_reads, status_reads=self.status_reads)


def merge(posts, limit):
    return sorted({p[0]: p for p in posts}.values(), key=lambda p: (p[2], -p[0]), reverse=True)[:limit]


class Cache(Service):
    async def reset(self, settings):
        self.settings = settings
        self.lists = {}
        self.entries = 0
        if settings["mode"] == "read" or (self.name == "replica" and settings["recovery"] != "replica"):
            return
        for user in range(c.USERS):
            if self.name != "replica" and self.name != f"shard{user % 2}":
                continue
            if settings["active"] and not c.active(user):
                continue
            authors = c.followees(user)
            if settings["mode"] == "hybrid":
                authors = [a for a in authors if follower_counts[a] < settings["threshold"]]
            self.set_list(user, merge([(a + 1, a, 0) for a in authors], c.CACHE_LIMIT))

    def set_list(self, user, posts):
        self.entries += len(posts) - len(self.lists.get(user, ()))
        self.lists[user] = posts

    async def get(self, user):
        return self.lists.get(user)

    async def lose(self):
        self.lists.clear()
        self.entries = 0
        return True

    async def update(self, users, post, remove=False):
        visible = []
        for user in users:
            if user not in self.lists:
                continue
            current = self.lists[user]
            posts = ([p for p in current if p[0] != post[0]] if remove
                     else merge([*current, post], c.CACHE_LIMIT))
            self.set_list(user, posts)
            if not remove and any(p[0] == post[0] for p in posts[:c.TOP]):
                visible.append(user)
        return visible

    async def fill(self, user, posts):
        self.set_list(user, merge([*self.lists.get(user, ()), *posts], c.CACHE_LIMIT))
        return True

    async def stats(self):
        return self.entries


class Worker(Service):
    task = None

    async def reset(self, settings):
        if self.task:
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
        self.settings = settings
        self.jobs = deque()
        self.ordinary_pending = deque()
        self.depth = self.inserts = self.removals = self.copies = 0
        self.deliveries = []
        self.example = None
        self.peak = 0
        self.task = asyncio.create_task(self.work())

    async def enqueue(self, users, post, remove=False, probe=None):
        if self.settings["active"]:
            users = [u for u in users if c.active(u)]
        if users:
            self.jobs.append((deque(users), post, remove, probe))
            if not remove and post[1] >= c.BIG:
                self.ordinary_pending.append(post[2])
            self.depth += len(users)
            self.peak = max(self.peak, self.depth)
        return len(users)

    async def work(self):
        batch = 24
        while True:
            await asyncio.sleep(batch / c.INSERT_RATE)
            remaining = batch
            while remaining and self.jobs:
                users, post, remove, probe = self.jobs[0]
                take = min(len(users), remaining)
                recipients = [users.popleft() for _ in range(take)]
                remaining -= take
                groups = [(f"shard{n}", [u for u in recipients if u % 2 == n]) for n in (0, 1)]
                visible = []
                for name, group in groups:
                    if group:
                        visible.extend(await self.rpc(name, "update", users=group, post=post, remove=remove))
                if self.settings["recovery"] == "replica":
                    await self.rpc("replica", "update", users=recipients, post=post, remove=remove)
                    self.copies += take
                self.depth -= take
                if remove:
                    self.removals += take
                else:
                    self.inserts += take
                    lag = (time.monotonic() - post[2]) * 1000
                    if visible:
                        self.deliveries.append((post[1] < c.BIG, lag, len(visible)))
                    if probe in visible:
                        self.example = dict(user=probe, lag=lag, ahead=self.ahead)
                if not users:
                    self.jobs.popleft()
                    if not remove and post[1] >= c.BIG:
                        self.ordinary_pending.popleft()

    async def mark(self, ahead):
        self.ahead = ahead
        return True

    async def stats(self):
        if self.task.done():
            self.task.result()
        deliveries, self.deliveries = self.deliveries, []
        oldest_ordinary = 0
        if self.ordinary_pending:
            oldest_ordinary = (time.monotonic() - self.ordinary_pending[0]) * 1000
        return dict(depth=self.depth, peak=self.peak, inserts=self.inserts, removals=self.removals,
                    copies=self.copies, deliveries=deliveries, example=self.example,
                    oldest_ordinary=round(oldest_ordinary, 1))


class Feed(Service):
    flights = None

    async def reset(self, settings):
        if self.flights:
            tasks = list(self.flights.values())
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
        self.settings = settings
        self.flights = {}
        self.rebuild_slots = asyncio.Semaphore(c.REBUILD_SLOTS)
        self.hits = self.fills = self.shared = 0

    async def rebuild(self, user, authors, shard):
        if self.settings["recovery"] == "limit":
            # Expire queued work once its first caller's wait budget is spent.
            await asyncio.wait_for(self.rebuild_slots.acquire(), c.REBUILD_WAIT)
            try:
                return await self.fill(user, authors, shard)
            finally:
                self.rebuild_slots.release()
        return await self.fill(user, authors, shard)

    async def fill(self, user, authors, shard):
        posts = await self.rpc("store", "read", authors=authors, rebuild=True)
        if posts is not None:
            await self.rpc(shard, "fill", user=user, posts=posts)
            self.fills += 1
        return posts

    async def open(self, user):
        start = time.monotonic()
        s = self.settings
        following = await self.rpc("graph", "following", user=user)
        pull = [a for a, count in following if s["mode"] == "read"
                or (s["mode"] == "hybrid" and count >= s["threshold"])]
        pushed = [a for a, _ in following if a not in pull]
        cached = []
        cold = partial = False
        if pushed:
            shard = f"shard{user % 2}"
            cached = await self.rpc(shard, "get", user=user)
            if cached is None and s["recovery"] == "replica":
                cached = await self.rpc("replica", "get", user=user)
                if cached is not None:
                    self.hits += 1
            if cached is None:
                cold = True
                try:
                    if s["recovery"] == "limit":
                        # Share one rebuild, including the wait for a slot. A caller can
                        # leave early while its shared rebuild is still useful to others.
                        task = self.flights.get(user)
                        if task is None:
                            task = asyncio.create_task(self.rebuild(user, pushed, shard))
                            self.flights[user] = task
                            task.add_done_callback(lambda done: self.finish(user, done))
                        else:
                            self.shared += 1
                        cached = await asyncio.wait_for(asyncio.shield(task), c.REBUILD_WAIT)
                    else:
                        cached = await self.rebuild(user, pushed, shard)
                except TimeoutError:
                    partial = True
                    cached = []
                if cached is None:
                    return self.response(start, cold, len(pull), error=True)
        pulled = await self.rpc("store", "read", authors=pull) if pull else []
        if pulled is None:
            return self.response(start, cold, len(pull), error=True)
        posts = merge(cached + pulled, c.CACHE_LIMIT)
        if s["deletion"] == "filter":
            deleted = await self.rpc("store", "read", authors=[], ids=[p[0] for p in posts])
            if deleted is None:
                return self.response(start, cold, len(pull), error=True)
            posts = [p for p in posts if p[0] not in deleted]
        return self.response(start, cold, len(pull), posts[:c.TOP], partial=partial) | {"pulled": pull}

    def finish(self, user, task):
        if self.flights.get(user) is task:
            del self.flights[user]
        if not task.cancelled():
            task.exception()

    async def response_stats(self):
        return dict(replica_hits=self.hits, fills=self.fills, shared=self.shared)

    @staticmethod
    def response(start, cold, pull, posts=(), error=False, partial=False):
        return dict(ms=(time.monotonic() - start) * 1000, cold=cold, pull=pull,
                    posts=posts, error=error, partial=partial)


if __name__ == "__main__":
    name = sys.argv[1]
    services = dict(graph=Graph, store=Store, worker=Worker, feed=Feed)
    service = services.get(name, Cache)(name)
    follower_counts = [0] * AUTHORS
    if name.startswith("shard") or name == "replica":
        for user in range(c.USERS):
            for author in c.followees(user):
                follower_counts[author] += 1

    async def main():
        path = DIRECTORY / f"{name}.sock"
        path.unlink(missing_ok=True)
        async with await serve(DIRECTORY, name, service.dispatch) as server:
            await server.serve_forever()

    asyncio.run(main())
