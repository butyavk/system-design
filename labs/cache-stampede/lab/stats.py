"""Per-second user samples, bucketed by send time relative to the trigger."""
import math
from collections import Counter

from lab.config import REQUEST_TIMEOUT

ERRORS = {"db_reject", "timeout", "shed", "unavailable"}


def percentile(samples, p):
    return sorted(samples)[math.ceil(len(samples) * p) - 1] if samples else 0


class Series:
    def __init__(self):
        self.buckets = {}
        # Only generated, first-time item reads at the trigger. Match the same
        # synthetic item in the two runs instead of attributing every failure to it.
        self.cold_reads = {}
        self.paths = {}
        self.hot_latencies = []

    def start(self, second, hot=False):
        row, _, _ = self.buckets.setdefault(second, (Counter(), [], []))
        row["issued"] += 1
        if hot:
            row["phone_issued"] += 1

    def add(self, second, status, latency, age, hot, from_lease=False):
        row, samples, ages = self.buckets.setdefault(second, (Counter(), [], []))
        row["sent"] += 1
        row[status] += 1
        if from_lease:
            row["lease_reuse"] += 1
        if hot:
            if second >= 0:
                # Penalize failed reads only in hot-key p99. Keep raw bucket timings.
                self.hot_latencies.append((REQUEST_TIMEOUT if status in ERRORS else latency) * 1000)
            row["hot_" + status] += 1
            if from_lease:
                row["phone_reuse"] += 1
        samples.append(latency * 1000)
        if status == "stale":
            ages.append(age * 1000)

    def hot_p99(self):
        return round(percentile(self.hot_latencies, .99), 2)

    def rows(self):
        return {
            second: dict(row, p50=round(percentile(samples, .50), 2),
                         p99=round(percentile(samples, .99), 2),
                         max_ms=round(max(samples, default=0), 2),
                         stale_ms=round(max(ages, default=0), 2))
            for second, (row, samples, ages) in self.buckets.items()
        }
