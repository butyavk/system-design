"""Measurements of one run, translated to the shared flow format (labs/guide/flow/SPEC.md)."""
import math
from collections import deque
from datetime import date

from . import config as c

LABELS = {
    "round-robin": ["Round robin, 3 backends", "Круговой обход, 3 бэкенда"],
    "least-outstanding": ["Least outstanding requests", "Меньше всего незавершённых"],
    "autoscale": ["Autoscaling by queue", "Автомасштабирование по очереди"],
    "p2c": ["Power of two choices", "Лучший из двух случайных"],
    "random": ["Random choice", "Случайный выбор"],
    "no-autoscale": ["Traffic spike, no autoscaling", "Всплеск без автомасштабирования"],
    "custom": ["Custom settings", "Свои настройки"],
}
ROLES = {"round-robin": "before", "least-outstanding": "after"}
COMPARE = [
    {"before": "round-robin", "after": "least-outstanding",
     "metrics": ["p99", "p50", "mean", "timeouts", "peak_waiting", "slow_share"]},
    {"before": "least-outstanding", "after": "autoscale",
     "metrics": ["p99", "timeouts", "peak_waiting", "peak_ready"]},
]


def node(node_id, kind, en, ru, col, row=0, **fields):
    return dict(id=node_id, kind=kind, label=[en, ru], col=col, row=row, **fields)


def gauge(key, en, ru, style="number", **fields):
    return dict(key=key, label=[en, ru], style=style, **fields)


def edge(edge_id, start, end, en, ru):
    return {"id": edge_id, "from": start, "to": end, "label": [en, ru]}


TOPOLOGY = {
    "groups": {"backends": [f"{c.BACKENDS} backends", f"{c.BACKENDS} бэкендов"]},
    "nodes": [
        node("clients", "clients", "Load generator", "Генератор нагрузки", 0,
             gauges=[gauge("rate", "Requests/s", "Запросов/с")]),
        node("balancer", "gateway", "Load balancer", "Балансировщик", 1,
             gauges=[gauge("outstanding", "Unfinished", "Не завершено")]),
        # The box is a node with the group's id; each backend is a replica inside it.
        node("backends", "service", "Backends", "Бэкенды", 2,
             gauges=[gauge("ready", "In the pool", "В пуле")]),
        *(node(f"backend-{i}", "service", f"Backend {i}", f"Бэкенд {i}", 2, group="backends",
               gauges=[gauge("busy", "Busy", "Заняты", "slots", max=c.SLOTS),
                       gauge("waiting", "Waiting", "Ждут", "bar", max=40)])
          for i in range(1, c.BACKENDS + 1)),
        node("autoscaler", "worker", "Autoscaler", "Автоскейлер", 2, 1,
             gauges=[gauge("warming", "Warming up", "Прогреваются")]),
    ],
    "edges": [
        edge("traffic", "clients", "balancer", "Requests", "Запросы"),
        edge("requests", "balancer", "backends", "Routed", "Распределено"),
        edge("control", "autoscaler", "backends", "Add or remove", "Добавить или убрать"),
    ],
}


def vocab(en, ru, **fields):
    return dict(text=[en, ru], **fields)


VOCAB = {
    "send": vocab("The load generator sends a request.", "Генератор нагрузки отправляет запрос."),
    "route": vocab("The balancer picks backend {backend}. It has {outstanding} unfinished "
                   "{outstanding|request|requests}.",
                   "Балансировщик выбирает бэкенд {backend}. У него {outstanding} "
                   "{outstanding|незавершённый запрос|незавершённых запроса|незавершённых запросов}."),
    "wait": vocab("Both slots are busy. The request waits in line at position {position}.",
                  "Оба слота заняты. Запрос ждёт в очереди, место {position}.", tone="warn"),
    "work": vocab("A slot takes the request. The work takes {service_ms} ms.",
                  "Слот берёт запрос. Работа занимает {service_ms} мс."),
    "done": vocab("The backend replies to the balancer.", "Бэкенд отвечает балансировщику."),
    "reply": vocab("The client gets a reply after {ms} ms.", "Клиент получает ответ через {ms} мс.", tone="good"),
    "timeout": vocab("The balancer stops waiting after {ms} ms and returns an error.",
                     "Через {ms} мс балансировщик перестаёт ждать и возвращает ошибку.", tone="bad"),
    "no_backend": vocab("No backend is healthy. The balancer refuses the request.",
                        "Нет ни одного здорового бэкенда. Балансировщик отклоняет запрос.", tone="bad"),
    "refused": vocab("Backend {backend} is out of service and refuses the request. The balancer returns an error "
                     "after {ms} ms.",
                     "Бэкенд {backend} выведен из работы и отклоняет запрос. Через {ms} мс балансировщик "
                     "возвращает ошибку.", tone="bad"),
    "unreachable": vocab("The balancer cannot reach backend {backend} and returns an error after {ms} ms.",
                         "Балансировщик не может связаться с бэкендом {backend} и через {ms} мс возвращает ошибку.",
                         tone="bad"),
    "no_reply": vocab("The balancer does not answer. The client gives up.",
                      "Балансировщик не отвечает. Клиент перестаёт ждать.", tone="bad"),
}


def metric(key, en, ru, better, **fields):
    return dict(key=key, label=[en, ru], better=better, **fields)


METRICS = [
    metric("p99", "p99 latency, ms", "Задержка p99, мс", "lower", chart=True),
    metric("p50", "Median latency (p50), ms", "Медианная задержка (p50), мс", "lower", chart=True),
    metric("waiting", "Requests waiting at backends", "Запросов ждут на бэкендах", "lower", chart=True),
    metric("ready", "Backends in the balancer pool", "Бэкендов в пуле балансировщика", "none", chart=True),
    metric("errors", "Timed-out requests so far", "Тайм-аутов к этому моменту", "lower", chart=True),
    metric("timeouts", "Timed-out requests", "Запросов с тайм-аутом", "lower"),
    metric("mean", "Mean latency, ms", "Средняя задержка, мс", "lower"),
    metric("peak_waiting", "Longest line at one backend", "Самая длинная очередь у одного бэкенда", "lower"),
    metric("slow_share", "Share of requests sent to backend 2, %", "Доля запросов на бэкенд 2, %", "lower"),
    metric("peak_ready", "Most backends in the pool", "Больше всего бэкендов в пуле", "none"),
]


def percentile(values, p):
    if not values:
        return 0
    ordered = sorted(values)
    return ordered[math.ceil(len(ordered) * p) - 1]


class FlowRun:
    """Collects requests, readings and autoscaler actions while a run is active."""

    def __init__(self, preset, cfg):
        self.id = preset or "custom"
        self.cfg = cfg
        self.duration = c.duration_ms(cfg)
        self.records = []
        self.samples = []
        self.actions = []           # (t, "out" | "in", backend index)
        self.recent = deque()       # (finish t, latency ms) for the rolling percentiles
        self.sent = self.replied = self.timeouts = self.failed = self.seen_failures = 0
        self.joined = {}
        self.warm = {}              # backend index -> when its warm-up ended (the process is ready)
        self.low_since = []         # for each scale-in: when the line became short
        self.lag_ms = 0             # how late the load generator sent its latest-sent request
        self.tick_gap_ms = 0        # the longest pause between two autoscaler ticks
        self.ended = False

    # ---- requests ----
    def send(self):
        self.sent += 1

    def finish(self, serial, sent_t, status, reply):
        self.replied += 1
        events = reply.get("events", [])
        end = events[-1] if events else None
        latency = end["data"]["ms"] if end and "data" in end else None
        finish_t = end["t"] if end else sent_t
        if latency is None:
            latency = max(0, finish_t - sent_t)
        outcome = "ok" if status == 200 else "timeout" if status == 504 else "error"
        # A timeout means a backend did not reply in time. A refusal or a broken connection is not one.
        if outcome == "timeout":
            self.timeouts += 1
        elif outcome == "error":
            self.failed += 1
        self.recent.append((finish_t, latency))
        self.records.append(dict(serial=serial, t=sent_t, backend=reply.get("backend"), outcome=outcome,
                                 ms=latency, events=[dict(t=sent_t, type="send", at="clients", to="balancer"),
                                                     *events]))

    # ---- readings ----
    def sample(self, t, backends, balancer, rate):
        while self.recent and self.recent[0][0] < t - 1000:
            self.recent.popleft()
        window = [ms for _, ms in self.recent]
        errors = self.timeouts
        failures = self.timeouts + self.failed
        nodes = {}
        waiting_total = 0
        ready = 0
        warming = 0
        pool = set(balancer["healthy"])
        for i, stats in enumerate(backends, start=1):
            status = stats["status"]
            warming += status == "warming"
            waiting_total += stats["waiting"]
            if stats.get("ready_ms") is not None and i > c.START:
                self.warm.setdefault(i, stats["ready_ms"])
            if status == "standby":
                state = "idle"
            elif status in ("warming", "draining") or i not in pool:
                # Warming up, draining, or warmed up but not yet added by a health check.
                state = "warn"
            elif stats["waiting"] >= 2 * c.SCALE_OUT_QUEUE:
                state = "bad"
            elif stats["waiting"] >= c.SCALE_OUT_QUEUE:
                state = "warn"
            else:
                state = "ok"
            reading = dict(busy=stats["busy"], waiting=stats["waiting"], state=state)
            if status != "standby":
                reading["service_ms"] = stats["service_ms"]
            nodes[f"backend-{i}"] = reading
        # "Ready" on the diagram means the balancer routes to it, not that the process has warmed up.
        ready = len(pool)
        outstanding = sum(balancer["outstanding"].values())
        failing = failures > self.seen_failures
        self.seen_failures = failures
        nodes["clients"] = dict(rate=rate, state="bad" if failing else "ok")
        nodes["balancer"] = dict(outstanding=outstanding,
                                 state="warn" if waiting_total >= c.SCALE_OUT_QUEUE * max(ready, 1) else "ok")
        # A neutral box: each backend shows its own state, and standby backends stay grey.
        nodes["backends"] = dict(ready=ready, state="idle")
        nodes["autoscaler"] = dict(warming=warming,
                                   state="idle" if not self.cfg["autoscale"] else "warn" if warming else "ok")
        for index in balancer["joined"]:
            self.joined.setdefault(int(index), balancer["joined"][index])
        routed = sum(balancer["routed"].values())
        returned = sum(balancer["returned"].values())
        added = sum(1 for i in self.joined if i > c.START)
        self.samples.append(dict(
            t=t, nodes=nodes,
            edges={
                "traffic": dict(out=self.sent, back=self.replied, state="bad" if failing else "ok"),
                "requests": dict(out=routed, back=returned,
                                 state="bad" if failing else "warn" if waiting_total else "ok"),
                "control": dict(out=len(self.actions), back=added,
                                state="warn" if warming else "ok" if self.actions else "idle"),
            },
            series=dict(p99=percentile(window, .99), p50=percentile(window, .50), errors=errors,
                        waiting=waiting_total, ready=ready),
        ))

    # ---- the finished document ----
    def totals(self):
        latencies = [r["ms"] for r in self.records]
        per_backend = {i: 0 for i in range(1, c.BACKENDS + 1)}
        for r in self.records:
            if r["backend"]:
                per_backend[r["backend"]] += 1
        peaks = {i: max((s["nodes"][f"backend-{i}"]["waiting"] for s in self.samples), default=0)
                 for i in range(1, c.BACKENDS + 1)}
        busiest = max(peaks, key=lambda i: (peaks[i], -i))
        p50, p99 = percentile(latencies, .50), percentile(latencies, .99)
        totals = dict(
            requests=len(self.records), timeouts=self.timeouts, failed=self.failed, p50=p50, p99=p99,
            mean=round(sum(latencies) / len(latencies)) if latencies else 0,
            tail_ratio=round(p99 / p50, 1) if p50 else 0,
            timeout_share=round(100 * self.timeouts / max(1, len(self.records))),
            slow_share=round(100 * per_backend[c.SLOW] / max(1, len(self.records))),
            slow_requests=per_backend[c.SLOW],
            peak_waiting=max(peaks.values()), busiest_backend=busiest, slow_peak=peaks[c.SLOW],
            fast_peak=max(v for i, v in peaks.items() if i != c.SLOW),
            peak_ready=max((s["series"]["ready"] for s in self.samples), default=0),
            ready=self.samples[-1]["series"]["ready"] if self.samples else 0,
            errors=self.timeouts, waiting=self.samples[-1]["series"]["waiting"] if self.samples else 0,
            rate=c.RATE, peak_rate=c.PEAK_RATE, timeout_ms=c.TIMEOUT_MS,
        )
        outs = [(t, i) for t, kind, i in self.actions if kind == "out"]
        ins = [(t, i) for t, kind, i in self.actions if kind == "in"]
        seconds = lambda value: round(value / 1000, 1)
        if outs:
            first_out, first_backend = outs[0]
            first_traffic = min((e["t"] for r in self.records for e in r["events"]
                                 if e["type"] == "route" and e["data"]["backend"] == first_backend),
                                default=None)
            totals.update(scale_out_at=first_out, scale_out_s=seconds(first_out), first_backend=first_backend,
                          added=len(outs))
            warm = self.warm.get(first_backend)
            joined = self.joined.get(first_backend)
            if warm is not None:
                totals.update(warm_at=warm, warm_ms=warm - first_out, warm_s=seconds(warm - first_out))
            if joined is not None:
                totals.update(first_ready_at=joined, join_ms=joined - first_out, join_s=seconds(joined - first_out))
                if warm is not None:
                    totals["check_wait_ms"] = joined - warm
            if first_traffic is not None:
                before = sum(1 for r in self.records
                             if r["outcome"] == "timeout" and r["events"][-1]["t"] <= first_traffic)
                totals.update(first_traffic_at=first_traffic, first_traffic_s=seconds(first_traffic),
                              first_traffic_lag_ms=first_traffic - first_out,
                              first_traffic_lag_s=seconds(first_traffic - first_out),
                              timeouts_before_capacity=before, timeouts_after_capacity=self.timeouts - before)
            if len(outs) > 1:
                second_out, second_backend = outs[1]
                totals.update(second_backend=second_backend, second_out_s=seconds(second_out))
                if second_backend in self.joined:
                    totals["second_ready_s"] = seconds(self.joined[second_backend])
            spike_end = c.RAMP_UNTIL_MS if self.cfg["spike"] else self.duration
            peak_t = max(self.samples, key=lambda s: s["series"]["waiting"])["t"] if self.samples else 0
            cleared = next((s["t"] for s in self.samples if s["t"] > peak_t and s["series"]["waiting"] == 0), None)
            if cleared is not None:
                totals.update(line_cleared_at=cleared, line_cleared_s=seconds(cleared))
            removed_at = ins[0][0] if ins else None
            totals["kept_ms"] = (removed_at if removed_at is not None else self.duration) - spike_end
            totals["kept_s"] = seconds(totals["kept_ms"])
            totals["extra_after_spike"] = max(
                (s["series"]["ready"] for s in self.samples if s["t"] >= spike_end), default=0) - c.START
            totals["removed"] = len(ins)
            if removed_at is not None:
                quiet_from = self.low_since[0]
                totals.update(scale_in_at=removed_at, scale_in_s=seconds(removed_at), removed_backend=ins[0][1],
                              quiet_from=quiet_from, quiet_from_s=seconds(quiet_from),
                              quiet_ms=removed_at - quiet_from, quiet_s=seconds(removed_at - quiet_from))
        return totals

    def timing(self):
        """How faithfully this run kept its clock."""
        times = [s["t"] for s in self.samples]
        gap = max((b - a for a, b in zip(times, times[1:])), default=0)
        late = (self.lag_ms > c.LAG_LIMIT_MS or gap > c.SAMPLE_MS + c.LAG_LIMIT_MS
                or self.tick_gap_ms > c.SCALE_EVERY_MS + c.LAG_LIMIT_MS)
        return dict(lag_ms=self.lag_ms, sample_gap_ms=gap, tick_gap_ms=self.tick_gap_ms,
                    samples=len(times), late=late)

    def incomplete(self):
        """Why the readings cannot stand for the run, or None."""
        if self.replied != self.sent:
            return f"{self.sent - self.replied} requests got no answer"
        times = [s["t"] for s in self.samples]
        if len(times) < 2:
            return "The run has no readings"
        gap = max(b - a for a, b in zip([0, *times], times))
        if gap > c.BROKEN_GAP_MS:
            return f"Readings stopped for {gap} ms"
        last_event = max((r["events"][-1]["t"] for r in self.records), default=0)
        if times[-1] < last_event:
            return "The last reading is older than the last request"
        return None

    def interesting(self):
        """Serial numbers worth tracing: failures, slow replies and the first requests on new backends."""
        records = self.records
        failed = [r for r in records if r["outcome"] != "ok"]
        picks = failed[:1] + failed[len(failed) // 2:len(failed) // 2 + 1] + failed[-1:]
        picks += sorted((r for r in records if r["backend"] == c.SLOW and r["outcome"] == "ok"),
                        key=lambda r: -r["ms"])[:2]
        for index in sorted(i for i in self.joined if i > c.START):
            picks += [r for r in records if r["backend"] == index][:2]
        return {r["serial"] for r in picks}

    def requests(self, peers=()):
        records = self.records
        by_serial = {r["serial"]: r for r in records}
        # Runs with the same arrivals trace the same serial numbers, so every traced request has a twin.
        wanted = set(self.interesting())
        for peer in peers:
            if peer is not self and peer.cfg["spike"] == self.cfg["spike"]:
                wanted |= peer.interesting()
        chosen = {serial: by_serial[serial] for serial in sorted(wanted) if serial in by_serial}
        step = 29 if len(records) < 1200 else 58
        # Records arrive in the order requests finished; fill in serial order so every run picks alike.
        for r in sorted(records, key=lambda r: r["serial"]):
            if r["serial"] % step == 0 and len(chosen) < 36:
                chosen.setdefault(r["serial"], r)
        result = []
        for r in sorted(chosen.values(), key=lambda r: r["serial"]):
            backend = r["backend"]
            label = ([f"Request {r['serial']} · backend {backend}", f"Запрос {r['serial']} · бэкенд {backend}"]
                     if backend else [f"Request {r['serial']}", f"Запрос {r['serial']}"])
            summary = ([f"Reply in {r['ms']} ms", f"Ответ за {r['ms']} мс"] if r["outcome"] == "ok"
                       else [f"Timed out after {r['ms']} ms", f"Тайм-аут через {r['ms']} мс"]
                       if r["outcome"] == "timeout" else [f"Failed after {r['ms']} ms", f"Ошибка через {r['ms']} мс"])
            entry = dict(id=str(r["serial"]), label=label, outcome=r["outcome"], summary=summary,
                         events=r["events"], rank=0)
            # Arrivals match across all runs before the spike, and across runs without one.
            if r["t"] < (c.RAMP_AT_MS if self.cfg["spike"] else self.duration + 1):
                entry["pair"] = f"r{r['serial']}"
            entry["_order"] = (0 if r["outcome"] != "ok" else 1 if backend == c.SLOW else
                               2 if backend and backend > c.START else 3, -r["ms"], r["serial"])
            result.append(entry)
        result.sort(key=lambda e: e["_order"])
        # Lead with one request of each kind: a failure, a slow reply, a new backend, a normal reply.
        leaders = {}
        for entry in result:
            leaders.setdefault(entry["_order"][0], entry)
        result = [*leaders.values(), *(e for e in result if e not in leaders.values())]
        for entry in result:
            del entry["_order"]
        for rank, entry in enumerate(result):
            entry["rank"] = rank
        return result

    def view(self, live=False, peers=()):
        totals = self.totals()
        samples = self.samples
        requests = self.requests(peers)
        last = max([s["t"] for s in samples] + [e["t"] for r in requests for e in r["events"]] + [1])
        duration = max(last, min(self.duration, last))
        spike = self.cfg["spike"]
        run = dict(
            id=self.id, label=LABELS[self.id], role=ROLES.get(self.id, "other"), source="panel",
            config=dict(self.cfg, backends=c.BACKENDS, start=c.START, slots=c.SLOTS, service_ms=c.SERVICE_MS,
                        slow_backend=c.SLOW, slow_service_ms=c.SLOW_SERVICE_MS,
                        neighbour_at_ms=c.NEIGHBOUR_AT_MS, timeout_ms=c.TIMEOUT_MS, rate=c.RATE,
                        **(dict(peak_rate=c.PEAK_RATE, spike_from_ms=c.RAMP_AT_MS, spike_until_ms=c.RAMP_UNTIL_MS)
                           if spike else {}),
                        health_every_ms=c.HEALTH_EVERY_MS,
                        **(dict(warmup_s=c.WARMUP_MS // 1000, scale_out_queue=c.SCALE_OUT_QUEUE,
                                scale_out_for_ms=c.SCALE_OUT_FOR_MS, scale_in_busy_percent=c.SCALE_IN_BUSY,
                                cooldown_s=c.COOLDOWN_MS // 1000)
                           if self.cfg["autoscale"] else {})),
            duration=duration,
            trigger=(dict(t=c.RAMP_AT_MS, label=["Traffic spike starts", "Начинается всплеск трафика"]) if spike
                     else dict(t=c.NEIGHBOUR_AT_MS, label=["Noisy neighbour on backend 2", "Шумный сосед на бэкенде 2"])),
            samples=samples, requests=requests, causes=causes(self, samples, duration, totals), totals=totals,
        )
        if live:
            run.update(live=True, now=samples[-1]["t"] if samples else 0)
        return run


def question_times(run_id, totals):
    """When each run's questions are asked. Causes end before the next one, so the player can show them."""
    if run_id == "round-robin":
        return [c.NEIGHBOUR_AT_MS, c.NEIGHBOUR_AT_MS + 100]
    if run_id == "least-outstanding":
        return [c.NEIGHBOUR_AT_MS]
    if run_id == "autoscale":
        return [t for t in (totals.get("scale_out_at"), c.RAMP_UNTIL_MS) if t is not None]
    return []


HOW = {
    "round_robin": ["Round robin still sends it every third request.",
                    "Круговой обход всё равно шлёт ему каждый третий запрос."],
    "least_outstanding": ["The balancer sends each request to the backend with the fewest unfinished requests.",
                          "Балансировщик отправляет каждый запрос на бэкенд, у которого меньше всего незавершённых."],
    "p2c": ["The balancer picks two backends at random and sends the request to the one with fewer unfinished requests.",
            "Балансировщик берёт два случайных бэкенда и отправляет запрос тому, у кого меньше незавершённых."],
    "random": ["The balancer picks a backend at random and does not look at its line.",
               "Балансировщик выбирает бэкенд случайно и не смотрит на его очередь."],
}
TIMEOUTS = ["{errors} {errors|request|requests} so far waited longer than 1000 ms, and the balancer gave up.",
            "{errors} {errors|запрос|запроса|запросов} к этому моменту {errors|ждал|ждали|ждали} дольше 1000 мс, "
            "и балансировщик перестал ждать."]


def causes(run, samples, duration, totals):
    windows = []
    asked = question_times(run.id, totals)

    def window(cause_id, anchor, tone, title, text, matches, evidence=None, until=None):
        hit = [s for i, s in enumerate(samples) if matches(s, samples[i - 1] if i else s)]
        if not hit:
            return
        start = hit[0]["t"]
        end = min(duration, until if until is not None else hit[-1]["t"] + c.SAMPLE_MS)
        # The player hides a cause that is still running when a question is asked, so end it before.
        end = min([end, *(t - 1 for t in asked if t > start)])
        visible = [s for s in hit if s["t"] <= end]
        if end <= start or not visible:
            return
        # Without a chooser the evidence is the first sample, which is on screen as soon as the cause is.
        at = evidence(visible) if evidence else visible[0]
        windows.append(dict(id=cause_id, **anchor, tone=tone, title=title, text=text,
                            **{"from": start, "to": end}, evidence=dict(at=at["t"])))

    slow = f"backend-{c.SLOW}"
    peak_slow = lambda hit: max(hit, key=lambda s: s["nodes"][slow]["waiting"])
    peak_p99 = lambda hit: max(hit, key=lambda s: s["series"]["p99"])
    grew = lambda s, p: s["series"]["errors"] > p["series"]["errors"]
    neighbour = lambda s: s["t"] >= c.NEIGHBOUR_AT_MS
    if not run.cfg["spike"]:
        how = HOW[run.cfg["algorithm"]]
        # A long line is one the diagram colours red: twice the autoscaler's threshold.
        long_line = 2 * c.SCALE_OUT_QUEUE
        if totals["slow_peak"] >= long_line:
            window("slow-queue", dict(node=slow), "bad", ["Line at the slow backend", "Очередь у медленного бэкенда"],
                   ["A request takes {backend-2.service_ms} ms here. " + how[0] + " {backend-2.waiting} "
                    "{backend-2.waiting|request is|requests are} waiting.",
                    "Здесь запрос занимает {backend-2.service_ms} мс. " + how[1] + " В очереди "
                    "{backend-2.waiting|ждёт|ждут|ждут} {backend-2.waiting} "
                    "{backend-2.waiting|запрос|запроса|запросов}."],
                   lambda s, _: neighbour(s) and s["nodes"][slow]["waiting"] >= long_line, peak_slow)
        # Positive causes only when the measurements earn them.
        if totals["slow_share"] < 100 // c.START - 3:
            window("avoid-slow", dict(node="balancer"), "good",
                   ["The balancer routes around the slow backend", "Балансировщик обходит медленный бэкенд"],
                   [how[0] + " Backend 2 got {slow_share}% of them.",
                    how[1] + " Бэкенду 2 досталось {slow_share}% запросов."],
                   lambda s, _: neighbour(s), lambda hit: hit[-1])
        if totals["slow_peak"] < long_line and not totals["timeouts"] and not totals["failed"]:
            window("short-line", dict(node=slow), "good", ["A short line", "Короткая очередь"],
                   ["Backend 2 is still slow, but its line peaked at {backend-2.waiting}.",
                    "Бэкенд 2 по-прежнему медленный, но в его очереди было не больше {backend-2.waiting}."],
                   lambda s, _: neighbour(s), peak_slow)
        window("tail", dict(node="clients"), "bad", ["The tail grows, the median does not", "Растёт хвост, а не медиана"],
               ["Over the last second p99 is {p99} ms while the median is {p50} ms.",
                "За последнюю секунду p99 — {p99} мс, а медиана — {p50} мс."],
               lambda s, _: neighbour(s) and s["series"]["p99"] >= 5 * c.SERVICE_MS, peak_p99)
        window("timeouts", dict(node="balancer"), "warn", ["Requests time out", "Тайм-ауты"], TIMEOUTS,
               grew, lambda hit: hit[-1])
    else:
        outs = [t for t, kind, _ in run.actions if kind == "out"]
        ins = [t for t, kind, _ in run.actions if kind == "in"]
        first_join = totals.get("first_ready_at")
        spike = lambda s: c.RAMP_AT_MS <= s["t"] < c.RAMP_UNTIL_MS
        window("spike", dict(edge="traffic"), "warn", ["Traffic spike", "Всплеск трафика"],
               ["Traffic rises from 90 to {clients.rate} requests/s. Watch the lines at the backends.",
                "Трафик растёт с 90 до {clients.rate} запросов/с. Следите за очередями на бэкендах."],
               lambda s, _: spike(s), until=outs[0] if outs else c.RAMP_UNTIL_MS)
        if outs:
            ready_at = first_join if first_join is not None else duration
            window("warm-up", dict(node="autoscaler"), "warn", ["New backends are warming up", "Новые бэкенды прогреваются"],
                   ["{warming} {warming|backend is|backends are} warming up. A new backend needs 4 s of warm-up "
                    "and gets no requests until a health check passes. Meanwhile {waiting} "
                    "{waiting|request waits|requests wait} on the old backends.",
                    "{warming} {warming|бэкенд прогревается|бэкенда прогреваются|бэкендов прогреваются}. Новому "
                    "бэкенду нужно 4 с прогрева, и запросов он не получает, пока не пройдёт проверку здоровья. "
                    "Пока на старых бэкендах {waiting|ждёт|ждут|ждут} {waiting} "
                    "{waiting|запрос|запроса|запросов}."],
                   lambda s, _: outs[0] <= s["t"] < ready_at,
                   lambda hit: next((s for s in hit if s["nodes"]["autoscaler"]["warming"]), hit[0]), until=ready_at)
        window("lag-timeouts", dict(node="clients"), "bad", ["Timeouts while capacity is late", "Тайм-ауты, пока нет мощности"],
               TIMEOUTS, lambda s, p: spike(s) and grew(s, p))
        if first_join is not None:
            relief = any(first_join <= s["t"] < c.RAMP_UNTIL_MS
                         and s["series"]["waiting"] < c.SCALE_OUT_QUEUE * s["series"]["ready"] for s in samples)
            window("capacity", dict(node="backends"), "good" if relief else "warn",
                   ["New capacity takes traffic", "Новая мощность в работе"],
                   ["{ready} backends are in the pool, and new requests go to the new one. {waiting} "
                    "{waiting|request still waits|requests still wait} in the old lines: a request that has "
                    "waited 1000 ms still times out.",
                    "В пуле {ready} {ready|бэкенд|бэкенда|бэкендов}, и новые запросы идут на новый. В старых очередях "
                    "ещё {waiting|ждёт|ждут|ждут} {waiting} {waiting|запрос|запроса|запросов}: запрос, который "
                    "прождал 1000 мс, всё равно получит тайм-аут."],
                   lambda s, _: first_join <= s["t"] < c.RAMP_UNTIL_MS)
            removed = ins[0] if ins else duration
            window("cooldown", dict(node="autoscaler"), "warn", ["Extra backends stay", "Лишние бэкенды остаются"],
                   ["Traffic is back to {clients.rate} requests/s, yet {ready} backends stay in the pool until "
                    "the line has stayed short for 5 s.",
                    "Трафик вернулся к {clients.rate} запросам/с, но в пуле остаются {ready} "
                    "{ready|бэкенд|бэкенда|бэкендов}, пока очередь 5 с подряд не будет короткой."],
                   lambda s, _: c.RAMP_UNTIL_MS <= s["t"] < removed, lambda hit: hit[-1], until=removed)
            if ins:
                window("scale-in", dict(edge="control"), "good", ["A backend is drained", "Бэкенд выведен из работы"],
                       ["The line stayed short for 5 s, so the autoscaler took one backend out of the pool and let "
                        "it finish its requests. {ready} remain.",
                        "Очередь 5 с оставалась короткой, и автомасштабирование убрало один бэкенд из пула, дав ему "
                        "закончить начатые запросы. Осталось {ready}."],
                       lambda s, _: s["t"] >= ins[0], lambda hit: hit[-1])
    return sorted(windows, key=lambda w: (w["from"], w["id"]))


def question(question_id, run_id, t, prompt, choices, answer, metric_key, op, value, explain, then=None):
    entry = dict(id=question_id, run=run_id, t=t, prompt=prompt,
                 choices=[dict(id=key, label=label) for key, label in choices], answer=answer,
                 check=dict(run=run_id, metric=metric_key, op=op, value=value), explain=explain)
    if then:
        entry["then"] = dict(run=then, t=t)
    return entry


def questions(by_id):
    result = []
    if "round-robin" in by_id:
        first, second = question_times("round-robin", {})
        result += [
            question("busiest", "round-robin", first,
                     ["A noisy neighbour makes each request on backend 2 take 80 ms instead of 40 ms. "
                      "Round robin keeps its order. Which backend will hold the most waiting requests?",
                      "Шумный сосед замедлил бэкенд 2: запрос занимает 80 мс вместо 40 мс. "
                      "Круговой обход не меняет порядок. У какого бэкенда будет больше всего ждущих запросов?"],
                     [("b1", ["Backend 1", "Бэкенд 1"]), ("b2", ["Backend 2, the slow one", "Бэкенд 2, медленный"]),
                      ("even", ["All three about the same", "У всех трёх примерно поровну"])],
                     "b2", "busiest_backend", "==", c.SLOW,
                     ["Backend 2 peaked at {slow_peak} waiting {slow_peak|request|requests}, the others at "
                      "{fast_peak}.",
                      "У бэкенда 2 в пике {slow_peak|ждал|ждали|ждали} {slow_peak} "
                      "{slow_peak|запрос|запроса|запросов}, у остальных не больше {fast_peak}."],
                     "least-outstanding"),
            question("tail", "round-robin", second,
                     ["Two requests in three still go to fast backends. Will p99 stay close to the median?",
                      "Два запроса из трёх по-прежнему уходят на быстрые бэкенды. Останется ли p99 рядом с медианой?"],
                     [("close", ["Yes, most requests are fast", "Да, большинство запросов быстрые"]),
                      ("far", ["No, p99 moves far above the median", "Нет, p99 уйдёт далеко вверх от медианы"])],
                     "far", "tail_ratio", ">=", 3,
                     ["The median was {p50} ms, the mean {mean} ms, and p99 {p99} ms.",
                      "Медиана — {p50} мс, среднее — {mean} мс, а p99 — {p99} мс."]),
        ]
    if "least-outstanding" in by_id:
        result.append(question(
            "slow-share", "least-outstanding", question_times("least-outstanding", {})[0],
            ["The balancer now sends each request to the backend with the fewest unfinished requests. "
             "Will slow backend 2 still get one request in three?",
             "Теперь балансировщик отправляет запрос на бэкенд с наименьшим числом незавершённых. "
             "Получит ли медленный бэкенд 2 по-прежнему каждый третий запрос?"],
            [("third", ["Yes, one in three", "Да, каждый третий"]),
             ("fewer", ["Fewer, but not zero", "Меньше, но не ноль"]),
             ("none", ["None at all", "Ни одного"])],
            "fewer", "slow_share", "<", 33,
            ["Backend 2 got {slow_share}% of requests ({slow_requests} in total).",
             "Бэкенду 2 досталось {slow_share}% запросов ({slow_requests} всего)."],
            "round-robin"))
    run = by_id.get("autoscale")
    if run:
        # Every question is kept; the recorder rejects a run whose question would come after its outcome.
        totals = run["totals"]
        result.append(question(
            "warm-up", "autoscale", totals.get("scale_out_at", c.RAMP_AT_MS),
            ["The line has been long for 500 ms, and the autoscaler adds a backend. "
             "When will it start taking traffic?",
             "Очередь 500 мс была длинной, и автомасштабирование добавляет бэкенд. "
             "Когда он начнёт принимать запросы?"],
            [("now", ["Within a second", "В течение секунды"]),
             ("later", ["Only after its 4 s warm-up", "Только после прогрева, 4 с"])],
            "later", "first_traffic_lag_ms", ">=", c.WARMUP_MS,
            ["Backend {first_backend} finished warming up {warm_s} s after the decision, joined the pool at the "
             "next health check and took its first request {first_traffic_lag_s} s after the decision.",
             "Бэкенд {first_backend} закончил прогрев через {warm_s} с после решения, вошёл в пул на следующей "
             "проверке здоровья и получил первый запрос через {first_traffic_lag_s} с после решения."]))
        result.append(question(
            "cooldown", "autoscale", c.RAMP_UNTIL_MS,
            ["Traffic drops back to 90 requests/s. Will the extra backends leave right away?",
             "Трафик падает до 90 запросов/с. Уйдут ли лишние бэкенды сразу?"],
            [("now", ["Yes, as soon as the line is short", "Да, как только очередь станет короткой"]),
             ("later", ["No, only after the line has stayed short for 5 s",
                        "Нет, только когда очередь 5 с подряд будет короткой"])],
            "later", "quiet_ms", ">=", c.COOLDOWN_MS,
            ["The line became short at {quiet_from_s} s. Backend {removed_backend} left the pool at {scale_in_s} s, "
             "{kept_s} s after the spike ended.",
             "Очередь стала короткой на {quiet_from_s} с. Бэкенд {removed_backend} вышел из пула на {scale_in_s} с, "
             "через {kept_s} с после конца всплеска."]))
    return result


def document(runs, *, source, recorded=None):
    by_id = {run["id"]: run for run in runs}
    story = []
    for step in c.RECORDED:
        run = by_id.get(step)
        if not run:
            continue
        cue = dict(step=step, run=step, t=run["trigger"]["t"])
        main = [cause for cause in run["causes"] if cause["tone"] in ("bad", "good")]
        cue["until"] = max(cue["t"] + 1, min(run["duration"], max((cause["to"] for cause in main),
                                                                    default=run["duration"])))
        if run["requests"]:
            cue["select"] = run["requests"][0]["id"]
        story.append(cue)
    asked = [q for q in questions(by_id) if not by_id[q["run"]].get("live")]
    for q in asked:
        if "then" in q and q["then"]["run"] not in by_id:
            del q["then"]
    return dict(schema=1, slug="load-balancing", recorded=recorded or date.today().isoformat(), source=source,
                topology=TOPOLOGY, vocab=VOCAB, metrics=METRICS, runs=runs,
                compare=[p for p in COMPARE if p["before"] in by_id and p["after"] in by_id],
                questions=asked, story=story)
