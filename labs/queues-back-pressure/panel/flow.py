"""Build flow schema v1 from broker events and panel-clock samples."""

from datetime import date
import json
from pathlib import Path

from lab.config import CAPACITY, SERVICE_TIME
from lab.flow_trace import PATIENCE_MS

SLUG = "queues-back-pressure"
RECORDING = Path(__file__).resolve().parents[1] / "flow" / "flow.json"
SAMPLE_INTERVAL = .08
LABELS = {
    "unbounded": ("Unbounded backlog", "Без ограничения"),
    "bounded": ("Bounded admission", "Ограничение приёма"),
    "deadline": ("Bounded wait", "Срок ожидания"),
    "nine": ("Nine workers", "Девять воркеров"),
    "three": ("Three workers", "Три воркера"),
    "poison": ("Unlimited retries in FIFO", "Повторы без лимита в FIFO"),
    "dlq": ("Limited retries in FIFO", "Лимит повторов в FIFO"),
}
COMPARISONS = [
    dict(before="unbounded", after="bounded",
         metrics=["depth", "oldest_ms", "p99_ms", "completed", "rejected"]),
    dict(before="bounded", after="deadline",
         metrics=["p99_ms", "rejected", "expired", "completed"]),
    dict(before="nine", after="three",
         metrics=["busy", "errors", "retries", "completed"]),
    dict(before="poison", after="dlq", metrics=["retries", "dead", "completed"]),
]
ROLES = {"unbounded": "before", "bounded": "after", "deadline": "after",
         "nine": "before", "three": "after", "poison": "before", "dlq": "after"}


def gauge(key, en, ru):
    return dict(key=key, label=(en, ru), style="number")


TOPOLOGY = {
    "nodes": [
        dict(id="producer", kind="clients", label=("Producer", "Отправитель"), col=0, row=0),
        dict(id="queue", kind="queue", label=("Broker queue", "Очередь брокера"), col=1, row=0,
             gauges=[gauge("depth", "Waiting jobs", "Задачи в очереди"),
                     gauge("oldest_ms", "Oldest wait (ms)", "Возраст старейшей (мс)"),
                     gauge("outstanding", "Admitted and unfinished", "Принятые без результата")]),
        dict(id="worker", kind="worker", label=("Workers", "Воркеры"), col=2, row=0,
             gauges=[gauge("busy", "Busy slots", "Занятые слоты"),
                     gauge("slots", "Total slots", "Всего слотов")]),
        dict(id="result", kind="store", label=("Thumbnail", "Миниатюра"), col=3, row=0),
    ],
    "edges": [
        dict(id="submit", **{"from": "producer", "to": "queue"}, label=("Job admission", "Приём задач")),
        dict(id="dispatch", **{"from": "queue", "to": "worker"}, label=("Lease and reply", "Выдача и ответ")),
        dict(id="write", **{"from": "worker", "to": "result"}, label=("Thumbnail writes", "Запись миниатюр")),
    ],
}


def caption(en, ru, tone=None):
    return dict(text=(en, ru), **({"tone": tone} if tone else {}))


VOCAB = {
    "send": caption("The producer submits the job.", "Отправитель передаёт задачу."),
    "admit": caption("The broker queues the job behind earlier arrivals.", "Брокер ставит задачу в очередь."),
    "reject": caption("The broker refuses the job at {outstanding} outstanding jobs.", "Брокер отказывает при {outstanding} принятых задачах без результата.", "bad"),
    "lease": caption("A worker takes the job after {wait_ms} ms in the queue.", "Воркер получает задачу после {wait_ms} мс в очереди."),
    "leave": caption("In this example the user gives up after {patience_ms} ms.", "В этом примере пользователь уходит через {patience_ms} мс.", "warn"),
    "retry": caption("The worker returns the job after a failed attempt.", "После сбоя воркер возвращает задачу в очередь.", "warn"),
    "expired": caption("The broker expires the job after {elapsed_ms} ms.", "Брокер удаляет просроченную задачу через {elapsed_ms} мс.", "bad"),
    "dead": caption("The broker moves the job to the dead-letter queue.", "Брокер убирает задачу в очередь ошибок.", "warn"),
    "completed": caption("The thumbnail is ready {elapsed_ms} ms after admission.", "Миниатюра готова через {elapsed_ms} мс после приёма.", "good"),
    "pending": caption("The job is still unfinished at the end of the observation.", "К концу наблюдения задача ещё не закончена.", "warn"),
    "redrive": caption("The broker puts the repaired job back in the queue.", "Брокер возвращает исправленную задачу в очередь."),
}

METRICS = [
    dict(key=key, label=(en, ru), better=better, chart=chart)
    for key, en, ru, better, chart in [
        ("depth", "Waiting jobs", "Задачи в очереди", "lower", True),
        ("oldest_ms", "Oldest wait (ms)", "Возраст старейшей (мс)", "lower", True),
        ("busy", "Busy worker slots", "Занятые слоты воркеров", "none", True),
        ("slots", "Total worker slots", "Всего слотов воркеров", "none", True),
        ("p99_ms", "p99 to result (ms)", "p99 до результата (мс)", "lower", False),
        ("completed", "Completed jobs", "Готовые задачи", "higher", False),
        ("rejected", "Refused jobs", "Отказы при приёме", "lower", False),
        ("expired", "Expired jobs", "Просроченные задачи", "lower", False),
        ("errors", "Renderer errors", "Ошибки обработчика", "lower", False),
        ("retries", "Redeliveries", "Повторные выдачи", "lower", False),
        ("dead", "Sent to the dead-letter queue", "Передано в очередь ошибок", "lower", False),
    ]
]


def event(t, kind, at, to=None, **data):
    return dict(t=t, type=kind, at=at, **({"to": to} if to else {}),
                **({"data": data} if data else {}))


ENDPOINTS = {
    "admit": ("queue",), "reject": ("queue", "producer"), "lease": ("queue", "worker"),
    "retry": ("worker", "queue"), "completed": ("worker", "result"),
    "expired": ("queue",), "dead": ("queue",), "redrive": ("queue",),
}
JOB_NAMES = {job: chr(ord("A") + index) for index, job in enumerate([*range(1, 7), *range(145, 165)])}
JOB_NAMES.update({10: "AA", 11: "AB", 12: "AC"})
OUTCOMES = {
    "reject": ("error", ("The broker refused this job immediately.", "Брокер сразу отказал в приёме.")),
    "expired": ("dropped", ("The broker expired the job before giving it to a worker.", "Брокер удалил просроченную задачу до выдачи воркеру.")),
    "dead": ("error", ("The broker moved the job to the dead-letter queue.", "Брокер убрал задачу в очередь ошибок.")),
    "completed": ("ok", ("The thumbnail was ready.", "Миниатюра готова.")),
    "pending": ("timeout", ("The job was still unfinished.", "Задача осталась незавершённой.")),
}
LATE = ("late", ("The thumbnail was ready after the example 1 s wait limit.", "Миниатюра готова позже условного срока ожидания в 1 с."))


class Run:
    def __init__(self, preset, config):
        self.id = preset or "custom"
        self.config = config | {"patience_ms": PATIENCE_MS, "renderer_slots": CAPACITY,
                                "capacity": round(CAPACITY / SERVICE_TIME)}
        self.label = LABELS.get(self.id, ("Experiment", "Опыт"))
        self.start = None
        self.live = True
        self.samples = []
        self.sent = {}
        self.jobs = {}
        self.trigger = None
        self.markers = {}
        self.peaks = dict(depth=0, oldest_ms=0, busy=0)
        self.totals = {key: 0 for key in ("accepted", "completed", "rejected", "expired", "errors",
                                        "retries", "dead", "p99_ms", "poison_failures", "overload")}
        self.totals["slots"] = config["workers"]
        self.totals["patience_ms"] = PATIENCE_MS

    def ms(self, now):
        return max(0, round((now - self.start) * 1000))

    def observe(self, now, broker, renderer, crashes=0):
        t = self.ms(now)
        busy = max(0, broker["leased"] - broker["returned"] - crashes)
        depth, oldest = broker["depth"], broker["oldest_ms"]
        offered = broker["accepted"] + broker["rejected"]
        limit, slots = self.config["limit"], self.config["workers"]
        full = bool(limit and broker["outstanding"] >= limit)
        series = dict(depth=depth, oldest_ms=oldest, busy=busy, slots=slots)
        observations = broker | renderer | series | {
            "offered_rate": round(offered * 1000 / t) if t else 0,
            "capacity": self.config["capacity"],
        }
        for key in self.peaks:
            self.peaks[key] = max(self.peaks[key], series[key])
        self.totals.update({key: observations[key] for key in self.totals if key in observations})
        self.totals.update(self.peaks)
        waiting = "bad" if oldest >= PATIENCE_MS else "warn" if full or depth else "idle"
        self.samples.append(dict(
            t=t, nodes={
                "queue": dict(depth=depth, oldest_ms=oldest, outstanding=broker["outstanding"], state=waiting),
                "worker": dict(busy=busy, slots=slots, state="warn" if busy >= slots else "ok" if busy else "idle"),
            },
            edges={
                "submit": dict(out=offered, back=broker["rejected"]),
                "dispatch": dict(out=broker["leased"], back=broker["returned"]),
                "write": dict(out=renderer["writes"], back=0),
            },
            series=series,
        ))
        if not self.trigger:
            if (self.config["scenario"] in ("load", "saturation") and depth
                    and busy >= min(slots, CAPACITY) and observations["offered_rate"] > observations["capacity"]):
                self.trigger = dict(t=t, label=("Arrivals exceed processing capacity", "Задачи поступают быстрее обработки"))
            elif broker["retries"] and self.config["scenario"] == "poison":
                self.trigger = dict(t=t, label=("The failing job is retried", "Сбойная задача отправлена на повтор"))
        for key in ("rejected", "expired", "overload", "dead"):
            if observations.get(key, 0):
                self.markers.setdefault(key, t)
        if oldest >= PATIENCE_MS:
            self.markers.setdefault("late", t)
        if self.trigger and broker["completed"] and busy and not renderer["errors"]:
            self.markers.setdefault("processing", t)

    def request(self, job, entries, duration):
        events = [event(self.ms(self.sent.get(job, entries[0][0])), "send", "producer", "queue")]
        born = None
        terminal = None
        for now, kind, data in entries:
            t = self.ms(now)
            if kind == "admit":
                born = t
            if kind in OUTCOMES:
                terminal = kind
            if kind == "redrive":
                terminal = None
            events.append(event(t, kind, *ENDPOINTS[kind], **data))
        if not terminal and not self.live:
            terminal = "pending"
            at = "worker" if events[-1]["type"] == "lease" else "queue"
            events.append(event(duration, "pending", at))
        left = (born is not None and self.config["scenario"] in ("load", "saturation")
                and (events[-1]["t"] if terminal else duration) > born + PATIENCE_MS)
        if left:
            events.append(event(born + PATIENCE_MS, "leave", "producer", patience_ms=PATIENCE_MS))
        events.sort(key=lambda e: e["t"])
        if terminal:
            events[-1]["end"] = True
        outcome, summary = LATE if left and terminal == "completed" else OUTCOMES[terminal or "pending"]
        if not terminal:
            outcome = "timeout" if left else "ok"
            summary = ("The job is still in progress.", "Задача ещё выполняется.")
        group = self.config["scenario"]
        letter = JOB_NAMES[job]
        return dict(id=str(job), pair=f"{group}-{job}", label=(f"Job {letter}", f"Задача {letter}"),
                    rank=10 + job, outcome=outcome, summary=summary, events=events)

    def causes(self, duration):
        causes = []

        def add(key, node, tone, title, message, marker=None, edge=None):
            start = self.markers.get(marker or key)
            if start is not None and start < duration:
                location = {"edge": edge} if edge else {"node": node}
                causes.append(dict(id=key, tone=tone, title=title, text=message,
                                   evidence=dict(at=start), **{"from": start, "to": duration}, **location))

        if not self.config["limit"] and self.config["scenario"] in ("load", "saturation"):
            add("late", "queue", "bad", ("Past the example 1 s wait limit", "Условный срок ожидания в 1 с истёк"),
                ("The oldest waiting job is already {queue.oldest_ms} ms old.",
                 "Старейшая задача ждёт уже {queue.oldest_ms} мс."))
        if self.config["limit"]:
            add("rejected", "queue", "good", ("Admission stops at the limit", "Приём ограничен"),
                ("The broker kept the line short by refusing {rejected} {rejected|job|jobs} at admission.",
                 "Чтобы очередь не росла, брокер отказал в приёме {rejected} {rejected|задаче|задачам|задачам}."))
            if not self.config["deadline"]:
                add("refused", None, "bad", ("Some arrivals are refused", "Часть задач получает отказ"),
                    ("The producer received {rejected} {rejected|refusal|refusals} at admission.",
                     "Отправитель получил {rejected} {rejected|отказ|отказа|отказов} при приёме."),
                    marker="rejected", edge="submit")
        if self.config["deadline"]:
            add("expired", "queue", "good", ("Waiting has a deadline", "У ожидания есть срок"),
                ("The broker freed space by expiring {expired} {expired|queued job|queued jobs} before work began.",
                 "Брокер освободил место, убрав из очереди {expired} {expired|просроченную задачу|просроченные задачи|просроченных задач}."))
        if self.config["scenario"] == "saturation":
            add("overload", "worker", "bad", ("Renderer overload", "Перегрузка обработчика"),
                ("Workers retry after {overload} {overload|renderer refusal|renderer refusals}.",
                 "Воркеры повторяют запросы после {overload} {overload|отказа|отказов|отказов} обработчика."))
            if self.config["workers"] <= CAPACITY:
                add("processing", "worker", "good", ("Workers fit the renderer", "Воркеров хватает"),
                    ("The renderer recorded {errors} {errors|error|errors} while processing jobs.",
                     "Обработчик выполнил задачи, число ошибок — {errors}."))
        if self.config["scenario"] == "poison":
            if self.config["cap"]:
                add("dead", "queue", "good", ("The next job can start", "Следующая задача может начаться"),
                    ("Moving the failing job to the dead-letter queue clears its group.",
                     "Перенос сбойной задачи в очередь ошибок освобождает её группу."))
            elif self.trigger:
                self.markers["blocked"] = self.trigger["t"]
                add("blocked", "queue", "bad", ("The group is stuck", "Группа заблокирована"),
                    ("The failing job blocks later jobs in its group through {retries} {retries|redelivery|redeliveries}.",
                     "Сбойная задача удерживает свою группу, повторных выдач — {retries}."))
        return causes

    def as_run(self, now):
        latest = self.samples[-1]["t"] if self.samples else 0
        duration = max(1, latest, self.ms(now) if self.live else latest)
        samples = self.samples
        if len(samples) > 400:
            samples = [samples[i * (len(samples) - 1) // 399] for i in range(400)]
        return dict(id=self.id, source="panel", label=self.label, role=ROLES.get(self.id, "other"),
                    config=self.config, duration=duration, samples=samples, totals=self.totals,
                    requests=[self.request(int(job), entries, duration) for job, entries in self.jobs.items()],
                    causes=self.causes(duration), **({"trigger": self.trigger} if self.trigger else {}),
                    **({"live": True, "now": self.ms(now)} if self.live else {}))


QUESTIONS = [
    dict(id="queue-growth", run="unbounded", marker="trigger", answer="grows",
         prompt=("Will the line keep growing while arrivals exceed capacity?",
                 "Будет ли расти очередь, пока задачи поступают быстрее обработки?"),
         choices=(("grows", ("Yes, arrivals keep piling up", "Да, задачи будут копиться")),
                  ("steady", ("No, the line holds steady", "Нет, длина не изменится"))),
         metric="depth", op=">", value=10,
         explain=("The waiting line peaked at {depth} jobs before draining.",
                  "Перед спадом в очереди накопилось {depth} задач."), then="bounded"),
    dict(id="users-leave", run="unbounded", marker="late-job", answer="leaves",
         prompt=("Will this job still be in line after the example 1 s wait limit?",
                 "Останется ли эта задача в очереди через 1 с ожидания в этом примере?"),
         choices=(("leaves", ("Yes, the job will still be waiting", "Да, задача ещё будет ждать")),
                  ("starts", ("No, a worker will take it in time", "Нет, воркер успеет взять её"))),
         metric="example_wait_ms", op=">", value=PATIENCE_MS,
         explain=("The job waited {example_wait_ms} ms, past the example limit of {patience_ms} ms.",
                  "Задача ждала {example_wait_ms} мс, а условный срок ожидания — {patience_ms} мс."),
         then="bounded"),
    dict(id="admission-cost", run="bounded", marker="trigger", answer="rejects",
         prompt=("How will the broker hold the line short under this load?",
                 "Как брокер сдержит рост очереди при такой нагрузке?"),
         choices=(("rejects", ("Refuse some incoming jobs", "Откажет части новых задач")),
                  ("accepts", ("Accept every job", "Примет все задачи"))),
         metric="rejected", op=">", value=0,
         explain=("The broker refused {rejected} jobs as they arrived.",
                  "Брокер отказал в приёме {rejected} задач."), then="unbounded"),
    dict(id="deadline-cost", run="deadline", marker="trigger", answer="expires",
         prompt=("Can an admitted job disappear before a worker takes it?",
                 "Может ли принятая задача исчезнуть до выдачи воркеру?"),
         choices=(("expires", ("Yes, if its wait limit expires", "Да, если закончится срок ожидания")),
                  ("waits", ("No, every admitted job stays until it runs", "Нет, все принятые задачи дождутся выдачи"))),
         metric="expired", op=">", value=0,
         explain=("{expired} admitted jobs expired before a worker took them.",
                  "Срок ожидания истёк до выдачи у {expired} задач."), then="bounded"),
]


def main_cases(runs):
    before, after = (runs.get(key, {}).get("requests", []) for key in ("unbounded", "bounded"))
    twins = {r["id"]: r for r in after}
    pairs = [(r, twins[r["id"]]) for r in before if r["id"] in twins]
    late = next((a["id"] for a, b in pairs if a["outcome"] == "late" and b["outcome"] == "ok"
                 and any(e["type"] == "lease" and e["data"]["wait_ms"] > PATIENCE_MS
                         for e in a["events"])), None)
    refused = next((a["id"] for a, b in pairs if a["outcome"] == "late" and b["outcome"] == "error"), None)
    normal = next((a["id"] for a, b in pairs if a["outcome"] == b["outcome"] == "ok"), None)
    return late, refused, normal


def document(runs, source, recorded=None):
    by_id = {run["id"]: run for run in runs}
    late, refused, normal = main_cases(by_id)
    ranks = {job: rank for rank, job in enumerate((late, refused, normal)) if job}
    for key in ("unbounded", "bounded"):
        if key in by_id:
            run = by_id[key]
            by_id[key] = run | {"requests": [
                req | {"rank": ranks.get(req["id"], 10 + int(req["id"]))}
                for req in run["requests"]
            ]}
    if late:
        run = by_id["unbounded"]
        example = next(req for req in run["requests"] if req["id"] == late)
        wait_ms = next(e["data"]["wait_ms"] for e in example["events"] if e["type"] == "lease")
        by_id["unbounded"] = run | {"totals": run["totals"] | {"example_wait_ms": wait_ms}}
    story = []
    for step, job in (("unbounded", late), ("bounded", refused)):
        if step in by_id:
            run = by_id[step]
            story.append(dict(step=step, run=step, t=run.get("trigger", {}).get("t", 0),
                              until=run["duration"], **({"select": job} if job else {})))
    questions = []
    for q in QUESTIONS:
        key = q["run"]
        if key not in by_id:
            continue
        run = by_id[key]
        value = run["totals"].get(q["metric"], 0)
        if value <= q["value"] or not run.get("trigger"):
            continue
        t = run["trigger"]["t"]
        if q["marker"] == "late-job":
            case = next((r for r in run["requests"] if r["id"] == late), None)
            if case is None:
                continue
            t = next(e["t"] for e in case["events"] if e["type"] == "admit")
        then = q["then"]
        link = {"then": dict(run=then, t=t)} if then in by_id and t <= by_id[then]["duration"] else {}
        questions.append(dict(id=q["id"], run=key, t=t, prompt=q["prompt"], answer=q["answer"],
                              choices=[dict(id=i, label=label) for i, label in q["choices"]],
                              check=dict(run=key, metric=q["metric"], op=q["op"], value=q["value"]),
                              explain=q["explain"], **link))
    return dict(schema=1, slug=SLUG, recorded=recorded or date.today().isoformat(), source=source,
                topology=TOPOLOGY, vocab=VOCAB, metrics=METRICS, runs=list(by_id.values()),
                compare=[c for c in COMPARISONS if c["before"] in by_id and c["after"] in by_id],
                questions=questions, story=story)


def live_document(live, now, selected=None):
    try:
        recording = json.loads(RECORDING.read_text(encoding="utf-8"))
    except FileNotFoundError:
        recording = {}
    merged = {run["id"]: run for run in recording.get("runs", [])}
    merged.update({key: flow.as_run(now) for key, flow in live.items()})
    result = document(merged.values(), "panel", recording.get("recorded"))
    if selected is not None:
        result["runs"] = [run for run in result["runs"] if run["id"] == selected]
        result["compare"] = []
        result["story"] = [cue for cue in result["story"] if cue["run"] == selected]
        result["questions"] = [{k: v for k, v in q.items() if k != "then"}
                               for q in result["questions"] if q["run"] == selected]
    return result
