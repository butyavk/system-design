"""Run repeatable traffic against the services and keep a sampled history."""
import asyncio
from contextlib import asynccontextmanager
import logging
import math
from pathlib import Path
import time

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from lab import config as c
from lab.services import DIRECTORY
from lab.wire import call

SERVICES = ("worker", "feed", "store", "graph", "shard0", "shard1", "replica")
INDEX = Path(__file__).with_name("index.html")


def percentile(values, q):
    if not values:
        return None
    return round(sorted(values)[math.ceil(len(values) * q) - 1], 1)


def quantiles(values):
    return [percentile(values, q) for q in (.5, .99)]


class Panel:
    epoch = 0
    task = None
    error = None
    lock = asyncio.Lock()

    async def rpc(self, service, op, **fields):
        return await call(DIRECTORY, service, op, epoch=self.epoch, **fields)

    async def reset(self, settings):
        self.epoch += 1
        self.settings = settings
        self.history = []
        self.trigger = None
        self.baseline = []
        self.burst = []
        self.interval = [[], []]
        self.opens = []
        self.since_sample = []
        self.seen = set()
        self.deleted_users = set()
        self.last_deleted = None
        self.post_sizes = {}
        self.ordinary_sizes = []
        self.post_times = []
        self.last_rates = (0, 0, time.monotonic())
        replies = []
        for service in SERVICES:
            replies.append(await self.rpc(service, "reset", settings=settings))
        if not all(reply is True for reply in replies):
            raise RuntimeError("A service did not acknowledge reset")
        self.error = None

    async def post(self, author, probe=None):
        s = self.settings
        start = time.monotonic()
        post = await self.rpc("store", "post", author=author)
        users = await self.rpc("graph", "followers", author=author)
        copies = 0
        if s["mode"] == "write" or (s["mode"] == "hybrid" and len(users) < s["threshold"]):
            copies = await self.rpc("worker", "enqueue", users=users, post=post, probe=probe)
        if author == 0:
            self.post_sizes["celebrity"] = copies
        else:
            self.ordinary_sizes.append(copies)
        self.post_times.append((time.monotonic() - start) * 1000)

    async def trigger_event(self):
        s = self.settings
        self.trigger = time.monotonic()
        match s["event"]:
            case "post":
                await self.post(0)
                probe = 48 if s["active"] else 47
                await self.rpc("worker", "mark", ahead=self.post_sizes["celebrity"])
                await self.post(c.followees(probe)[-1], probe=probe)
            case "loss":
                await self.rpc(f"shard{c.LOST_SHARD}", "lose")
            case "delete":
                await self.post(0)
                await self.rpc("store", "delete", post_id=c.TARGET)
                if s["deletion"] == "retract":
                    await self.rpc("worker", "enqueue", users=list(range(c.USERS)),
                                   post=[c.TARGET, 0, 0], remove=True)

    async def open_feed(self, user, kind):
        started = time.monotonic()
        result = await self.rpc("feed", "open", user=user)
        after = self.trigger is not None and started >= self.trigger
        result.update(after=after, kind=kind, user=user)
        self.opens.append(result)
        self.since_sample.append(result)
        if after and kind == "delete" and any(p[0] == c.TARGET for p in result["posts"]):
            self.deleted_users.add(user)
            self.last_deleted = round(time.monotonic() - self.trigger, 2)
        pulled = result.pop("pulled", ())
        finished = time.monotonic()
        for post_id, author, posted in result["posts"]:
            if not posted or (user, post_id) in self.seen:
                continue
            self.seen.add((user, post_id))
            if result["cold"] or author in pulled:
                lag = (finished - posted) * 1000
                self.interval[int(author < c.BIG)].append(lag)

    async def sample(self, start):
        work, store, feed, *caches = await asyncio.gather(
            self.rpc("worker", "stats"), self.rpc("store", "stats"),
            self.rpc("feed", "response_stats"),
            *(self.rpc(shard, "stats") for shard in ("shard0", "shard1", "replica")),
        )
        for big, lag, count in work.pop("deliveries"):
            samples = [lag] * count
            self.interval[int(big)].extend(samples)
            if not big:
                (self.burst if self.trigger is not None else self.baseline).extend(samples)
        now = time.monotonic()
        operations = work["inserts"] + work["removals"]
        prev_ops, prev_reads, previous = self.last_rates
        elapsed = max(now - previous, .001)
        self.last_rates = operations, store["reads"], now
        opens, self.since_sample = self.since_sample, []
        row = dict(t=round(now - start, 2), ordinary=quantiles(self.interval[0]),
                   big=quantiles(self.interval[1]), opens=quantiles([o["ms"] for o in opens]),
                   insert_rate=round((operations - prev_ops) / elapsed),
                   read_rate=round((store["reads"] - prev_reads) / elapsed),
                   entries=sum(caches), replica_entries=caches[-1],
                   deleted_views=sum(o["kind"] == "delete" and o["after"] and
                                     any(p[0] == c.TARGET for p in o["posts"]) for o in opens),
                   **work, **store, **feed)
        self.interval = [[], []]
        self.history.append(row)

    def duration(self):
        return 14 if self.settings["event"] == "delete" else c.DURATION

    async def traffic(self):
        start = time.monotonic()
        self.last_rates = (0, 0, start)
        # Use the same active visitors in all presets. Deliberately return inactive
        # users, or send a burst of opens to the lost shard, only at the trigger.
        visitors = [u for u in range(c.USERS) if c.active(u)]
        inflight = set()
        serial = posts = 0
        returning = iter(u for u in range(2, 36) if not c.active(u))
        next_return = next_loss = None
        event = self.settings["event"]
        open_rate = c.LOSS_OPENS if event == "loss" else c.OPENS
        # The incident adds waves of concurrent opens for one-author
        # readers. Each wave includes duplicate requests for two readers.
        loss_waves = iter(range(8))
        next_open = next_post = start
        next_sample = start + .25

        def launch(group, kind):
            for user in group:
                inflight.add(asyncio.create_task(self.open_feed(user, kind)))

        try:
            await self.sample(start)
            while time.monotonic() - start < self.duration():
                now = time.monotonic()
                if self.trigger is None and now - start >= c.TRIGGER:
                    await self.sample(start)
                    await self.trigger_event()
                    if event == "loss":
                        next_loss = now
                    if event == "return":
                        next_return = now
                if next_loss is not None and now >= next_loss:
                    wave = next(loss_waves, None)
                    if wave is None:
                        next_loss = None
                    else:
                        users = [4 * n + 2 + c.LOST_SHARD for n in range(wave * 6, (wave + 1) * 6)]
                        launch(users + users[:2], "loss")
                        next_loss += .12
                if next_return is not None and now >= next_return:
                    user = next(returning, None)
                    if user is None:
                        next_return = None
                    else:
                        launch([user], "return")
                        next_return += .06
                if now >= next_open:
                    if event == "delete":
                        launch([serial * 23 % c.USERS], "delete")
                    else:
                        launch([visitors[serial * 37 % len(visitors)]], "regular")
                    serial += 1
                    next_open += 1 / open_rate
                if now >= next_post and (self.settings["event"] != "delete" or posts == 0):
                    await self.post(c.BIG + posts * 17 % c.ORDINARY)
                    posts += 1
                    next_post += .8
                if now >= next_sample:
                    await self.sample(start)
                    next_sample += .25
                done = {job for job in inflight if job.done()}
                inflight.difference_update(done)
                for job in done:
                    job.result()
                await asyncio.sleep(.005)
            await asyncio.gather(*inflight)
            await self.sample(start)
        except Exception as exc:
            logging.exception("Experiment failed")
            self.error = str(exc) or type(exc).__name__
        finally:
            for job in inflight:
                job.cancel()
            await asyncio.gather(*inflight, return_exceptions=True)

    def state(self):
        live = self.task is not None and not self.task.done()
        after = [o for o in self.opens if o["after"]]
        example = next((o for o in after if o["partial"]), None)
        if example is None:
            example = next((o for o in after if not o["error"] and (
                o["kind"] in ("return", "loss") or
                (self.settings["event"] != "loss" and o["pull"] >= 20)
            )), None)
        shards = {}
        if self.settings["event"] == "loss":
            for label, shard in (("lost", c.LOST_SHARD), ("healthy", 1 - c.LOST_SHARD)):
                before = [o for o in self.opens if not o["after"] and o["user"] % 2 == shard]
                opens = [o for o in after if o["user"] % 2 == shard]
                shards[label] = dict(
                    errors=sum(o["error"] for o in opens),
                    p99=percentile([o["ms"] for o in opens], .99),
                    baseline_p99=percentile([o["ms"] for o in before], .99),
                )
        result = dict(open_example=example, baseline=quantiles(self.baseline), burst=quantiles(self.burst),
                      p99=percentile([o["ms"] for o in after], .99),
                      successful_p99=percentile([o["ms"] for o in after if not o["error"]], .99),
                      cohort_one=percentile([o["ms"] for o in after if o["pull"] == 1], .99),
                      cohort_many=percentile([o["ms"] for o in after if o["pull"] >= 20], .99),
                      return_p99=percentile([o["ms"] for o in after if o["kind"] == "return"], .99),
                      cold=sum(o["cold"] for o in after), errors=sum(o["error"] for o in after),
                      partial=sum(o["partial"] and bool(o["posts"]) for o in after),
                      empty=sum(not o["error"] and not o["posts"] for o in after),
                      shards=shards, deleted_users=len(self.deleted_users),
                      last_deleted=self.last_deleted, celebrity_size=self.post_sizes.get("celebrity"),
                      ordinary_size=round(sum(self.ordinary_sizes) / max(len(self.ordinary_sizes), 1), 1),
                      post_p99=percentile(self.post_times, .99))
        return dict(running=live, error=self.error, epoch=self.epoch, settings=self.settings,
                    trigger=c.TRIGGER, duration=self.duration(), insert_capacity=c.INSERT_RATE,
                    read_capacity=round(c.READ_RATE), history=self.history, result=result)


panel = Panel()


@asynccontextmanager
async def lifespan(app):
    async with asyncio.timeout(15):
        for service in SERVICES:
            while not (DIRECTORY / f"{service}.sock").exists():
                await asyncio.sleep(.05)
            while True:
                try:
                    await panel.rpc(service, "ping")
                    break
                except OSError:
                    await asyncio.sleep(.05)
        await panel.reset(c.DEFAULTS)
    yield
    if panel.task:
        panel.task.cancel()
        await asyncio.gather(panel.task, return_exceptions=True)


app = FastAPI(lifespan=lifespan)
app.mount("/guide", StaticFiles(directory=Path(__file__).resolve().parents[2] / "guide"), name="guide")


@app.get("/")
async def index():
    return FileResponse(INDEX)


@app.get("/api/state")
async def state():
    if panel.lock.locked():
        return dict(resetting=True)
    return panel.state()


@app.post("/api/control")
async def control(payload: dict):
    if panel.lock.locked() or (panel.task and not panel.task.done()):
        raise HTTPException(409, "An experiment is already running")
    action = payload.get("action")
    if action not in ("reset", "run"):
        raise HTTPException(422, "Unknown action")
    try:
        preset = payload.get("preset")
        if preset is not None and "settings" in payload:
            raise ValueError("Choose a preset or custom settings")
        values = c.PRESETS[preset] if preset is not None else payload.get("settings", {})
        if not isinstance(values, dict) or set(payload) - {"action", "preset", "settings"}:
            raise ValueError("Invalid settings")
        settings = c.settings(values)
    except (ValueError, KeyError, TypeError) as exc:
        raise HTTPException(422, f"Invalid settings: {exc}") from exc
    async with panel.lock:
        try:
            await panel.reset(settings)
        except Exception as exc:
            logging.exception("Reset failed")
            panel.error = f"Reset failed: {exc or type(exc).__name__}"
            raise HTTPException(503, panel.error) from exc
        if action == "run":
            panel.task = asyncio.create_task(panel.traffic())
        return panel.state()
