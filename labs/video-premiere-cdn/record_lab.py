#!/usr/bin/env python3
"""Record every combination the web lab offers: how long a player remembers an address and what it does when a node is off.

The processes share a model clock, so a repeat gives the same numbers. What can differ is the age of the addresses that the
players remember when the node goes off: every combination also runs with other ages, and the page shows that spread.
`python3 record_lab.py 5` tries five other sets of ages and prints the spread without saving anything.
"""
import asyncio
import json
import os
import subprocess
import sys
import tempfile
from collections import defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from lab import config as c  # noqa: E402
from lab.player import Player  # noqa: E402
from lab.wire import call  # noqa: E402

TICK_MS = round(c.TICK * 1000)
EDGES = c.EDGES[:3]
SERVICES = (*EDGES, "shield", "origin", "dns")
SEED, OTHERS = 42, 40       # 42 is the set of ages in the older recordings
PLAYED = c.SEGMENTS * c.SEGMENT_TICKS
SPREAD = ("stopped", "longest", "knocks", "last", "asked")


def ms(tick):
    """Time on the page starts with the show."""
    return (tick - c.PREMIERE) * TICK_MS


async def record(folder, epoch, ttl, backup, seed):
    settings = c.settings(c.PRESETS["long"] | {"ttl": ttl}) | dict(backup=backup, seed=seed)

    async def rpc(name, op, **fields):
        answer = await call(folder, name, op, timeout=20, epoch=epoch, **fields)
        assert answer.get("epoch") == epoch and "error" not in answer, (name, answer)
        return answer

    await asyncio.gather(*(rpc(name, "reset", settings=settings) for name in SERVICES))
    players = [Player(i, settings) for i in range(c.VIEWERS)]
    # A question to the directory: sent, answered, node, spare node, good until. A request for video: sent, answered, node, ok, video left.
    people = [dict(came=ms(p.join), first=None, end=None, asks=[], gets=[], stops=[]) for p in players]
    inbox, dead, asked = defaultdict(list), [], 0
    for tick in range(c.END):
        replies = {message["id"]: message for message in inbox["panel"]}
        new = defaultdict(list)
        for player, person in zip(players, people):
            reply, was_stalling = replies.get(player.number), player.stalling
            request = player.advance(tick, reply)
            if reply and "edge" in reply:
                spare = EDGES.index(reply["backup"]) + 1 if "backup" in reply else 0
                person["asks"][-1][1:] = [ms(tick), EDGES.index(reply["edge"]) + 1, spare, ms(reply["expiry"])]
            elif reply:
                person["gets"][-1][1:4] = [ms(tick), person["gets"][-1][2], int(reply["ok"])]
            if player.first is not None and person["first"] is None:
                person["first"] = ms(tick)
            if player.stalling and not was_stalling:
                person["stops"].append([ms(tick), None])
            elif was_stalling and not player.stalling:
                person["stops"][-1][1] = ms(tick)
            if player.played.total() == PLAYED and person["end"] is None:
                person["end"] = ms(tick + 1)
            if request:
                new[request["to"]].append(request)
                if request["to"] == "dns":
                    person["asks"].append([ms(tick), None, 0, 0, 0])
                else:
                    person["gets"].append([ms(tick), None, EDGES.index(request["to"]) + 1, 0, player.buffered * TICK_MS])
        # Every process finishes its step before the clock moves on, so the order does not depend on the computer.
        for name, answer in zip(SERVICES, await asyncio.gather(*(rpc(name, "tick", tick=tick, inbox=inbox[name]) for name in SERVICES))):
            dead += [tick] * answer["metrics"].get("dead", 0)
            asked += answer["metrics"].get("queries", 0) if tick < c.EVENT else 0
            for message in answer["messages"]:
                new[message["to"]].append(message)
        inbox = new
    assert all(person["end"] and all(stop[1] for stop in person["stops"]) for person in people), "somebody did not finish"
    assert len(dead) == sum(get[2] == 1 and not get[3] for person in people for get in person["gets"])
    pauses = [sum(end - start for start, end in person["stops"]) for person in people]
    return dict(memory=ttl, retry="spare" if backup else "same", stopped=sum(map(bool, pauses)), longest=max(pauses),
                knocks=len(dead), last=(dead[-1] - c.EVENT) * TICK_MS if dead else None, asked=asked, people=people)


async def main(folder, others):
    for name in SERVICES:
        for _ in range(100):
            try:
                await call(folder, name, "ping")
                break
            except OSError:
                await asyncio.sleep(.05)
    runs, epoch = [], 0
    for ttl in ("long", "short"):
        for backup in (False, True):
            series = []
            for seed in (SEED, SEED, *range(others or OTHERS)):
                epoch += 1
                series.append(await record(folder, epoch, ttl, backup, seed))
            assert series[0] == series.pop(1), "a repeat must give the same run"
            spread = {key: [min(values), max(values)] for key in SPREAD
                      if (values := [run[key] for run in series if run[key] is not None])}
            runs.append(series[0] | dict(spread=spread))
            print(ttl, "spare" if backup else "same", {key: (series[0][key], *ends) for key, ends in spread.items()}, flush=True)
    if not others:
        path = ROOT / "flow" / "lab.json"
        path.write_text(json.dumps(dict(recorded=date.today().isoformat(), others=OTHERS, off=ms(c.EVENT),
                                        memory={name: ticks * TICK_MS for name, ticks in c.TTL.items()}, runs=runs), separators=(",", ":")) + "\n")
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
