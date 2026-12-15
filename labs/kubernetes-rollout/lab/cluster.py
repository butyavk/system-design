"""A model of a Deployment, its kubelet and a Service, driving real pod processes.

The controller starts and stops `lab.pod` processes, probes them over HTTP, keeps the
Service endpoint list, sends SIGTERM and then SIGKILL after the grace period, and kills
a pod whose reported memory exceeds its limit (OOMKilled). A crashed container restarts
at once the first time and after a growing back-off on repeated crashes (CrashLoopBackOff).
The traffic generator sends every request through the Service's current view of the
endpoints, round robin; every SLOW_EVERY-th request is a slow one.
"""
import asyncio
import json
import os
from pathlib import Path
import signal
import sys
import time

from . import config as c

LAB = Path(__file__).resolve().parents[1]
DIRECTORY = Path(os.environ.get("LAB_RUN", ".run"))


async def http_get(path, socket_path, timeout_ms):
    """Return (status, body) or raise OSError/EOFError/TimeoutError."""
    async with asyncio.timeout(timeout_ms / 1000):
        reader, writer = await asyncio.open_unix_connection(socket_path)
        try:
            writer.write(f"GET {path} HTTP/1.0\r\n\r\n".encode())
            await writer.drain()
            head = await reader.readline()
            if not head:
                raise EOFError("connection closed")
            status = int(head.split()[1])
            while (await reader.readline()).strip():
                pass
            body = await reader.read()
            return status, json.loads(body) if body else {}
        finally:
            writer.close()


class Pod:
    """The controller's record of one pod slot. A restart keeps the slot and its name."""

    def __init__(self, cluster, name, version):
        self.cluster, self.name, self.version = cluster, name, version
        self.socket = DIRECTORY / f"{name}.sock"
        self.process = None
        self.phase = "pending"       # pending, starting, running, backoff, terminating, gone
        self.created = None
        self.started = None          # when the current container started
        self.warm = False
        self.ready = False
        self.ready_since = None
        self.terminating = False
        self.sigterm_sent = False
        self.killed_reason = None
        self.crashes = 0             # containers that died: OOMKilled or killed by the liveness probe
        self.last_crash = None       # "oom" or "liveness": why the latest container died
        self.restarts = 0            # containers the kubelet actually started again
        self.mem = 0
        self.oom_mem = 0
        self.inflight = 0            # requests sent to this pod and not yet answered
        self.at_term = 0
        self.probe_fails = 0
        self.fails_since_start = 0
        self.counts = {"cold": 0, "refused": 0, "dropped": 0, "oom": 0, "served": 0}
        self.events = []             # lifecycle events for the trace
        self.tasks = []

    def note(self, kind, **data):
        self.events.append((self.cluster.now(), kind, data))

    def available(self):
        if not self.ready or self.terminating:
            return False
        hold = c.MIN_READY_MS if self.cluster.settings["min_ready"] else 0
        return self.cluster.now() - self.ready_since >= hold

    def alive(self):
        return self.process is not None and self.process.returncode is None

    def can_serve(self):
        return self.alive() and self.warm and not (self.sigterm_sent and self.cluster.settings["drain"])

    async def start(self):
        self.phase = "starting"
        self.warm = self.ready = False
        self.killed_reason = None
        self.sigterm_sent = False
        self.started = self.cluster.now()
        self.fails_since_start = 0
        base, per = c.MEMORY[self.version]
        args = [sys.executable, "-m", "lab.pod", "--name", self.name, "--version", self.version,
                "--socket", str(self.socket), "--warmup", str(c.WARMUP_MS), "--service", str(c.SERVICE_MS),
                "--base", str(base), "--per", str(per), "--controller", str(os.getpid())]
        if self.cluster.settings["drain"]:
            args.append("--drain")
        self.socket.unlink(missing_ok=True)
        self.process = await asyncio.create_subprocess_exec(*args, cwd=LAB, start_new_session=True)
        self.tasks = [asyncio.create_task(self.kubelet())]

    def kill(self, sig):
        if self.alive():
            try:
                self.process.send_signal(sig)
            except ProcessLookupError:
                pass

    async def wait_exit(self, timeout_ms):
        try:
            async with asyncio.timeout(timeout_ms / 1000):
                await self.process.wait()
            return True
        except TimeoutError:
            return False

    async def kubelet(self):
        """Probes and memory accounting for the current container."""
        settings = self.cluster.settings
        last_readiness = last_liveness = -10 ** 9
        liveness_failures = 0
        while self.alive():
            now = self.cluster.now()
            try:
                status, stats = await http_get("/stats", self.socket, c.PROBE_TIMEOUT_MS)
                if status == 200:
                    self.mem = stats["mem"]
                    self.warm = stats["warm"]
                    if self.phase == "starting":
                        self.phase = "running"
                        self.note("started")
                        if not settings["readiness"]:
                            # Without a readiness probe a running container counts as ready.
                            self.set_ready(True)
                    if self.mem > settings["limit"] and not self.terminating:
                        await self.oom_kill()
                        return
            except (OSError, EOFError, TimeoutError, ValueError, KeyError):
                pass
            if self.phase == "running" and settings["readiness"] and now - last_readiness >= c.PROBE_PERIOD_MS:
                last_readiness = now
                ok = await self.probe("/ready")
                if not ok and not self.terminating:
                    self.probe_fails += 1
                    self.fails_since_start += 1
                    if self.fails_since_start == 1 or self.ready:
                        self.note("probe-fail", fails=self.fails_since_start)
                if not self.terminating:
                    self.set_ready(ok)
            if self.phase == "running" and settings["liveness"] and now - last_liveness >= c.LIVENESS_PERIOD_MS:
                last_liveness = now
                if await self.probe("/healthz"):
                    liveness_failures = 0
                else:
                    liveness_failures += 1
                    if liveness_failures >= c.LIVENESS_FAILURES and not self.terminating:
                        self.note("liveness-fail", fails=liveness_failures)
                        await self.liveness_kill()
                        return
            await asyncio.sleep(c.MEMORY_POLL_MS / 1000)

    async def probe(self, path):
        try:
            status, _ = await http_get(path, self.socket, c.PROBE_TIMEOUT_MS)
            self.cluster.probes += 1
            return status == 200
        except (OSError, EOFError, TimeoutError, ValueError):
            self.cluster.probes += 1
            return False

    def set_ready(self, ready):
        if ready == self.ready:
            return
        self.ready = ready
        if ready:
            self.ready_since = self.cluster.now()
            self.note("ready", probe=self.cluster.settings["readiness"], fails=self.fails_since_start)
            self.cluster.endpoints_change(self, True)
        else:
            self.cluster.endpoints_change(self, False)

    async def oom_kill(self):
        """The kernel kills the container at once: no preStop, no SIGTERM, no grace period."""
        self.oom_mem = self.mem
        self.killed_reason = self.last_crash = "oom"
        self.crashes += 1
        self.note("oomkilled", mem=self.mem, limit=self.cluster.settings["limit"], crashes=self.crashes)
        self.cluster.signals += 1
        self.kill(signal.SIGKILL)
        await self.process.wait()
        await self.restart()

    async def liveness_kill(self):
        """The kubelet stops the container like any other: preStop, SIGTERM, grace period, SIGKILL."""
        self.killed_reason = "liveness"
        began = self.cluster.now()
        if self.cluster.settings["prestop"]:
            self.note("prestop", wait=c.PRESTOP_MS)
            await asyncio.sleep(c.PRESTOP_MS / 1000)
        self.sigterm_sent = True
        self.cluster.signals += 1
        self.note("sigterm", inflight=self.inflight)
        self.kill(signal.SIGTERM)
        if not await self.wait_exit(c.GRACE_MS - (self.cluster.now() - began)):
            self.cluster.signals += 1
            self.note("sigkill", grace=c.GRACE_MS)
            self.kill(signal.SIGKILL)
            await self.process.wait()
        # The container counts as crashed once it has actually exited.
        self.last_crash = "liveness"
        self.crashes += 1
        await self.restart()

    async def restart(self):
        """restartPolicy: Always. The first crash restarts at once, repeated ones back off."""
        self.set_ready(False)
        self.warm = False
        self.phase = "backoff"
        delay = c.BACKOFF_MS[min(self.crashes - 1, len(c.BACKOFF_MS) - 1)]
        if delay:
            self.note("backoff", delay=delay)
            await asyncio.sleep(delay / 1000)
        if self.terminating or self.cluster.stopped:
            self.phase = "gone"
            return
        await self.start()
        # The restart count grows only once the container process runs again, as in kubectl.
        self.restarts += 1
        self.cluster.restarts += 1
        self.note("restart", restarts=self.restarts)

    async def terminate(self):
        """Pod deletion: leave the endpoints, run preStop, SIGTERM, wait, SIGKILL."""
        settings = self.cluster.settings
        self.terminating = True
        self.phase = "terminating"
        self.note("terminate")
        self.ready = False
        self.cluster.endpoints_change(self, False)
        began = self.cluster.now()
        if settings["prestop"]:
            self.note("prestop", wait=c.PRESTOP_MS)
            await asyncio.sleep(c.PRESTOP_MS / 1000)
        self.at_term = self.inflight
        self.sigterm_sent = True
        self.cluster.signals += 1
        self.note("sigterm", inflight=self.at_term)
        self.kill(signal.SIGTERM)
        if self.process and not await self.wait_exit(c.GRACE_MS - (self.cluster.now() - began)):
            self.cluster.signals += 1
            self.note("sigkill", grace=c.GRACE_MS)
            self.kill(signal.SIGKILL)
            await self.process.wait()
        await asyncio.sleep(.05)   # let the clients see the closed connections
        self.note("exit", dropped=self.counts["dropped"])
        self.phase = "gone"
        self.warm = False


class Cluster:
    def __init__(self, settings, recorder):
        self.settings = settings
        self.recorder = recorder
        self.start = None
        self.stopped = False
        self.pods = {}
        self.view = set()           # endpoints as the Service proxies currently see them
        self.round_robin = 0
        self.probes = self.signals = self.restarts = 0
        self.endpoint_updates = 0
        self.rolled = False
        self.complete_at = None
        self.deadline_at = None
        self.progress_at = None     # last time the rollout made progress
        self.status = None          # (new pods, ready new pods, available new pods, old pods)
        self.events = []            # controller-level events (rollout start, deadline)
        self.terminations = []
        self.sent = 0
        self.end = None

    def now(self):
        if self.start is None:
            return 0
        if self.end is not None:
            return self.end
        return int((time.monotonic() - self.start) * 1000)

    def endpoints_change(self, pod, add):
        def apply():
            if add and pod.ready and not pod.terminating:
                self.view.add(pod.name)
            elif not add:
                self.view.discard(pod.name)
            else:
                return
            self.endpoint_updates += 1
            pod.note("endpoint-add" if add else "endpoint-remove", endpoints=len(self.view))

        if self.start is None:
            apply()
        else:
            asyncio.get_running_loop().call_later(c.ENDPOINT_DELAY_MS / 1000, apply)

    async def prepare(self):
        """Start the old version and wait until every replica is warm and in the Service."""
        DIRECTORY.mkdir(exist_ok=True)
        for i in range(c.REPLICAS):
            pod = Pod(self, c.PODS[i], "v1")
            self.pods[pod.name] = pod
            await pod.start()
        async with asyncio.timeout(15):
            while not all(p.ready and p.warm for p in self.pods.values()):
                for pod in self.pods.values():
                    if self.settings["readiness"] and pod.phase == "running" and pod.warm:
                        pod.set_ready(True)
                await asyncio.sleep(.05)
        for pod in self.pods.values():
            pod.events.clear()
            pod.probe_fails = 0
            pod.ready_since = -c.MIN_READY_MS

    async def shutdown(self):
        self.stopped = True
        for task in self.terminations:
            task.cancel()
        for pod in self.pods.values():
            for task in pod.tasks:
                task.cancel()
            pod.kill(signal.SIGKILL)
        for pod in self.pods.values():
            if pod.process:
                await pod.process.wait()
            pod.socket.unlink(missing_ok=True)

    def new_pods(self):
        return [p for p in self.pods.values() if p.version == "v2" and not p.terminating]

    def old_pods(self):
        return [p for p in self.pods.values() if p.version == "v1" and not p.terminating]

    async def reconcile(self):
        """The Deployment controller with maxSurge and maxUnavailable."""
        while not self.stopped:
            now = self.now()
            if not self.rolled and now >= c.TRIGGER_MS:
                self.rolled = True
                self.progress_at = now
                self.events.append((now, "rollout", {}))
            if self.rolled and self.complete_at is None:
                new, old = self.new_pods(), self.old_pods()
                # Progress as the Deployment controller sees it: more new pods, more of them
                # ready or available, or fewer old pods.
                status = (len(new), sum(p.ready for p in new), sum(p.available() for p in new), -len(old))
                if self.status is not None and any(a > b for a, b in zip(status, self.status)):
                    self.progress_at = now
                self.status = status
                if len(new) < c.REPLICAS and len(new) + len(old) < c.REPLICAS + c.MAX_SURGE:
                    pod = Pod(self, c.PODS[c.REPLICAS + len(new)], "v2")
                    self.pods[pod.name] = pod
                    pod.created = now
                    pod.note("create")
                    await pod.start()
                    continue
                available = sum(p.available() for p in new + old)
                if old and available > c.REPLICAS - c.MAX_UNAVAILABLE:
                    victim = old[0]
                    victim.terminating = True
                    self.terminations.append(asyncio.create_task(victim.terminate()))
                    continue
                if not old and len(new) == c.REPLICAS and all(p.available() for p in new):
                    self.complete_at = now
                    self.events.append((now, "complete", {}))
                if (self.deadline_at is None and self.complete_at is None
                        and now - self.progress_at >= c.PROGRESS_DEADLINE_MS):
                    self.deadline_at = now
                    self.events.append((now, "deadline", {}))
            await asyncio.sleep(.02)

    async def request(self, serial, sent):
        """One client request through the Service to a pod."""
        rec = self.recorder
        if not self.view:
            rec.reply(serial, sent, None, self.now(), "no-endpoints")
            return
        names = sorted(self.view)
        pod = self.pods[names[self.round_robin % len(names)]]
        self.round_robin += 1
        pod.inflight += 1
        result = None
        ms = c.SLOW_MS if serial % c.SLOW_EVERY == c.SLOW_EVERY - 1 else c.SERVICE_MS
        try:
            status, _ = await http_get(f"/work?id={serial}&ms={ms}", pod.socket, c.CLIENT_TIMEOUT_MS)
            result = "ok" if status == 200 else "cold"
        except (ConnectionRefusedError, FileNotFoundError):
            result = "refused"
        except TimeoutError:
            result = "timeout"
        except (OSError, EOFError, ValueError, IndexError):
            result = "oom" if pod.killed_reason == "oom" else "dropped"
        finally:
            pod.inflight -= 1
        key = {"ok": "served"}.get(result, result)
        if key in pod.counts:
            pod.counts[key] += 1
        rec.reply(serial, sent, pod.name, self.now(), result)

    async def run(self):
        self.start = time.monotonic()
        self.recorder.started(self)
        controller = asyncio.create_task(self.reconcile())
        jobs = set()
        serial = 0
        next_sample = 0
        try:
            while True:
                now = self.now()
                if now >= c.MAX_MS:
                    break
                while serial * 1000 / c.RATE <= now:
                    jobs.add(asyncio.create_task(self.request(serial, int(serial * 1000 / c.RATE))))
                    serial += 1
                    self.sent = serial
                if now >= next_sample:
                    self.recorder.sample(self, now)
                    next_sample += c.SAMPLE_MS
                for job in [j for j in jobs if j.done()]:
                    jobs.discard(job)
                    job.result()
                await asyncio.sleep(.004)
            if jobs:
                await asyncio.wait(jobs, timeout=c.CLIENT_TIMEOUT_MS / 1000 + 1)
            self.recorder.sample(self, self.now())
        finally:
            self.end = self.now()
            controller.cancel()
            await asyncio.gather(controller, return_exceptions=True)
            for job in jobs:
                job.cancel()
            await asyncio.gather(*jobs, return_exceptions=True)
