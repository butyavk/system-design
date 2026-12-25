#!/usr/bin/env python3
"""Record every combination the web lab offers: how posts get into feeds, one or 24 celebrities to follow.

Every combination runs 11 times. The first run is saved together with the spread of all of them.
`python3 record_lab.py 3` runs each one three times and prints the spread without saving anything.
"""
import asyncio
import json
import os
import subprocess
import sys
import tempfile
import time
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from lab import config as c  # noqa: E402
from lab.wire import call  # noqa: E402

SERVICES = ("graph", "store", "worker", "feed", "shard0", "shard1")
HOW = dict(copy="write", open="read", mix="hybrid")
# The feeds are opened for a second before the two posts and for seven seconds after them.
LEAD, TAIL = 1, 7
# Every 21st open is ours, so our reader refreshes the feed twice a second and adds nothing to the load.
OPENS, EVERY, FIRST = (LEAD + TAIL) * c.OPENS, 21, 17
REPEATS = 11
# This person has followers of both kinds.
FRIEND = c.followees(47)[-1]
FOLLOWERS = [user for user in range(c.USERS) if FRIEND in c.followees(user)]
# The last follower of each kind gets the copy last.
READER = dict(one=max(u for u in FOLLOWERS if u % 4 >= 2), many=max(u for u in FOLLOWERS if u % 4 < 2))
VISITORS = [u for u in range(c.USERS) if c.active(u) and u not in READER.values()]
epoch = 0


async def record(folder, how, who):
    global epoch
    epoch += 1
    rpc = lambda name, op, **fields: call(folder, name, op, epoch=epoch, **fields)
    settings = dict(c.DEFAULTS, mode=HOW[how], log=True)
    for name in SERVICES:
        assert await rpc(name, "reset", settings=settings)
    at = time.monotonic() + LEAD + .3
    ms = lambda stamp: None if stamp is None else round((stamp - at) * 1000, 1)
    reader, opens, posts, lag = READER[who], [None] * OPENS, {}, 0

    async def wait(due):
        nonlocal lag
        await asyncio.sleep(due - time.monotonic())
        lag = max(lag, time.monotonic() - due)

    async def publish(author, **options):
        post = await rpc("store", "post", author=author)
        users = await rpc("graph", "followers", author=author)
        copies = 0
        if how == "copy" or (how == "mix" and len(users) < settings["threshold"]):
            copies = await rpc("worker", "enqueue", users=users, post=post, **options)
        posts[author] = dict(id=post[0], at=post[2], copies=copies, queued=time.monotonic())

    async def both():
        await wait(at)
        await publish(0)
        await publish(FRIEND, trace_user=reader)

    async def visit(i):
        due = at - LEAD + i / c.OPENS
        mine = due > at and i % EVERY == FIRST
        user = reader if mine else VISITORS[i * 37 % len(VISITORS)]
        await wait(due)
        sent = time.monotonic()
        result = await rpc("feed", "open", user=user)
        sees = [] if result["error"] else [post[1] for post in result["posts"] if post[2]]
        # Sent, took, follows many celebrities, failed, is our reader, has the celebrity's new post, has the friend's.
        opens[i] = [ms(sent), round((time.monotonic() - sent) * 1000, 1), int(user % 4 < 2), int(result["error"]),
                    int(mine), int(0 in sees), int(FRIEND in sees)]

    async with asyncio.TaskGroup() as group:
        group.create_task(both())
        for i in range(OPENS):
            group.create_task(visit(i))
    work = await rpc("worker", "flow_stats")
    jobs = [[ms(came), ms(start), ms(done), reads] for came, start, done, reads in await rpc("store", "jobs")]
    batches = [[ms(stamp), int(author == FRIEND), count] for stamp, author, count in await rpc("worker", "batches")]
    friend, star = posts[FRIEND], posts[0]
    path = work["paths"].get(str(friend["id"]))
    # Without copies a post can be shown as soon as it is stored.
    arrived = path[1] if path else friend["at"]
    mine = [o for o in opens if o[4]]
    assert path is None or path[2]
    assert work["inserts"] == star["copies"] + friend["copies"] == sum(b[2] for b in batches)
    assert sum(o[3] for o in opens) == sum(job[1] is None for job in jobs) == (await rpc("store", "stats"))["store_errors"]
    # Our reader sees the post in every feed opened after it arrived and in none opened before.
    assert all(o[3] or o[6] == (o[0] + o[1] / 2 > ms(arrived)) for o in mine if abs(o[0] - ms(arrived)) > 20)
    return dict(how=how, who=who, delay=round((arrived - friend["at"]) * 1000), slowest=max(o[1] for o in mine if not o[3]),
                failed=sum(o[3] for o in opens), copies=star["copies"] + friend["copies"], posted=[ms(star["at"]), ms(friend["at"])],
                queued=[ms(star["queued"]), ms(friend["queued"])], arrived=ms(arrived), opens=opens, jobs=jobs, batches=batches), round(lag * 1000)


async def measure(folder, how, who):
    for _ in range(8):
        run, lag = await record(folder, how, who)
        if lag < 25:
            return run
        print(f"Discarded {how}/{who}: the generator was {lag} ms late", file=sys.stderr)
    sys.exit("The computer is too busy for a clean recording")


async def main(folder, repeats):
    for name in SERVICES:
        for _ in range(100):
            try:
                await call(folder, name, "ping")
                break
            except OSError:
                await asyncio.sleep(.05)
    runs = []
    for how in HOW:
        for who in READER:
            series = [await measure(folder, how, who) for _ in range(repeats or REPEATS)]
            spread = {key: [min(run[key] for run in series), max(run[key] for run in series)] for key in ("delay", "slowest", "failed", "copies")}
            runs.append(series[0] | dict(spread=spread))
            print(how, who, {key: (series[0][key], *ends) for key, ends in spread.items()}, flush=True)
    if not repeats:
        path = ROOT / "flow" / "lab.json"
        path.write_text(json.dumps(dict(recorded=date.today().isoformat(), repeats=REPEATS, followers=[c.USERS, len(FOLLOWERS)],
                                        rate=c.INSERT_RATE, opens=c.OPENS, slots=c.READ_SLOTS, line=12 - c.READ_SLOTS, runs=runs),
                                   separators=(",", ":")) + "\n")
        print(path, path.stat().st_size)


if __name__ == "__main__":
    if sys.version_info < (3, 11):
        sys.exit("Python 3.11 or newer is required")
    # Its own socket folder: a running panel is not disturbed.
    with tempfile.TemporaryDirectory() as folder:
        env = dict(os.environ, PYTHONPATH=str(ROOT), PYTHONDONTWRITEBYTECODE="1", LAB_RUN=folder)
        services = [subprocess.Popen([sys.executable, "-m", "lab.services", name], env=env, cwd=folder) for name in SERVICES]
        try:
            asyncio.run(main(Path(folder), int(sys.argv[1]) if len(sys.argv) > 1 else 0))
        finally:
            for service in services:
                service.terminate()
            for service in services:
                service.wait()
