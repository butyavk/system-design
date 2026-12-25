"""Run one API, broker, renderer or worker on an experiment's Unix sockets."""

import asyncio
from collections import Counter
import json
import math
from pathlib import Path
import sys
import time

from lab.config import CAPACITY, SERVICE_TIME
from lab.flow_trace import BrokerTrace
from lab.wire import call, serve


class Broker:
    def __init__(self, config):
        self.config = config
        self.jobs = {}
        self.dead = {}
        self.outcomes = {}
        self.counts = Counter()
        self.done = []
        self.latencies = []
        self.attempts = Counter()
        self.fault_attempts = Counter()
        self.overload_attempts = 0
        self.recovery = None
        self.paused = False
        self.trace = BrokerTrace(config.get("record"))

    def submit(self, job, kind, group, now):
        limit = self.config["limit"]
        if limit and len(self.jobs) >= limit:
            self.counts["rejected"] += 1
            self.trace.event(job, now, "reject", outstanding=len(self.jobs))
            return 429
        self.counts["accepted"] += 1
        self.jobs[job] = dict(job=job, kind=kind, group=group, born=now,
                              available=now, until=0, deliveries=0)
        self.trace.event(job, now, "admit")
        return 202

    def finish(self, row, outcome, now):
        job = row["job"]
        del self.jobs[job]
        self.counts[outcome] += 1
        self.outcomes[job] = dict(outcome=outcome, seconds=round(now - row["born"], 3))
        self.trace.event(job, now, outcome, elapsed_ms=round((now - row["born"]) * 1000))
        if outcome == "completed":
            self.done.append(now)
            self.latencies.append(now - row["born"])
        if outcome == "dead":
            self.dead[job] = row

    def lease(self, now):
        if self.paused:
            return None
        groups = set()
        for row in list(self.jobs.values()):
            group = row["group"]
            if self.config["fifo"] and group in groups:
                continue
            groups.add(group)
            if row["until"] > now or row["available"] > now:
                continue
            deadline = self.config["deadline"]
            if deadline and now >= row["born"] + deadline / 1000:
                self.finish(row, "expired", now)
                continue
            cap = self.config["cap"]
            if cap and row["deliveries"] >= cap:
                self.finish(row, "dead", now)
                continue
            row["deliveries"] += 1
            self.attempts[row["job"]] += 1
            if row["deliveries"] > 1:
                self.counts["retries"] += 1
            if row["kind"] == "crash" and row["deliveries"] == 2:
                self.recovery = round(now - row["first_lease"], 3)
            row.setdefault("first_lease", now)
            row["until"] = now + self.config["lease"] / 1000
            self.trace.lease(row, now)
            return dict(row)
        return None

    def settle(self, job, deliveries, result, now):
        self.trace.returned += 1
        row = self.jobs.get(job)
        if result in ("poison", "transient"):
            self.fault_attempts[result] += 1
        if result == "overload":
            self.overload_attempts += 1
        if not row or row["deliveries"] != deliveries or now >= row["until"]:
            return False
        if result == "ok":
            self.finish(row, "completed", now)
        elif (self.config["classify"] and result == "poison") or (
            self.config["cap"] and deliveries >= self.config["cap"]
        ):
            self.finish(row, "dead", now)
        else:
            delay = .05
            if self.config["classify"] and result in ("transient", "overload"):
                delay = min(.16 * 2 ** (deliveries - 1), .64)
            row.update(until=0, available=now + delay)
            self.trace.event(job, now, "retry")
        return True

    def snapshot(self, now):
        waiting = [row["born"] for row in self.jobs.values() if row["until"] <= now]
        ordered = sorted(self.latencies)

        def percentile(frac):
            if not ordered:
                return 0
            index = math.ceil(len(ordered) * frac) - 1
            return round(ordered[index], 3)

        return dict(
            **{key: self.counts[key] for key in ("accepted", "rejected", "completed", "expired", "retries")},
            depth=len(waiting), mean=round(sum(ordered) / len(ordered), 3) if ordered else 0, outstanding=len(self.jobs), oldest=round(now - min(waiting), 3) if waiting else 0,
            p50=percentile(.5), p99=percentile(.99), dlq=len(self.dead), dead_total=self.counts["dead"],
            throughput=sum(t > now - 1 for t in self.done),
            outcomes=self.outcomes, attempts=self.attempts, recovery=self.recovery,
            poison_failures=self.fault_attempts["poison"], transient_failures=self.fault_attempts["transient"],
            overload=self.overload_attempts,
        )

    async def dispatch(self, request):
        now = time.monotonic()
        match request["op"]:
            case "ping":
                return True
            case "submit":
                return self.submit(request["job"], request["kind"], request["group"], now)
            case "lease":
                return self.lease(now)
            case "settle":
                return self.settle(request["job"], request["deliveries"], request["result"], now)
            case "stats":
                return self.snapshot(now)
            case "flow":
                waiting = [row["born"] for row in self.jobs.values() if row["until"] <= now]
                oldest = round((now - min(waiting)) * 1000) if waiting else 0
                return self.trace.snapshot(len(waiting), len(self.jobs), oldest, self.counts) | {
                    "jobs": self.trace.jobs, "overload": self.overload_attempts,
                    "poison_failures": self.fault_attempts["poison"],
                }
            case "pause":
                self.paused = True
                return True
            case "redrive":
                self.paused = False
                # Redrive only what fits, with a fresh deadline and delivery budget.
                for job, row in list(self.dead.items()):
                    if self.config["limit"] and len(self.jobs) >= self.config["limit"]:
                        break
                    self.jobs[job] = dict(row, kind="normal", born=now, available=now, until=0, deliveries=0)
                    self.trace.event(job, now, "redrive")
                    del self.dead[job]
                return len(self.dead)


class Renderer:
    def __init__(self, config):
        self.config = config
        self.active = 0
        self.errors = 0
        self.writes = Counter()
        self.poison_ms = 0
        self.calls = []  # filled only when the config asks for a full record

    async def dispatch(self, request):
        if request["op"] == "ping":
            return True
        if request["op"] == "stats":
            return dict(errors=self.errors, writes=sum(self.writes.values()),
                        duplicates=sum(n - 1 for n in self.writes.values()), poison_ms=self.poison_ms)
        if request["op"] == "calls":
            return self.calls
        row, came = request["row"], time.monotonic()
        # Excess calls tie up workers before returning an error.
        if self.active >= CAPACITY:
            await asyncio.sleep(.22)
            self.errors += 1
            self.record(row, came, "overload")
            return "overload"
        self.active += 1
        try:
            kind = row["kind"]
            duration = .60 if kind == "slow" and row["deliveries"] == 1 else SERVICE_TIME
            await asyncio.sleep(duration)
            if kind == "poison":
                self.poison_ms += round(duration * 1000)
                self.errors += 1
                return "poison"
            if kind == "transient" and time.monotonic() - row["born"] < .88:
                self.errors += 1
                return "transient"
            job = row["job"]
            # The check and effect are atomic in this single event loop.
            if not self.config["idempotent"] or not self.writes[job]:
                self.writes[job] += 1
            self.record(row, came, "ok")
            return "ok"
        finally:
            self.active -= 1

    def record(self, row, came, result):
        if self.config.get("record"):
            self.calls.append((row["job"], row["deliveries"], came, time.monotonic(), result))


async def worker(directory):
    while True:
        row = await call(directory, "broker", "lease")
        if row is None:
            await asyncio.sleep(.012)
            continue
        crashed = row["kind"] == "crash" and row["deliveries"] == 1
        if crashed:
            # Start a renderer call, then exit before its write or the broker ACK.
            # The renderer has no transaction with the worker and may still finish.
            render = asyncio.create_task(call(directory, "renderer", "render", row=row))
            await asyncio.sleep(.06)
            render.cancel()
            sys.exit(42)
        result = await call(directory, "renderer", "render", row=row)
        await call(directory, "broker", "settle", job=row["job"],
                   deliveries=row["deliveries"], result=result)


async def main(directory, service):
    config = json.loads((directory / "config.json").read_text())

    if service == "api":
        import uvicorn

        from lab.api import application

        server = uvicorn.Server(uvicorn.Config(application(directory), uds=str(directory / "api.sock"),
                                               log_level="warning"))
        await server.serve()
        return
    if service == "worker":
        await worker(directory)
        return
    services = {"broker": lambda: Broker(config).dispatch,
                "renderer": lambda: Renderer(config).dispatch}
    async with await serve(directory, service, services[service]()) as server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main(Path(sys.argv[1]), sys.argv[2]))
