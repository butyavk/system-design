"""Bounded broker observations, using the same monotonic clock as the panel."""

PATIENCE_MS = 1000


def watched(job):
    # Keep the first jobs and a window well into the sustained overload.
    return 1 <= job <= 6 or 10 <= job <= 12 or 145 <= job <= 164


class BrokerTrace:
    def __init__(self, every=False):
        self.every = every
        self.jobs = {}
        self.leased = 0
        self.returned = 0

    def event(self, job, now, kind, **data):
        if self.every or watched(job):
            events = self.jobs.setdefault(job, [])
            if len(events) < 80:
                events.append((now, kind, data))

    def lease(self, row, now):
        self.leased += 1
        self.event(row["job"], now, "lease", attempt=row["deliveries"],
                   wait_ms=round((now - row["born"]) * 1000))

    def snapshot(self, waiting, outstanding, oldest, counts):
        return dict(depth=waiting, outstanding=outstanding, oldest_ms=oldest,
                    leased=self.leased, returned=self.returned,
                    **{k: counts[k] for k in ("accepted", "rejected", "completed",
                                               "expired", "retries", "dead")})
