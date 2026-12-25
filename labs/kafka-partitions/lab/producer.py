"""Deterministic order events, routed by a stable hash of the store key."""
from collections import Counter
import random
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


class StepProducer:
    """Orders that send three events each: created, paid, shipped. `route` picks the partition."""

    def __init__(self, settings, seed):
        rng = random.Random(seed)
        cold = [store for store in range(1, 10) if store != c.HOT_STORE]
        orders = [(rng.randrange(20, c.SALE_END), c.HOT_STORE) for _ in range(c.HOT_ORDERS)]
        orders += [(rng.randrange(c.SALE_END), cold[i % len(cold)]) for i in range(c.COLD_ORDERS)]
        self.stores, events = [], []
        for order, (tick, store) in enumerate(sorted(orders)):
            self.stores.append(store)
            for step in range(3):
                events.append((tick, order, step, store))
                tick += rng.randint(*c.STEP_GAP)
        self.events = sorted(events)
        self.route, self.parts = settings["route"], settings["partitions"]
        self.by_store = Counter()
        self.total = 0

    def step(self, tick):
        arrivals = []
        while self.total < len(self.events) and self.events[self.total][0] == tick:
            _, order, step, store = self.events[self.total]
            index = {"store": store_hash(store), "order": store_hash(order), "any": self.total}[self.route]
            self.total += 1
            self.by_store[store] += 1
            arrivals.append((index % self.parts, (self.total, store, self.by_store[store], tick, order, step)))
        return arrivals
