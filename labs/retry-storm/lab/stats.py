# Per-second counters for the last few minutes. Every process keeps its own and serves them at /stats.
import collections
import time

KEEP = 300


class Series:
    def __init__(self) -> None:
        self.totals = collections.Counter()
        self.buckets: "collections.OrderedDict[int, collections.defaultdict]" = collections.OrderedDict()

    def _bucket(self) -> collections.defaultdict:
        second = int(time.time())
        bucket = self.buckets.get(second)
        if bucket is None:
            bucket = self.buckets[second] = collections.defaultdict(float)
            while len(self.buckets) > KEEP:
                self.buckets.popitem(last=False)
        return bucket

    def add(self, name: str, n: float = 1) -> None:
        self._bucket()[name] += n
        self.totals[name] += n

    def peak(self, name: str, value: float) -> None:
        """Keeps the largest value seen in the current second (a gauge such as the queue length)."""
        bucket = self._bucket()
        bucket[name] = max(bucket[name], value)

    def since(self, second: int) -> dict:
        return {s: dict(c) for s, c in self.buckets.items() if s >= second}

    def clear(self) -> None:
        self.buckets.clear()
        self.totals.clear()
