"""Deterministic order events, routed by a stable hash of the store key."""
from collections import Counter
from zlib import crc32

from lab import config as c


def store_hash(store):
    return crc32(str(store).encode())


class Producer:
    def __init__(self, settings):
        self.s = settings
        self.total = self.cold = self.credit = 0
        self.by_store = Counter()
        self.parts = settings["partitions"]
        self.keys = [[] for _ in range(self.parts)]
        for store in range(1, 129):
            if store != c.HOT_STORE:
                self.keys[store_hash(store) % self.parts].append(store)

    def step(self, tick):
        if tick >= c.INPUT_END:
            return []
        self.credit += self.s["rate"]
        count, self.credit = divmod(self.credit, round(1 / c.TICK))
        if self.s["trigger"] == "slow" and tick == c.TRIGGER:
            count += 72
        if self.s["trigger"] == "crash" and tick == c.TRIGGER - 8:
            count += 40
        arrivals = []
        for _ in range(count):
            self.total += 1
            hot = tick >= c.TRIGGER and (self.total * 37 % 100) < self.s["hot"]
            if hot:
                store = c.HOT_STORE
                suffix = self.by_store[store] % self.s["salt"]
            else:
                partition = self.cold % self.parts
                keys = self.keys[partition]
                store = keys[(self.cold // self.parts) % len(keys)]
                self.cold += 1
                suffix = 0
            self.by_store[store] += 1
            partition = (store_hash(store) + suffix) % self.parts
            arrivals.append((partition, (self.total, store, self.by_store[store], tick)))
        return arrivals
