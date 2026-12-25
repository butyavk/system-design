#!/usr/bin/env python3
"""Record every combination the web lab offers: what your phone sends and what the friend's phone does after a break."""
import argparse
import asyncio
from datetime import date
import json
from pathlib import Path
import random
import subprocess
import sys
import time

from panel.delivery import write

LAB = Path(__file__).resolve().parent
TEXTS = {
    "en": ["On my way", "There by 7", "Got a cake", "I’m here", "Door code?", "You home?"],
    "ru": ["Я в пути", "Буду в 7", "Торт везу", "Я внизу", "Дай код", "Ты дома?"],
}
# Chosen before the runs and the same in all of them: whose reply is lost and which messages find the friend offline.
LOST_REPLY, OFFLINE = 2, (4, 5)
TIMEOUT, PAUSE = 0.5, 0.15
NUMBERS = random.Random(7).sample(range(10, 100), 6)


class Run:
    def __init__(self, texts, numbered, asks):
        self.texts, self.numbered, self.asks = texts, numbered, asks
        self.events, self.screen = [], []
        self.requests = self.current = 0
        self.dropped = False

    def note(self, kind, message=0, value=None):
        self.events.append((time.monotonic_ns(), kind, message, value))

    async def relay(self, reader, writer):
        """The road between your phone and the server. It loses one reply and then stays silent, as a bad connection does."""
        up_reader, up_writer = await asyncio.open_connection("127.0.0.1", self.port)

        async def replies():
            async for line in up_reader:
                if self.current == LOST_REPLY and not self.dropped:
                    self.dropped = True
                    self.note("lost", self.current)
                else:
                    writer.write(line)

        back = asyncio.create_task(replies())
        async for line in reader:
            up_writer.write(line)
        up_writer.close()
        await back
        writer.close()

    async def send(self, message):
        packet = dict(type="send", text=self.texts[message - 1])
        if self.numbered:
            packet["number"] = NUMBERS[message - 1]
        self.current = message
        for _ in range(3):
            self.requests += 1
            self.note("send", message, packet.get("number"))
            write(self.sender, **packet)
            try:
                await asyncio.wait_for(self.replies.readline(), TIMEOUT)
                return self.note("reply", message)
            except TimeoutError:
                self.note("timeout", message)
        raise RuntimeError(f"No reply for message {message}")

    async def friend_on(self):
        reader, self.friend = await asyncio.open_connection("127.0.0.1", self.port)
        write(self.friend, type="listen")
        self.note("on")
        if self.asks and self.screen:
            self.requests += 1
            last = self.screen[-1][0]
            self.note("ask", self.texts.index(self.screen[-1][1]) + 1, last)
            write(self.friend, type="missed", after=last)
        self.listening = asyncio.create_task(self.listen(reader))

    async def listen(self, reader):
        async for line in reader:
            packet = json.loads(line)
            self.screen.append((packet["row"], packet["text"]))
            self.note("late" if packet.get("late") else "show", self.texts.index(packet["text"]) + 1, packet["row"])

    async def friend_off(self):
        self.friend.close()
        await self.listening
        self.note("off")

    async def play(self):
        process = subprocess.Popen([sys.executable, "-m", "panel.delivery"], cwd=LAB, stdout=subprocess.PIPE, text=True)
        try:
            self.port = int(process.stdout.readline())
            relay = await asyncio.start_server(self.relay, "127.0.0.1", 0)
            self.replies, self.sender = await asyncio.open_connection("127.0.0.1", relay.sockets[0].getsockname()[1])
            await self.friend_on()
            for message in range(1, len(self.texts) + 1):
                if message in (OFFLINE[0], OFFLINE[-1] + 1):
                    await (self.friend_off() if message == OFFLINE[0] else self.friend_on())
                await asyncio.sleep(PAUSE)
                await self.send(message)
            await asyncio.sleep(PAUSE)
            await self.friend_off()
            write(self.sender, type="report")
            report = json.loads(await self.replies.readline())
            self.sender.close()
            relay.close()
        finally:
            process.terminate()
            process.wait()
        return report

    def result(self, report):
        log = {row: self.texts.index(text) + 1 for row, text, _ in report["log"]}
        self.events += [(at, kind, log[row], row) for at, kind, row in report["events"]]
        self.events.sort(key=lambda e: e[0])
        # The friend's phone closes after the last message; that is the end of the run, not a break.
        end = max(i for i, e in enumerate(self.events) if e[1] == "off")
        start = self.events[0][0]
        events = [[(at - start) // 1_000_000, kind, message] + ([value] if value is not None else [])
                  for at, kind, message, value in self.events[:end]]
        seen = [text for _, text in self.screen]
        assert self.dropped and sorted(self.screen) == self.screen, "The friend sees the messages out of order"
        return dict(number=self.numbered, ask=self.asks, copies=len(seen) - len(set(seen)), missing=len(set(self.texts) - set(seen)),
                    requests=self.requests, rows=len(log), ms=events[-1][0], events=events)


def record(lang, numbered, asks):
    async def go():
        run = Run(TEXTS[lang], numbered, asks)
        return run.result(await run.play())
    return dict(lang=lang, **asyncio.run(go()))


def shape(run):
    """The order of events for each participant; two of them may act within the same millisecond."""
    of = {"send": 0, "reply": 0, "timeout": 0, "lost": 1, "save": 2, "known": 2, "nobody": 2}
    return [[e[1:] for e in run["events"] if of.get(e[1], 3) == who] for who in range(4)]


if __name__ == "__main__":
    if sys.version_info < (3, 11):
        sys.exit("Python 3.11 or newer is required")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repeat", type=int, default=0, help="record every combination this many more times and compare")
    args = parser.parse_args()
    setups = [(lang, number, ask) for lang in TEXTS for number in (False, True) for ask in (False, True)]
    runs = [record(*setup) for setup in setups]
    for run in runs:
        print({k: v for k, v in run.items() if k != "events"})
    for setup, run in zip(setups, runs):
        times = [run["ms"]]
        for _ in range(args.repeat):
            again = record(*setup)
            assert shape(again) == shape(run), f"{setup}: the run differs"
            times.append(again["ms"])
        if args.repeat:
            print(setup, f"{args.repeat} more runs are the same, {min(times)} to {max(times)} ms")
    path = LAB / "flow" / "lab.json"
    path.write_text(json.dumps(dict(recorded=date.today().isoformat(), timeout=int(TIMEOUT * 1000), texts=TEXTS, numbers=NUMBERS, runs=runs),
                               ensure_ascii=False, separators=(",", ":")) + "\n")
    print(path, path.stat().st_size)
