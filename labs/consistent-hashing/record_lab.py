#!/usr/bin/env python3
"""Record every combination the web lab offers: a fifth cache server joins four, three ways to place 100 pages.

Every combination runs 13 times: the first run is saved, the other 12 show how much the number of errors varies.
`python3 record_lab.py 10` makes ten runs of each and prints the spread without saving anything.
`python3 record_lab.py names` shows how much the size of one big piece and the number of errors depend on the names of the servers.
"""
import asyncio
import heapq
import itertools
import json
import os
import random
import statistics
import subprocess
import sys
import tempfile
import time
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from lab.services import ANSWER, QUERY, QUEUE, WORKERS, call  # noqa: E402
from panel.placement import assignments, position  # noqa: E402

PAGES = range(1, 101)
# The same names as in the panel and in flow.json; server 1 is node 0.
NODES = range(5)
TOKENS = dict(one=1, many=128)
HOW, WHAT = ("rest", "one", "many"), ("all", "same")
PEOPLE, EVERY, LEAD, HOT = 300, .010, .5, 40
REPEATS = 12
# A page from the database takes at least 160 ms; a faster answer counts as immediate.
WAITED = 150


def place(how, names):
    """The server of every page, counted from 1."""
    if how == "rest":
        # The remainder is the number of the server, and 0 means the last one.
        return assignments(PAGES, [len(names), *range(1, len(names))], "modulo", 0)
    owners = assignments([position(f"key:{page}") for page in PAGES], names, "ring", TOKENS[how])
    return [list(names).index(owner) + 1 for owner in owners]


def visits(what):
    """One person in every 10 ms, the same people at the same uneven moments in every run."""
    rng = random.Random(23)
    arrivals = [(i + rng.random()) * EVERY - LEAD for i in range(PEOPLE)]
    others = []

    def another():
        # Everybody else opens the pages evenly: each one once, in random order, then again.
        if not others:
            others.extend(rng.sample(PAGES if what == "all" else PAGES[1:], len(PAGES) - (what == "same")))
        return others.pop()

    pages, before = [], round(LEAD / EVERY)
    for start in range(before - 100, PEOPLE, 100):
        if start == before:
            others.clear()
        hot = set(rng.sample(range(100), HOT)) if what == "same" else ()
        pages += [1 if i in hot else another() for i in range(100) if 0 <= start + i < PEOPLE]
    return list(zip(arrivals, pages))


async def record(how, what):
    before, after = place(how, NODES[:4]), place(how, NODES)
    crowd = visits(what)
    names = [f"server{i}" for i in range(1, 6)]
    await call("db", dict(op="reset", pages=[]))
    for i, name in enumerate(names, 1):
        await call(name, dict(op="reset", pages=[page for page, owner in zip(PAGES, before) if owner == i]))
    at = time.monotonic() + LEAD + .2
    people, lag = [None] * PEOPLE, 0

    async def person(i):
        nonlocal lag
        due, page = crowd[i]
        await asyncio.sleep(at + due - time.monotonic())
        sent = time.monotonic()
        lag = max(lag, sent - at - due)
        # From the moment 0 everyone looks for pages on five servers.
        server = (before if sent < at else after)[page - 1]
        reply = await call(names[server - 1], dict(op="read", page=page))
        people[i] = [sent, page, server, time.monotonic() - sent, reply]

    async with asyncio.TaskGroup() as group:
        for i in range(PEOPLE):
            group.create_task(person(i))
    ms = lambda stamp: None if stamp is None else round((stamp - at) * 1000)
    lines = [await call(name, dict(op="log")) for name in names]
    turns = [iter(line) for line in lines]
    rows = []
    for sent, page, server, took, reply in people:
        turn = next(turns[server - 1])
        assert turn[0] == page, "two people overtook each other"
        kind = {"server": "full", "database": "refused"}.get(reply.get("error"), "copy" if reply.get("copy") else "base")
        rows.append([ms(sent), page, server, ms(turn[2]), ms(turn[3]), round(took * 1000), kind])
    jobs = [[page, *map(ms, times)] for page, *times in await call("db", dict(op="log"))]
    return dict(how=how, what=what, moved=sum(a != b for a, b in zip(before, after)), before=before, after=after,
                people=rows, jobs=jobs), round(lag * 1000)


async def measure(how, what):
    for _ in range(8):
        try:
            run, lag = await record(how, what)
        except AssertionError as error:
            print(f"Discarded {how}/{what}: {error}", file=sys.stderr)
            continue
        if lag < 4:
            return run
        print(f"Discarded {how}/{what}: the generator was {lag} ms late", file=sys.stderr)
    sys.exit("The computer is too busy for a clean recording")


def totals(run):
    people, jobs = run["people"], run["jobs"]
    since = [p for p in people if p[0] >= 0]
    count = lambda *kinds: sum(p[6] in kinds for p in people)
    came = [job[1] for job in jobs]
    return dict(moved=run["moved"], requests=len(jobs), peak=max(sum(t <= x < t + 1000 for x in came) for t in came),
                busiest=max(sum(p[2] == server for p in since) for server in range(1, 6)), of=len(since),
                errors=count("full", "refused"), server_errors=count("full"), database_errors=count("refused"),
                waited=sum(p[6] in ("copy", "base") and p[5] > WAITED for p in people), longest=max(p[5] for p in people))


def scale(how):
    """The ring cut open: a piece ends at each point and belongs to the server of that point. The whole is 10,000 long."""
    return sorted([position(f"node:{node}:{i}") * 10_000 >> 64, node + 1] for node in NODES for i in range(TOKENS[how]))


def model(before, after, crowd):
    """The number of errors in the same run without waiting for it: the lines of `lab/services.py` on a clock of their own."""
    events, order, errors = [], itertools.count(), 0
    free, lines = [WORKERS, 1, 1, 1, 1, 1], [[] for _ in range(6)]  # the database, then the servers
    copies, asked = set(zip(PAGES, before)), {}

    def plan(at, what, *details):
        heapq.heappush(events, (at, next(order), what, details))

    def join(now, place, pause, served, refused):
        if free[place]:
            free[place] -= 1
            plan(now + pause, finish, place, pause, served)
        elif len(lines[place]) == QUEUE:
            refused()
        else:
            lines[place].append(served)

    def finish(now, place, pause, served):
        if lines[place]:
            plan(now + pause, finish, place, pause, lines[place].pop(0))
        else:
            free[place] += 1
        served(now)

    def visit(now, page):
        server = (before if now < 0 else after)[page - 1]
        wanted = page, server

        def fail(people):
            nonlocal errors
            errors += people

        def look(now):
            if wanted in copies:
                return
            asked[wanted] = asked.get(wanted, 0) + 1
            if asked[wanted] == 1:
                join(now, 0, QUERY, lambda _: (copies.add(wanted), asked.pop(wanted)), lambda: fail(asked.pop(wanted)))

        join(now, server, ANSWER, look, lambda: fail(1))

    for due, page in crowd:
        plan(due, visit, page)
    while events:
        now, _, what, details = heapq.heappop(events)
        what(now, *details)
    return errors


def names():
    """The largest share, the number of moved pages and of errors for 2000 other sets of names."""
    crowd = visits("all")
    for how in TOKENS:
        moved, largest, errors = [], [], []
        for seed in range(2000 if how == "one" else 200):
            sets = [f"set{seed}-{i}" for i in NODES]
            before, after = place(how, sets[:4]), place(how, sets)
            moved.append(sum(a != b for a, b in zip(before, after)))
            largest.append(max(map(after.count, range(1, 6))))
            errors.append(model(before, after, crowd))
        print(how, f"without errors: {errors.count(0) / len(errors):.0%}")
        for title, values in ("moved", moved), ("largest", largest), ("errors", errors):
            values.sort()
            tenth = len(values) // 10
            print(how, title, f"{values[0]}–{values[-1]}, median {statistics.median(values):g}, "
                  f"eight sets in ten {values[tenth]}–{values[-tenth - 1]}")


async def main(repeats):
    for name in ("db", *(f"server{i}" for i in range(1, 6))):
        for _ in range(100):
            try:
                await call(name, dict(op="reset", pages=[]))
                break
            except OSError:
                await asyncio.sleep(.05)
    runs = []
    for how in HOW:
        for what in WHAT:
            series = [await measure(how, what) for _ in range(repeats or 1 + REPEATS)]
            all_totals = [totals(run) for run in series]
            errors = [t["errors"] for t in all_totals]
            runs.append(dict(series[0], spread=[min(errors), max(errors)]))
            print(how, what, {k: "–".join(map(str, sorted({min(t[k] for t in all_totals), max(t[k] for t in all_totals)})))
                              for k in all_totals[0]}, flush=True)
    if not repeats:
        path = ROOT / "flow" / "lab.json"
        path.write_text(json.dumps(dict(recorded=date.today().isoformat(), workers=WORKERS, query=round(QUERY * 1000),
                                        answer=round(ANSWER * 1000), queue=QUEUE, waited=WAITED, repeats=REPEATS,
                                        scales={how: scale(how) for how in TOKENS}, runs=runs), separators=(",", ":")) + "\n")
        print(path, path.stat().st_size)


if __name__ == "__main__":
    if sys.version_info < (3, 11):
        sys.exit("Python 3.11 or newer is required")
    if sys.argv[1:] == ["names"]:
        sys.exit(names())
    with tempfile.TemporaryDirectory() as folder:
        os.chdir(folder)
        services = [subprocess.Popen([sys.executable, "-B", str(ROOT / "lab" / "services.py"), name])
                    for name in ("db", *(f"server{i}" for i in range(1, 6)))]
        try:
            asyncio.run(main(int(sys.argv[1]) if len(sys.argv) > 1 else 0))
        finally:
            for service in services:
                service.terminate()
            for service in services:
                service.wait()
            os.chdir(ROOT)
