"""One player with a manifest, a DNS cache and a two-segment playback buffer."""
from collections import Counter, deque

from lab import config as c


class Player:
    def __init__(self, number, settings):
        self.number = number
        self.settings = settings
        # Spread segment requests across the failure instead of aligning
        # every viewer on the same two-second download cadence.
        join_window = 20 if settings["event"] == "down" else 3
        self.join = c.PREMIERE + number % join_window
        self.edge = None
        self.backup = None
        self.expiry = 0
        self.pending = None
        self.retry = 0
        self.key = "manifest"
        self.segment = 0
        self.quality = "high"
        self.buffer = deque()
        self.buffered = 0
        self.played = Counter()
        self.first = None
        self.first_hit = None
        self.stalls = 0
        self.stall_ticks = 0
        self.stalling = False
        self.errors = 0

    def advance(self, tick, response):
        if tick < self.join:
            return None
        if response:
            if self.pending is None:
                raise RuntimeError("Reply without a pending request")
            if "edge" in response:
                self.edge, self.expiry = response["edge"], response["expiry"]
                self.backup = response.get("backup")
            elif not response["ok"]:
                self.errors += 1
                if self.backup:
                    self.edge, self.backup = self.backup, None
                else:
                    self.retry = tick + 3 + self.number % 7
            elif self.key == "manifest":
                self.key = None
            else:
                quality = self.key.split(":")[1]
                self.buffer.append([quality, c.SEGMENT_TICKS])
                self.buffered += c.SEGMENT_TICKS
                self.segment += 1
                if self.first is None:
                    self.first = tick - self.join
                    self.first_hit = response["hit"]
                if self.settings["abr"] == "on":
                    rate = c.size(self.key) / ((tick - self.pending) * c.TICK)
                    self.quality = next((name for name in reversed(c.SIZES)
                                         if c.SIZES[name] <= rate * 2 * .8), "low")
                self.key = None
            self.pending = None

        if self.buffer:
            quality, _ = self.buffer[0]
            self.played[quality] += 1
            self.buffer[0][1] -= 1
            self.buffered -= 1
            if self.buffer[0][1] == 0:
                self.buffer.popleft()
            self.stalling = False
        elif self.first is not None and self.segment < c.SEGMENTS:
            self.stalls += not self.stalling
            self.stall_ticks += 1
            self.stalling = True

        if self.pending is not None or tick < self.retry or self.segment == c.SEGMENTS:
            return None
        if self.key is None and self.buffered + c.SEGMENT_TICKS > c.BUFFER:
            return None
        if tick >= self.expiry:
            self.pending = tick
            return dict(to="dns", src="panel", id=self.number, initial=self.edge is None)
        if self.key is None:
            self.key = f"{self.segment}:{self.quality}"
        self.pending = tick
        return dict(to=self.edge, src="panel", id=self.number, key=self.key)
