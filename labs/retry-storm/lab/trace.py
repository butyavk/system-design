"""Bounded request-event logs; the lab processes share a monotonic clock."""

from collections import deque
from itertools import islice
import time

HEADER = "X-Lab-Trace"


class TraceLog:
    def __init__(self):
        self.events = deque(maxlen=4096)
        self.cursor = 0

    def add(self, trace, event, **data):
        if trace:
            self.events.append((trace, time.monotonic(), event, data))
            self.cursor += 1

    def read(self, after):
        start = max(0, len(self.events) - max(0, self.cursor - after))
        return {"cursor": self.cursor, "events": list(islice(self.events, start, None))}
