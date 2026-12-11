"""Soft/hard expiries, TTL jitter, and the XFetch decision."""
import math
import random

from lab.config import STALE_FOR, TTL


def entry(now, ttl, delta, swr, value):
    soft = now + ttl
    return dict(value=value, soft=soft, hard=soft + STALE_FOR if swr else soft, delta=delta)


def refreshed(now, delta, cfg, value):
    spread = cfg["jitter"] / 100
    return entry(now, TTL * random.uniform(1 - spread, 1 + spread), delta, cfg["swr"], value)


def early(now, item, beta, rng):
    # random() < 1, so 1 - random() is in (0, 1].
    return now - item["delta"] * beta * math.log(1 - rng.random()) >= item["soft"]
