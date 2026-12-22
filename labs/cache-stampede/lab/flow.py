"""Translate measured cache runs to the shared flow format."""
import asyncio
import time
from collections import Counter
from datetime import date

from lab import config as c, wire

PRESETS = {"naive": ("Unprotected", "Без защиты"), "lease": ("With a lease", "С арендой")}
ERRORS = {"db_reject", "timeout", "shed", "unavailable"}
PERIOD = 0.075
TRIGGER = c.LEAD * 1000
DURATION = (c.LEAD + c.AFTER) * 1000


def node(id, kind, col, row, label, gauges=(), **options):
    return dict(id=id, kind=kind, col=col, row=row, label=label, gauges=[
        dict(key=key, label=title, style=style, **({"max": maximum} if maximum else {}))
        for key, title, style, maximum in gauges
    ], **options)


TOPOLOGY = dict(
    nodes=[
        node("users", "clients", 0, 0, ("Shoppers", "Покупатели"), [
            ("pending", ("Awaiting a reply", "Ждут ответ"), "number", None),
        ]),
        node("api", "service", 1, 0, ("App instances", "Приложения")),
        *(node(f"api-{i}", "service", 1, 0, (f"App {i}", f"Прил. {i}"), group="api")
          for i in range(1, len(c.APPS) + 1)),
        node("cache", "cache", 0, 1, ("Shared cache", "Общий кэш"), [
            ("hot_ready", ("Hot copy ready", "Копия готова"), "slots", 1),
            ("hot_lease", ("Active lease", "Аренда"), "slots", 1),
        ]),
        node("db", "database", 1, 1, ("Database", "База данных"), [
            ("busy", ("Workers", "Воркеры"), "slots", c.WORKERS),
            ("queue", ("Waiting", "В очереди"), "slots", c.QUEUE),
        ]),
    ],
    edges=[
        dict(id="traffic", **{"from": "users"}, to="api", label=("Traffic", "Трафик")),
        dict(id="cache-ops", **{"from": "api"}, to="cache", label=("Cache commands", "Команды кэша")),
        dict(id="db-reads", **{"from": "api"}, to="db", label=("DB reads", "Чтения БД")),
    ],
)

# (Event node, next node, English caption, Russian caption, optional tone)
STEPS = {
    "send": ("users", "api", "A shopper asks for an item.", "Покупатель запрашивает товар."),
    "lookup": ("api", "cache", "The app checks the shared cache.", "Приложение проверяет общий кэш."),
    "hit": ("cache", "api", "The shared copy is fresh. The database does no work for this read.",
            "Копия актуальна. Этот запрос не дошёл до базы."),
    "miss": ("cache", "api", "The cache has no fresh copy.", "В кэше нет свежей копии."),
    "lease": ("cache", "api", "The cache grants this app a lease to fill the copy.", "Кэш даёт приложению право заполнить копию.", "good"),
    "wait": ("api", "cache", "Another app holds the lease. This request waits for the shared copy.",
             "Аренда у другого приложения. Запрос ждёт общую копию.", "warn"),
    "shared": ("cache", "api", "The shared copy is ready. This request skips the database.",
               "Общая копия готова. Запрос обошёлся без базы.", "good"),
    "query": ("api", "db", "The app asks the database to read the item.", "Приложение просит базу прочитать товар."),
    "admitted": ("db", None, "The database accepts the read. At arrival, {queue} are waiting and {busy} workers are busy.",
                 "База приняла запрос. В этот момент в очереди {queue}, занято воркеров: {busy}."),
    "refused": ("db", "api", "All {queue} waiting slots are full. The database refuses the read.",
                "Все места в очереди заняты ({queue}). База отклоняет запрос.", "bad"),
    "working": ("db", None, "A worker starts reading the item.", "Воркер начинает читать товар."),
    "done": ("db", "api", "The database finishes reading the item.", "База закончила чтение."),
    "filled": ("api", "cache", "The app saves the result in the shared cache.", "Приложение сохранило результат в общем кэше."),
    "db_reject": ("api", "users", "The shopper gets an error because the waiting queue was full.",
                  "Покупатель получил ошибку: очередь была полна.", "bad"),
    "timeout": ("api", "users", "The app stops waiting and returns an error. Admitted database work continues.",
                "Приложение перестало ждать и вернуло ошибку. База продолжает принятую работу.", "bad"),
    "received": ("api", "users", "The app returns the item to the shopper.", "Приложение возвращает товар покупателю.", "good"),
    "unavailable": ("api", "users", "The app returns a service error.", "Приложение возвращает ошибку сервиса.", "bad"),
}
METRICS = [
    dict(key="attempts", label=("Hot-key load attempts", "Попытки загрузить горячий ключ"), better="lower", chart=True),
    dict(key="queue", label=("DB queue depth", "Длина очереди БД"), better="lower", chart=True, max=c.QUEUE),
    dict(key="errors", label=("Other-item errors", "Ошибки по другим товарам"), better="lower", chart=True),
    dict(key="timeouts", label=("Other-item timeouts", "Тайм-ауты по другим товарам"), better="lower", chart=True),
    dict(key="hot_p99", label=("Hot-key p99 (ms)", "p99 горячего ключа (мс)"), better="lower", chart=False),
    dict(key="stale", label=("Stale responses", "Устаревшие ответы"), better="none", chart=False),
    dict(key="hot_errors", label=("Hot-key errors", "Ошибки по горячему ключу"), better="lower", chart=False),
    dict(key="reuse", label=("Reads served by the shared fill", "Чтения из общей копии"), better="higher", chart=False),
]


class FlowRun:
    def __init__(self, current, generation, series):
        self.series = series
        self.current = current
        self.generation = generation
        self.started = current["at"] - c.LEAD
        self.samples = []
        self.counts = Counter()
        self.pending = Counter()
        self.traced = Counter()

    def trace(self, when, key):
        offset = when - self.current["at"]
        is_hot = key == 0
        if -1 <= offset < 0:
            band, limit = "warm", 1
        elif 0 <= offset < 1 and (is_hot or key >= c.KEYS):
            band, limit = "trigger", 20 if is_hot else 15
        elif 1 <= offset < 2 and is_hot:
            band, limit = "recovery", 2
        else:
            return False
        slot = (band, is_hot)
        if self.traced[slot] >= limit:
            return False
        self.traced[slot] += 1
        return True

    def sent(self, replica):
        self.counts["sent"] += 1
        self.pending[replica] += 1

    def received(self, replica, status, key, reused):
        self.counts["back"] += 1
        self.pending[replica] -= 1
        if key != 0 and status in ERRORS:
            self.counts["errors"] += 1
            if status == "timeout":
                self.counts["timeouts"] += 1
        if key == 0 and status in ERRORS:
            self.counts["hot_errors"] += 1
        if status == "stale":
            self.counts["stale"] += 1
        if key == 0 and reused:
            self.counts["reuse"] += 1

    async def measure(self):
        try:
            db, cache = await asyncio.gather(*(
                wire.call(service, dict(op="flow", epoch=self.generation), timeout=.25)
                for service in ("db", "cache")
            ))
            if "busy" not in db or "commands" not in cache:
                return
        except (OSError, TimeoutError, ValueError):
            return
        t = max(0, round((time.monotonic() - self.started) * 1000))
        busy, queue = db["busy"], db["queue"]
        db_state = "bad" if queue >= c.QUEUE else "warn" if queue or busy >= c.WORKERS else "ok"
        errors = self.counts["errors"]
        previous_errors = self.samples[-1]["series"]["errors"] if self.samples else 0
        rejected = db.get("rejected", 0)
        previous_rejected = self.samples[-1]["series"]["rejected"] if self.samples else 0
        self.samples.append(dict(
            t=t,
            nodes={
                "users": dict(pending=sum(self.pending.values()), state="bad" if errors > previous_errors else "ok"),
                "api": dict(state="warn" if queue else "ok"),
                **{f"api-{i}": dict(state="ok" if self.pending[i] else "idle") for i in range(1, len(c.APPS) + 1)},
                "cache": dict(hot_ready=cache["hot_ready"], hot_lease=cache["hot_lease"],
                              state="ok" if cache["hot_ready"] else "warn"),
                "db": dict(busy=busy, queue=queue, state=db_state),
            },
            edges={
                "traffic": dict(out=self.counts["sent"], back=self.counts["back"], state="bad" if errors > previous_errors else "ok"),
                "cache-ops": dict(out=cache["commands"], back=cache["commands"], state="ok" if cache["hot_ready"] else "warn"),
                "db-reads": dict(out=db.get("attempts", 0), back=db.get("done", 0) + rejected,
                                 state="bad" if rejected > previous_rejected else db_state),
            },
            series=dict(attempts=db["hot_attempts"], queue=queue, errors=errors,
                        timeouts=self.counts["timeouts"], reuse=self.counts["reuse"],
                        hot_p99=self.series.hot_p99(), stale=self.counts["stale"], hot_errors=self.counts["hot_errors"],
                        rejected=rejected, hot_done=db.get("hot_done", 0)),
        ))

    async def sample(self):
        while True:
            before = time.monotonic()
            await self.measure()
            await asyncio.sleep(max(0, PERIOD - (time.monotonic() - before)))

    def requests(self, paths, db_paths):
        requests = []
        late_finishes = []
        for tid, path in paths.items():
            replica = path["api"]
            finish, end, *_ = path["events"][-1]
            outcome = "timeout" if end == "timeout" else "ok" if end == "received" else "error"
            hot = path["hot"]
            # A database worker can start or finish after the shopper got an error.
            # Sort DB events first on ties so the timeout stays terminal.
            merged = []
            for entry in db_paths.get(str(tid), []):
                stamp, step, *_ = entry
                if end == "timeout" and stamp > finish:
                    if step == "done":
                        late_finishes.append(round((stamp - self.started) * 1000))
                else:
                    merged.append(entry)
            merged.extend(path["events"])
            events = []
            for stamp, step, *values in sorted(merged, key=lambda event: event[0]):
                at, to, *_ = STEPS[step]
                event = dict(t=max(0, round((stamp - self.started) * 1000)), type=step, at=at, via=f"api-{replica}")
                if to:
                    event["to"] = to
                if values:
                    event["data"] = dict(busy=values[0], queue=values[1])
                events.append(event)
            events[-1]["end"] = True
            label = (f"Phone · App {replica}", f"Смартфон · прил. {replica}") if hot else (
                f"Other item · App {replica}", f"Другой товар · прил. {replica}")
            elapsed = round((path["events"][-1][0] - path["events"][0][0]) * 1000)
            result = {"ok": ("Response", "Ответ"), "timeout": ("Timed out", "Тайм-аут"),
                      "error": ("Error", "Ошибка")}[outcome]
            requests.append(dict(id=str(tid), pair=str(tid), label=label, outcome=outcome,
                                 summary=(f"{result[0]} · {elapsed} ms", f"{result[1]} · {elapsed} мс"),
                                 events=events, rank=0))
        def priority(request):
            if request["outcome"] == "timeout":
                return (0, request["label"][0].startswith("Phone"))
            if request["outcome"] == "error":
                return (1, request["label"][0].startswith("Phone"))
            event_types = {e["type"] for e in request["events"]}
            return (2 if "lease" in event_types else 3 if "wait" in event_types else 4, int(request["id"]))
        requests.sort(key=priority)
        for i, request in enumerate(requests):
            request["rank"] = i
        return requests, late_finishes

    def view(self, paths, db_paths=None, stats=None, active=False):
        name = self.current["name"]
        requests, late_finishes = self.requests(paths, db_paths or {})
        readings = self.samples
        duration = max(DURATION, max(late_finishes, default=0) + 1000, readings[-1]["t"] if readings else 0,
                       max((r["events"][-1]["t"] for r in requests), default=0))
        peak = max((s["series"]["queue"] for s in readings), default=0)
        if stats:
            peak = max(peak, max((row["queue"] for row in stats["rows"].values()), default=0))
        totals = dict(attempts=readings[-1]["series"]["attempts"] if readings else 0,
                      queue=peak, hot_p99=self.series.hot_p99(),
                      **{k: self.counts[k] for k in ("errors", "timeouts", "reuse", "stale", "hot_errors")})
        if stats:
            totals["attempts"] = stats["hot"].get("attempts", 0)
        live = dict(live=True, now=readings[-1]["t"] if readings else 0) if active else {}
        return dict(id=name, label=PRESETS[name], role="before" if name == "naive" else "after",
                    source="panel", **live,
                    config=dict(self.current["cfg"], workers=c.WORKERS, queue=c.QUEUE,
                                hot_query_ms=round(c.HOT_QUERY * 1000), item_deadline_ms=round(c.DB_TIMEOUT * 1000)),
                    duration=duration, trigger=dict(t=TRIGGER, label=("The hot copy expires", "Горячая копия устарела")),
                    samples=readings, requests=requests, causes=causes(name, readings, duration, late_finishes), totals=totals)


# Some observations are useful evidence without a dedicated chart.
for key, label in (("rejected", ("DB refusals", "Отказы БД")), ("hot_done", ("Completed hot-key loads", "Завершённые загрузки ключа"))):
    METRICS.append(dict(key=key, label=label, better="none"))


def causes(name, samples, duration, late_finishes):
    windows = []

    def window(id, anchor, tone, title, text, matches):
        hit = [s for i, s in enumerate(samples) if matches(s, samples[i - 1] if i else s)]
        if not hit:
            return
        start = hit[0]["t"]
        end = min(duration, hit[-1]["t"] + round(PERIOD * 1000))
        if end > start:
            windows.append(dict(id=id, **anchor, tone=tone, title=title, text=text,
                                **{"from": start, "to": end}, evidence=dict(at=hit[-1]["t"])))

    if late_finishes:
        windows.append(dict(id="late-reads", node="db", tone="warn",
                            title=("Work continues after timeout", "База работает и после тайм-аута"),
                            text=("The database finished a read after the app had already returned an error.",
                                  "База закончила чтение, когда приложение уже вернуло ошибку."),
                            **{"from": min(late_finishes), "to": max(late_finishes) + 1000}))

    if name == "naive":
        window("duplicate-loads", dict(edge="db-reads"), "warn",
               ("Same work, many times", "Одна и та же работа"),
               ("Apps started {attempts} loads of the hot key before the first one finished.",
                "До первого ответа приложения начали {attempts} загрузок одного ключа."),
               lambda s, _: s["series"]["attempts"] > 1 and not s["series"]["hot_done"])
        window("queue-full", dict(node="db"), "bad", ("DB queue full", "Очередь БД полна"),
               ("The database refused {rejected} reads while the queue was full.",
                "Пока очередь была полна, база отклонила {rejected} запросов."),
               lambda s, p: s["series"]["rejected"] > p["series"]["rejected"])
        window("timeouts", dict(node="users"), "bad", ("Other items time out", "Тайм-ауты по другим товарам"),
               ("{timeouts} reads for other items exceeded the app deadline during this slowdown.",
                "Во время задержки не уложились в срок {timeouts} запросов по другим товарам."),
               lambda s, p: s["series"]["timeouts"] > p["series"]["timeouts"])
    else:
        window("lease-holder", dict(node="cache"), "good", ("One app holds the lease", "Аренда у одного приложения"),
               ("The cache lets one app refill the hot key. Others wait for its copy.",
                "Кэш даёт одному приложению заполнить ключ. Остальные ждут копию."),
               lambda s, _: bool(s["nodes"]["cache"]["hot_lease"]))
        window("shared-fill", dict(edge="cache-ops"), "good", ("Waiters reuse the copy", "Ожидающие получили копию"),
               ("The shared fill served {reuse} waiting reads for the hot key.",
                "Общая копия ответила на ожидающие запросы по горячему ключу: {reuse}."),
               lambda s, p: s["series"]["reuse"] > p["series"]["reuse"])
    return sorted(windows, key=lambda w: w["from"])


def questions():
    def question(id, run, offset, prompt, yes, no, metric, op, value, explain, then=None):
        entry = dict(id=id, run=run, t=TRIGGER + offset, prompt=prompt,
                     choices=[dict(id="a", label=yes), dict(id="b", label=no)], answer="a",
                     check=dict(run=run, metric=metric, op=op, value=value), explain=explain)
        if then:
            entry["then"] = dict(run=then, t=entry["t"])
        return entry

    return [
        question("same-key", "naive", 0, ("The copy expired. How many loads will reach the database?", "Копия устарела. Сколько загрузок дойдёт до базы?"),
                 ("Several loads of the same key", "Несколько загрузок одного ключа"), ("One load", "Одна загрузка"),
                 "attempts", ">", 1, ("The database saw {attempts} attempts for the hot key during this run.",
                                      "За опыт база получила {attempts} попыток загрузить горячий ключ."), "lease"),
        question("other-items", "naive", 75, ("Can this slowdown break reads for other items?", "Пострадают ли запросы по другим товарам?"),
                 ("Yes, they share the database queue", "Да, у базы общая очередь"), ("No, they use different keys", "Нет, ключи разные"),
                 "errors", ">", 0, ("Other items had {errors} errors. Their reads waited behind hot-key loads or were refused.",
                                    "Ошибок по другим товарам: {errors}. Запросы ждали за горячим ключом или получили отказ."), "lease"),
        question("winner", "lease", 0, ("What reaches the database while apps wait for the lease holder?", "Что дойдёт до базы, пока приложения ждут владельца аренды?"),
                 ("One load for the hot key", "Одна загрузка горячего ключа"), ("A load per app", "По загрузке от каждого приложения"),
                 "attempts", "==", 1, ("There was {attempts} hot-key load. The shared copy served {reuse} waiting reads.",
                                       "Загрузок горячего ключа: {attempts}. Общую копию дождались {reuse} запросов.")),
    ]


def dataset(runs, source="panel"):
    story = []
    for step, name in (("expiry", "naive"), ("lease", "lease")):
        run = next((r for r in runs if r["id"] == name), None)
        if not run:
            continue
        candidate = run["requests"][0] if run["requests"] else None
        until = max((cause["to"] for cause in run["causes"]), default=TRIGGER + 1000)
        story.append(dict(step=step, run=name, t=TRIGGER, until=until,
                          **({"select": candidate["id"]} if candidate else {})))
    return dict(schema=1, slug="cache-stampede", recorded=date.today().isoformat(), source=source,
                topology=TOPOLOGY, metrics=METRICS, runs=runs, story=story, questions=questions(),
                vocab={key: dict(text=details[2:4], **({"tone": details[4]} if len(details) > 4 else {}))
                       for key, details in STEPS.items()},
                compare=[dict(before="naive", after="lease", metrics=["attempts", "queue", "errors", "timeouts"])])
