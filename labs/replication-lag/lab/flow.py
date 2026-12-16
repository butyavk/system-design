"""Flow data for the replication-lag panel: topology, vocabulary, per-run measurements and questions."""

import asyncio
from datetime import date
import functools
import time
import traceback

from lab.config import ACK_TIMEOUT, APPS, CAPACITY, LEAD, PRESETS, STORES, settings

PRIMARY, REPLICA_A, REPLICA_B = STORES
SLOW_LAG_MS = 1000      # a replica this far behind outlasts every reload of a session
SLOW_READ_MS = 200      # a read this slow is a read that waited or moved to the primary
GAP_MS = 300            # measured spans closer than this are one span
B_SAMPLE_MIN = 20       # fewer reads from replica B than this prove nothing about it
SLOW_READS_MIN = 10     # the least number of slow reads that counts as a cost of the fix
STEP_MS = 100

# Each pair is one logical request in every run: the user, and the reload (0-6) after the save.
# A reload goes to replica A when user + reload is even and to replica B when it is odd.
# Users 1-24 save before the trigger and users 25-48 after it.
PLAN = (
    # Before the trigger: immediate and quick reloads meet the normal replica gap, later ones do not.
    (4, 0), (7, 0), (12, 0), (9, 1), (14, 1), (8, 2), (6, 3), (10, 4), (11, 5), (15, 6),
    # After the trigger, replica B picks: every one of them reads from the lagging replica.
    (25, 0), (26, 1), (27, 0), (28, 1), (29, 0), (30, 1), (31, 0), (32, 1), (33, 0), (34, 1),
    (35, 0), (36, 1), (38, 1), (40, 1),
    # After the trigger, replica B reloads that follow a fresh read from replica A.
    (26, 3), (28, 3), (30, 3), (27, 6), (29, 4), (31, 6),
    # After the trigger, replica A picks.
    (27, 1), (31, 1), (26, 2), (30, 4),
)
TRACED_USERS = frozenset(user for user, _ in PLAN)
AFTER_USER = 25         # sessions from this user on start after the trigger

COMPARE = [
    {"before": "any", "after": "write-lsn",
     "metrics": ["stale", "stale_after", "backward", "primary_reads", "slow", "errors", "read99"]},
    {"before": "any", "after": "window",
     "metrics": ["stale", "stale_after", "backward", "primary_reads", "slow", "errors", "read99"]},
]
RUN_ORDER = ("any", "window", "write-lsn", "sticky", "seen-lsn", "all-primary", "bounded",
             "async-crash", "semi-crash", "no-ack", "custom")
ROLES = {"any": "before", "write-lsn": "after", "window": "after"}
LABELS = {
    "any": ["Any replica", "Любая реплика"],
    "window": ["Primary after save", "Основной узел после сохранения"],
    "write-lsn": ["Carry the write's LSN", "Передаём LSN записи"],
    "sticky": ["Sticky replica", "Закреплённая реплика"],
    "seen-lsn": ["Highest LSN seen", "Наибольшая увиденная LSN"],
    "all-primary": ["All reads to the primary", "Все чтения на основной узел"],
    "bounded": ["Bounded replica wait", "Ожидание реплики с таймаутом"],
    "async-crash": ["Async failover", "Переключение при сбое, async"],
    "semi-crash": ["Semi-sync failover", "Переключение при сбое, semi-sync"],
    "no-ack": ["Semi-sync without ACK", "Semi-sync без подтверждения"],
    "custom": ["Custom settings", "Свои настройки"],
}
TRIGGERS = {
    "spike": ["Replica B starts to lag", "Реплика B начинает отставать"],
    "heavy": ["Both replicas start to lag", "Обе реплики начинают отставать"],
    "crash": ["The primary crashes", "Основной узел падает"],
    "none": ["The second wave of users arrives", "Приходит вторая волна пользователей"],
}


def node(node_id, kind, en, ru, col, row, **fields):
    return dict(id=node_id, kind=kind, label=[en, ru], col=col, row=row, **fields)


def gauge(key, en, ru, style="number", **fields):
    return dict(key=key, label=[en, ru], style=style, **fields)


def edge(edge_id, start, end, en, ru):
    return {"id": edge_id, "from": start, "to": end, "label": [en, ru]}


def replica_gauges():
    return [gauge("lag", "Lag, ms", "Отставание, мс", "bar", max=3500),
            gauge("behind", "Entries behind", "Записей не хватает", "bar", max=24),
            gauge("applied", "Applied LSN", "Применено, LSN")]


TOPOLOGY = {
    "nodes": [
        node("clients", "clients", "Users", "Пользователи", 0, 1,
             gauges=[gauge("stale", "Stale reads", "Устаревшие чтения"),
                     gauge("slow", "Slow reads", "Медленные чтения"),
                     gauge("errors", "Refused reads", "Отказы в чтении")]),
        node("app", "service", "App servers", "Серверы приложения", 1, 1,
             gauges=[gauge("waiting", "Reads waiting", "Чтения ждут")]),
        node(PRIMARY, "database", "Primary", "Основной узел", 2, 1,
             gauges=[gauge("lsn", "Log position, LSN", "Позиция журнала, LSN"),
                     gauge("busy", "Read slots", "Слоты чтения", "slots", max=CAPACITY),
                     gauge("served", "Reads served", "Чтений обслужено")]),
        node(REPLICA_A, "database", "Replica A", "Реплика A", 2, 0, gauges=replica_gauges()),
        node(REPLICA_B, "database", "Replica B", "Реплика B", 2, 2, gauges=replica_gauges()),
    ],
    "edges": [
        edge("ingress", "clients", "app", "Saves and reloads", "Сохранения и перезагрузки"),
        edge("to-primary", "app", PRIMARY, "Writes and primary reads", "Записи и чтения с основного узла"),
        edge("to-replica-a", "app", REPLICA_A, "Reads and LSN checks", "Чтения и проверки LSN"),
        edge("to-replica-b", "app", REPLICA_B, "Reads and LSN checks", "Чтения и проверки LSN"),
        edge("repl-a", PRIMARY, REPLICA_A, "Replication log", "Журнал репликации"),
        edge("repl-b", PRIMARY, REPLICA_B, "Replication log", "Журнал репликации"),
    ],
}


def vocab(en, ru, **fields):
    return dict(text=[en, ru], **fields)


VOCAB = {
    "save": vocab("The user saves a new profile name.", "Пользователь сохраняет новое имя в профиле."),
    "write": vocab("The app sends the write to the primary.", "Приложение отправляет запись на основной узел."),
    "commit": vocab("The primary commits the write at LSN {lsn}.", "Основной узел фиксирует запись на позиции {lsn}."),
    "ack": vocab("The primary confirms the write.", "Основной узел подтверждает запись."),
    "sync-wait": vocab("The app waits until a replica also has the write.", "Приложение ждёт, пока запись появится и на реплике.", tone="warn"),
    "sync-ok": vocab("A replica has the write, so the app can confirm it.", "Запись есть и на реплике, приложение может её подтвердить.", tone="good"),
    "sync-timeout": vocab("No replica confirmed the write in {ack_ms} ms.", "Ни одна реплика не подтвердила запись за {ack_ms} мс.", tone="bad"),
    "saved": vocab("The user sees the change saved.", "Пользователь видит, что изменение сохранено.", tone="good"),
    "save-failed": vocab("The user sees that the save could not be confirmed.", "Пользователь видит, что сохранение не подтверждено.", tone="bad"),
    "replicate": vocab("Replica {replica} applies the write {lag} ms after the commit.",
                       "Реплика {replica} применяет запись через {lag} мс после фиксации."),
    "reload": vocab("The user reloads the profile.", "Пользователь перезагружает профиль."),
    "window": vocab("The save is {age} ms old, inside the {window_ms} ms window, so the app reads from the primary.",
                    "Сохранению {age} мс, это внутри окна в {window_ms} мс, поэтому приложение читает с основного узла."),
    "check": vocab("The app asks replica {replica} how far it has applied the log.",
                   "Приложение спрашивает реплику {replica}, до какой позиции она применила журнал."),
    "behind": vocab("Replica {replica} is at LSN {applied}, the write is at {floor}: it must wait.",
                    "Реплика {replica} на позиции {applied}, запись на {floor}: нужно ждать.", tone="warn"),
    "caught-up": vocab("Replica {replica} is at LSN {applied}, so it has the write at {floor}.",
                       "Реплика {replica} на позиции {applied}, значит запись {floor} у неё уже есть.", tone="good"),
    "give-up": vocab("No replica reached the write in {wait_ms} ms, so the read goes to the primary.",
                     "Ни одна реплика не дошла до записи за {wait_ms} мс, поэтому чтение уходит на основной узел.", tone="warn"),
    "give-up-one": vocab("Replica {replica} did not reach the write in {wait_ms} ms, so the read goes to the primary.",
                         "Реплика {replica} не дошла до записи за {wait_ms} мс, поэтому чтение уходит на основной узел.", tone="warn"),
    "bounded-timeout": vocab("No replica reached the write in {wait_ms} ms, so the app gives up.",
                             "Ни одна реплика не дошла до записи за {wait_ms} мс, приложение сдаётся.", tone="bad"),
    "read": vocab("The app reads the profile from replica {replica}.", "Приложение читает профиль с реплики {replica}."),
    "read-primary": vocab("The app reads the profile from the primary.", "Приложение читает профиль с основного узла."),
    "stale-reply": vocab("Replica {replica} answers with the old name: it is at LSN {applied}, the write is at {floor}.",
                         "Реплика {replica} отвечает старым именем: она на позиции {applied}, запись на {floor}.", tone="bad"),
    "fresh-reply": vocab("Replica {replica} answers with the new name.", "Реплика {replica} отвечает новым именем.", tone="good"),
    "fresh-primary": vocab("The primary answers with the new name.", "Основной узел отвечает новым именем.", tone="good"),
    "old-reply": vocab("Replica {replica} answers with the old name. The save was never confirmed to the user.",
                       "Реплика {replica} отвечает старым именем. Сохранение пользователю так и не подтвердили.", tone="warn"),
    "old-primary": vocab("The primary answers with the old name. The save was never confirmed to the user.",
                         "Основной узел отвечает старым именем. Сохранение пользователю так и не подтвердили.", tone="warn"),
    "refused": vocab("All {capacity} read slots on the primary are busy, so it refuses the read.",
                     "Все слоты чтения на основном узле заняты ({capacity}), он отказывает.", tone="bad"),
    "unreachable": vocab("The store does not answer.", "Узел не отвечает.", tone="bad"),
    "shown-ok": vocab("The user sees the new name.", "Пользователь видит новое имя.", tone="good"),
    "shown-late": vocab("The user sees the new name after {ms} ms.", "Пользователь видит новое имя через {ms} мс.", tone="warn"),
    "shown-old-unsaved": vocab("The user sees the old name. The save was never confirmed.",
                               "Пользователь видит старое имя. Сохранение так и не подтвердили.", tone="warn"),
    "shown-stale": vocab("The user sees the old name, although the save succeeded.",
                         "Пользователь видит старое имя, хотя сохранение прошло.", tone="bad"),
    "shown-error": vocab("The user sees an error instead of the profile.", "Пользователь видит ошибку вместо профиля.", tone="bad"),
}


def metric(key, en, ru, better, **fields):
    return dict(key=key, label=[en, ru], better=better, **fields)


METRICS = [
    metric("lag_a", "Replica A lag, ms", "Отставание реплики A, мс", "lower", chart=True, max=3500),
    metric("lag_b", "Replica B lag, ms", "Отставание реплики B, мс", "lower", chart=True, max=3500),
    metric("stale_rate", "Stale reads in the last second", "Устаревшие чтения за последнюю секунду", "lower", chart=True),
    metric("primary_busy", "Busy read slots on the primary", "Занятые слоты чтения на основном узле", "lower",
           chart=True, max=CAPACITY),
    metric("stale", "Stale reads", "Устаревшие чтения", "lower"),
    metric("stale_after", "Stale reads after the trigger", "Устаревшие чтения после сбоя", "lower"),
    metric("backward", "Reads that went back to an older name", "Чтения, где имя вернулось к старому", "lower"),
    # Every read the app sent to the primary, refused ones included: served (the primary's gauge) plus
    # refused (`errors`, which only the primary's full read slots produce on these routes).
    metric("primary_reads", "Reads sent to the primary", "Чтения, отправленные на основной узел", "lower"),
    metric("slow", "Slow reads", "Медленные чтения", "lower"),
    metric("errors", "Refused reads", "Отказы в чтении", "lower"),
    metric("read99", "Slowest 1% of reads, ms", "Самый медленный 1% чтений, мс", "lower"),
]


def question(question_id, run_id, other, t, prompt, choices, answer, check, explain):
    return dict(id=question_id, run=run_id, t=t, prompt=prompt,
                choices=[dict(id=key, label=label) for key, label in choices], answer=answer,
                check=dict(run=run_id, **check), explain=explain, then=dict(run=other, t=t))


QUESTIONS = [
    question("quick-reload", "any", "write-lsn", 0,
             ["Every save has been acknowledged and nothing is broken. Do reloads right after a save show the new name?",
              "Каждое сохранение подтверждено, ничего не сломано. Покажут ли перезагрузки сразу после сохранения новое имя?"],
             [("yes", ["Yes, the primary has the write", "Да, запись уже на основном узле"]),
              ("no", ["Not always, a replica can be behind", "Не всегда, реплика может отставать"])],
             "no", dict(metric="stale_before", op=">=", value=24),
             ["{stale_before} of {reads_before} reloads before the trigger showed the old name, because a replica applies a write {base_ms} ms or more after the primary.",
              "До сбоя старое имя показали {stale_before} перезагрузок из {reads_before}: реплика применяет запись не раньше чем через {base_ms} мс после основного узла."]),
    question("spike-b", "any", "write-lsn", round(LEAD * 1000),
             ["Replica B now lags. Does it catch up before the users' next reloads?",
              "Реплика B отстаёт. Успеет ли она догнать до следующих перезагрузок пользователей?"],
             [("yes", ["Yes, soon", "Да, скоро"]),
              ("no", ["No, every read from B is stale", "Нет, каждое чтение с B устаревшее"])],
             "no", dict(metric="stale_b_share_after", op=">=", value=100),
             ["Replica B served {reads_b_after} reads after the trigger and {stale_b_after} of them were stale.",
              "Реплика B обслужила после сбоя {reads_b_after} чтений, и устаревших среди них {stale_b_after}."]),
    question("back-in-time", "any", "write-lsn", round(LEAD * 1000) + 200,
             ["If replica A shows the new name, can the next reload show the old name again?",
              "Если реплика A покажет новое имя, может ли следующая перезагрузка снова показать старое?"],
             [("no", ["No, newer data never goes away", "Нет, новое не исчезает"]),
              ("yes", ["Yes, if it lands on lagging replica B", "Да, если попадёт на отстающую реплику B"])],
             "yes", dict(metric="backward", op=">=", value=1),
             ["{backward} reloads showed an older name than the reload before them.",
              "{backward} перезагрузок показали более старое имя, чем предыдущая."]),
    question("replica-stuck", "write-lsn", "any", 0,
             ["A read carries the LSN of the save. What will the app do if replica B stays behind?",
              "В запросе указан LSN сохранения. Что сделает приложение, если реплика B не догонит основной узел?"],
             [("serve", ["Reads the old copy anyway", "Всё равно читает старую копию"]),
              ("primary", ["Waits, then reads from the primary", "Ждёт, потом читает с основного узла"])],
             "primary", dict(metric="fallback", op=">=", value=1),
             ["{fallback} reads waited {wait_ms} ms for a replica and then moved to the primary, and {stale} reads were stale.",
              "{fallback} чтений ждали реплику {wait_ms} мс и ушли на основной узел, устаревших чтений: {stale}."]),
    question("fix-cost", "write-lsn", "any", round(LEAD * 1000),
             ["When replica B falls behind, will every read that falls back to the primary succeed?",
              "Когда реплика B отстанет, сможет ли основной узел обслужить все перенаправленные чтения?"],
             [("free", ["Yes, the primary can serve them all", "Да, основной узел справится со всеми"]),
              ("slow", ["No, the primary will refuse some reads", "Нет, основной узел откажет в части чтений"])],
             "slow", dict(metric="slow_and_refused", op=">=", value=1),
             ["{slow} reads took {slow_ms} ms or more, and the primary refused {overloaded} reads when all {capacity} slots were busy.",
              "{slow} чтений заняли {slow_ms} мс и больше. Основной узел отказал {overloaded} раз, когда были заняты все слоты ({capacity})."]),
]

STORY = [("stale", "any"), ("lsn", "write-lsn")]


def guard(method):
    """The flow recording must never break the experiment it observes."""
    if asyncio.iscoroutinefunction(method):
        @functools.wraps(method)
        async def wrapper(self, *args, **kwargs):
            try:
                return await method(self, *args, **kwargs)
            except Exception:
                traceback.print_exc()
        return wrapper

    @functools.wraps(method)
    def wrapper(self, *args, **kwargs):
        try:
            return method(self, *args, **kwargs)
        except Exception:
            traceback.print_exc()
    return wrapper


def letter(store):
    return store.rsplit("-", 1)[-1].upper()


class FlowRun:
    def __init__(self, experiment, preset):
        self.exp = experiment
        # A preset id names the preset's own settings. Changed settings make a custom run, which has
        # no recorded twin and so inherits none of a preset's questions.
        run_id = preset if preset in PRESETS and experiment.config == settings(PRESETS[preset]) else "custom"
        config = dict(experiment.config, capacity=CAPACITY, ack_ms=round(ACK_TIMEOUT * 1000), slow_ms=SLOW_READ_MS)
        self.run = dict(id=run_id, label=LABELS[run_id], role=ROLES.get(run_id, "other"), source="panel",
                        config=config, duration=1,
                        trigger=dict(t=round(LEAD * 1000), label=TRIGGERS[config["fault"]]),
                        samples=[], requests=[], causes=[], totals={})
        self.start = None
        self.finished = False
        self.ingress = [0, 0]
        self.head = 0
        self.created = {}
        self.created_head = 0
        self.positions = {}
        self.pending = {}
        self.applied = {}
        self.writes = {}
        self.reads = {}

    def ms(self, moment):
        return round((moment - self.start) * 1000)

    def options(self, user, index=None):
        traced = user in TRACED_USERS if index is None else (user, index) in PLAN
        return {"trace": True} if traced and self.start is not None else {}

    @guard
    def record_write(self, user, name, reply, sent, done):
        if user in TRACED_USERS:
            self.writes[user] = dict(name=name, reply=reply, sent=sent, done=done)
            if "lsn" in reply:
                self.pending[user] = reply["lsn"]

    @guard
    def record_read(self, user, index, reply, sent, done, sample):
        if (user, index) in PLAN:
            self.reads[(user, index)] = dict(reply=reply, sent=sent, done=done, sample=sample)

    @guard
    async def tick(self):
        exp = self.exp
        now = time.monotonic()
        stores = list(STORES)
        replies = await asyncio.gather(*(exp.rpc(s, "position") for s in stores),
                                       *(exp.rpc(a, "stats") for a in APPS), return_exceptions=True)
        positions = {s: r for s, r in zip(stores, replies) if isinstance(r, dict)}
        stats = [r for r in replies[len(stores):] if isinstance(r, dict)]
        leader = exp.leader
        if leader in positions:
            self.head = positions[leader]["lsn"]
        for store, reply in positions.items():
            self.positions[store] = reply["lsn"]
        if leader in positions and self.head > self.created_head:
            try:
                for lsn, _, _, created in await exp.rpc(leader, "log", after=self.created_head):
                    self.created[lsn] = created
                    self.created_head = max(self.created_head, lsn)
            except (OSError, TimeoutError, asyncio.IncompleteReadError):
                pass
        await self.resolve(positions)
        self.sample(now, positions, stats)

    async def resolve(self, positions):
        """Learn when each replica applied the traced writes."""
        for store, reply in positions.items():
            wanted = [lsn for lsn in self.pending.values() if (store, lsn) not in self.applied and lsn <= reply["lsn"]]
            if not wanted:
                continue
            try:
                times = await self.exp.rpc(store, "applied", lsns=wanted)
            except (OSError, TimeoutError, asyncio.IncompleteReadError):
                continue
            for lsn, moment in times.items():
                if moment is not None:
                    self.applied[(store, int(lsn))] = moment

    def sample(self, now, positions, stats):
        exp = self.exp
        t = max(self.ms(now), self.run["samples"][-1]["t"] + 1 if self.run["samples"] else 0)
        leader = exp.leader
        recent = [r for r in exp.reads if r["t"] >= now - 1]
        sent, back = {}, {}
        for reply in stats:
            for store, count in reply["sent"].items():
                sent[store] = sent.get(store, 0) + count
            for store, count in reply["back"].items():
                back[store] = back.get(store, 0) + count
        waiting = sum(reply["waiting"] for reply in stats)
        busy = positions.get(leader, {}).get("readers", 0)
        replicas = {}
        for store in (REPLICA_A, REPLICA_B):
            applied = self.positions.get(store, 0)
            behind = max(0, self.head - applied) if store != leader else 0
            lag = round((now - self.created.get(applied + 1, now)) * 1000) if behind else 0
            state = "bad" if lag >= SLOW_LAG_MS else "warn" if behind else "ok"
            replicas[store] = dict(state=state, lag=lag, behind=behind, applied=applied)
        stale_by = {s: sum(r["ryw"] and r["store"] == s for r in recent) for s in (REPLICA_A, REPLICA_B)}
        stale_rate = sum(r["ryw"] for r in recent)
        errors_recent = sum(bool(r["error"]) for r in recent)
        primary_down = leader not in positions
        primary_state = "bad" if primary_down or busy >= CAPACITY else "warn" if busy >= CAPACITY - 1 else "ok"
        started = bool(self.ingress[0])
        nodes = {
            "clients": dict(state="bad" if stale_rate or errors_recent else "ok" if started else "idle",
                            stale=sum(r["ryw"] for r in exp.reads), errors=sum(bool(r["error"]) for r in exp.reads),
                            slow=sum(r["ms"] >= SLOW_READ_MS for r in exp.reads)),
            "app": dict(state="warn" if waiting else "ok" if started else "idle", waiting=waiting),
            PRIMARY: dict(state=primary_state, lsn=self.head, busy=busy,
                          served=sum(bool(r["primary"]) and not r["error"] for r in exp.reads)),
            REPLICA_A: replicas[REPLICA_A],
            REPLICA_B: replicas[REPLICA_B],
        }
        primary_recent = sum(bool(r["primary"]) for r in recent)
        edges = {
            "ingress": dict(out=self.ingress[0], back=self.ingress[1], state="idle" if not started else "ok"),
            "to-primary": dict(out=sent.get(leader, 0), back=back.get(leader, 0),
                               state="bad" if errors_recent else "warn" if primary_recent else "ok"),
            "to-replica-a": dict(out=sent.get(REPLICA_A, 0), back=back.get(REPLICA_A, 0),
                                 state="bad" if stale_by[REPLICA_A] else "ok"),
            "to-replica-b": dict(out=sent.get(REPLICA_B, 0), back=back.get(REPLICA_B, 0),
                                 state="bad" if stale_by[REPLICA_B] else "ok"),
            "repl-a": dict(out=self.head, back=replicas[REPLICA_A]["applied"], state=replicas[REPLICA_A]["state"]),
            "repl-b": dict(out=self.head, back=replicas[REPLICA_B]["applied"], state=replicas[REPLICA_B]["state"]),
        }
        series = dict(lag_a=replicas[REPLICA_A]["lag"], lag_b=replicas[REPLICA_B]["lag"],
                      stale_rate=stale_rate, primary_busy=busy)
        self.run["samples"].append(dict(t=t, nodes=nodes, edges=edges, series=series))
        self.run["duration"] = max(self.run["duration"], t)

    @guard
    async def finish(self):
        await self.tick()
        self.finished = True
        self.render()

    # ---- rendering ----------------------------------------------------------------------

    def render(self):
        run = self.run
        run["totals"] = self.totals()
        run["requests"] = self.requests()
        run["duration"] = max([run["duration"]] + [e["t"] for r in run["requests"] for e in r["events"]])
        run["causes"] = self.causes()
        return run

    def totals(self):
        exp = self.exp
        reads = exp.reads
        phases = {phase: exp.metrics([r for r in reads if r["phase"] == phase],
                                     [w for w in exp.writes if w["phase"] == phase])
                  for phase in ("before", "after")}
        phases["all"] = exp.metrics(reads, exp.writes)
        names = dict(reads="reads", ryw="stale", stale_a="stale_a", stale_b="stale_b", monotonic="backward",
                     primary="primary_reads", fallback="fallback", overloaded="overloaded",
                     consistency_timeout="consistency_timeout", read50="read50", read99="read99",
                     stale99="stale99", acked="acked", ack_timeout="ack_timeout", lost="lost")
        totals = {}
        for phase, suffix in (("all", ""), ("before", "_before"), ("after", "_after")):
            for source, name in names.items():
                totals[name + suffix] = phases[phase][source]
        after = [r for r in reads if r["phase"] == "after"]
        from_b = [r for r in after if r["store"] == REPLICA_B and not r["error"]]
        samples = self.run["samples"]
        config = self.run["config"]
        totals.update(
            writes=len(exp.writes), reads_b_after=len(from_b), fresh_b_after=sum(not r["ryw"] for r in from_b),
            slow=sum(r["ms"] >= SLOW_READ_MS for r in reads), slow_after=sum(r["ms"] >= SLOW_READ_MS for r in after),
            errors=sum(bool(r["error"]) for r in reads), errors_after=sum(bool(r["error"]) for r in after),
            peak_lag_a=max((s["series"]["lag_a"] for s in samples), default=0),
            peak_lag_b=max((s["series"]["lag_b"] for s in samples), default=0),
            peak_stale_rate=max((s["series"]["stale_rate"] for s in samples), default=0),
            peak_busy=max((s["series"]["primary_busy"] for s in samples), default=0),
            peak_waiting=max((s["nodes"]["app"]["waiting"] for s in samples), default=0),
            capacity=CAPACITY, wait_ms=config["wait_ms"], window_ms=config["window_ms"],
            spike_ms=config["spike_ms"], base_ms=config["base_ms"], ack_ms=config["ack_ms"],
            slow_ms=SLOW_READ_MS,
        )
        # Whole percent of the reads that replica B served after the trigger and that were stale. It is 0
        # without a real sample, so an empty sample cannot pass a question about "every read from B".
        totals["stale_b_share_after"] = (100 * totals["stale_b_after"] // totals["reads_b_after"]
                                         if totals["reads_b_after"] >= B_SAMPLE_MIN else 0)
        # At least 1 only when there are slow reads (SLOW_READS_MIN or more) and also refused reads.
        totals["slow_and_refused"] = min(totals["slow"] // SLOW_READS_MIN, totals["overloaded"])
        return totals

    def spans(self, condition, score, pick="peak"):
        found = []
        for sample in self.run["samples"]:
            if not condition(sample):
                continue
            value = score(sample)
            if found and sample["t"] - found[-1]["last"] <= GAP_MS:
                span = found[-1]
                span["last"] = sample["t"]
                if value > span["best"]:
                    span["best"], span["at"] = value, sample["t"]
            else:
                found.append(dict(first=sample["t"], last=sample["t"], best=value, at=sample["t"]))
        if not found:
            return None
        return found[0] if pick == "first" else max(found, key=lambda span: span["best"])

    def causes(self):
        run = self.run
        samples = run["samples"]
        if len(samples) < 2:
            return []
        config = run["config"]
        route = config["route"]
        causes = []

        def lags(s):
            return s["series"]["lag_a"], s["series"]["lag_b"]

        def add(cause_id, span, node_id, tone, title, text, series, **extra):
            if span is None:
                return
            end = min(run["duration"], span["last"] + STEP_MS)
            causes.append(dict(id=cause_id, **{"from": min(span["first"], end - 1), "to": end},
                               node=node_id, tone=tone, title=title, text=text,
                               evidence=dict(series=series, at=span["at"]), **extra))

        span = self.spans(lambda s: any(lags(s)) and max(lags(s)) < SLOW_LAG_MS,
                          lambda s: s["nodes"][REPLICA_A]["lag"], "first")
        add("normal-lag", span, REPLICA_A, "warn",
            ["Replicas trail the primary", "Реплики отстают от основного узла"],
            ["At the start of the run, replica A fell {replica-a.lag} ms behind. A read from that replica can return the old name.",
             "В начале опыта реплика A отстала на {replica-a.lag} мс. Чтение с этой реплики может вернуть старое имя."],
            "lag_a")

        span = self.spans(lambda s: max(lags(s)) >= SLOW_LAG_MS,
                          lambda s: max(s["nodes"][REPLICA_A]["behind"], s["nodes"][REPLICA_B]["behind"]))
        if span:
            sample = next(s for s in samples if s["t"] == span["at"])
            slow = REPLICA_A if lags(sample)[0] >= lags(sample)[1] else REPLICA_B
            add("lag-spike", span, slow, "warn",
                [f"Replica {letter(slow)} falls far behind", f"Реплика {letter(slow)} сильно отстаёт"],
                [f"Replica {letter(slow)} was {{{slow}.lag}} ms behind when the backlog peaked, with {{{slow}.behind}} log entries left to apply.",
                 f"Реплика {letter(slow)} на пике очереди отставала на {{{slow}.lag}} мс. Осталось применить {{{slow}.behind}} {{{slow}.behind|запись|записи|записей}}."],
                "lag_b" if slow == REPLICA_B else "lag_a")

        span = self.spans(lambda s: s["series"]["stale_rate"] >= 1, lambda s: s["series"]["stale_rate"])
        add("stale-reads", span, "clients", "bad",
            ["Users miss their own save", "Пользователи не видят своё сохранение"],
            ["At the peak, {stale_rate} reads in one second returned the name from before the save.",
             "В пик сбоя за секунду старое имя вернулось {stale_rate} {stale_rate|раз|раза|раз}."],
            "stale_rate")

        if route in ("write-lsn", "seen-lsn", "bounded"):
            span = self.spans(lambda s: s["nodes"]["app"]["waiting"] >= 1, lambda s: s["nodes"]["app"]["waiting"])
            add("lsn-wait", span, "app", "good",
                ["Reads wait for their write", "Чтение ждёт свою запись"],
                ["At the peak, the app held {waiting} reads while checking whether replicas had applied the required write.",
                 "В пик ожидания в очереди было {waiting} {waiting|чтение|чтения|чтений}. Приложение проверяло, дошла ли запись до реплик."],
                "stale_rate")

        if route != "primary" and route in ("window", "write-lsn", "seen-lsn"):
            span = self.spans(lambda s: s["nodes"][PRIMARY]["busy"] >= 1, lambda s: s["nodes"][PRIMARY]["served"])
            if route == "window":
                text = ["For {window_ms} ms after a save the app reads from the primary. By this point the primary had served {served} reads.",
                        "В течение {window_ms} мс после сохранения приложение читает с основного узла. К этому моменту узел обслужил {served} {served|чтение|чтения|чтений}."]
            elif route == "write-lsn":
                # The app checks only the replica it picked for the read, not every replica.
                text = ["The app switched a read to the primary when the replica it checked had not applied the required write in time. By this point the primary had served {served} reads.",
                        "Если реплика, которую проверило приложение, не успевала применить нужную запись, чтение уходило на основной узел. К этому моменту узел обслужил {served} {served|чтение|чтения|чтений}."]
            else:
                text = ["The app switched reads to the primary when no replica had the required write. By this point the primary had served {served} reads.",
                        "Если нужной записи не было ни на одной реплике, приложение читало с основного узла. К этому моменту узел обслужил {served} {served|чтение|чтения|чтений}."]
            add("primary-reads", span, PRIMARY, "good",
                ["The primary answers what replicas cannot", "Основной узел отвечает за то, что реплики не могут"],
                text, "primary_busy")

        def full(sample):
            return sample["nodes"][PRIMARY]["busy"] >= CAPACITY

        span = self.spans(full, lambda s: s["nodes"]["clients"]["errors"])
        if span and span["best"] > 0:
            add("primary-full", span, PRIMARY, "bad",
                ["The primary runs out of read slots", "На основном узле кончаются слоты чтения"],
                ["When the primary ran out of read slots, all {capacity} were busy. By then it had refused {errors} reads.",
                 "В момент перегрузки были заняты все слоты чтения ({capacity}). К этому моменту узел отклонил {errors} {errors|чтение|чтения|чтений}."],
                "primary_busy")
        causes.sort(key=lambda c: (c["from"], c["id"]))
        return causes

    # ---- traced requests ---------------------------------------------------------------

    def requests(self):
        result = []
        for (user, index), read in self.reads.items():
            write = self.writes.get(user)
            if write is not None:
                result.append(self.request(user, index, write, read))
        result.sort(key=lambda r: (r["rank"], int(r["id"].split("-")[0][1:]), r["id"]))
        return result

    def event(self, moment, kind, at, to=None, **data):
        item = dict(t=self.ms(moment), type=kind, at=at)
        if to:
            item["to"] = to
        data = {k: v for k, v in data.items() if v is not None}
        if data:
            item["data"] = data
        return item

    def request(self, user, index, write, read):
        sample, reply = read["sample"], read["reply"]
        written = write["reply"].get("lsn", 0)
        # With no confirmed write there is no LSN to compare with. Judge the reply by the name then.
        unconfirmed_old = "lsn" not in write["reply"] and reply.get("name") != write["name"]
        events = [self.event(write["sent"], "save", "clients", "app")]
        saved = "lsn" in write["reply"]
        for raw in write["reply"].get("trace", []):
            data = dict(raw["data"])
            if raw["type"] == "ack" and not saved:
                continue
            events.append(self.event(raw["t"], raw["type"], raw["at"], raw["to"], **data))
        events.append(self.event(write["done"], "saved" if saved else "save-failed", "app", "clients"))
        if saved:
            commit = next((e["t"] for e in events if e["type"] == "commit"), None)
            for store in (REPLICA_A, REPLICA_B):
                moment = self.applied.get((store, written))
                if moment is not None and commit is not None and commit <= self.ms(moment) <= self.ms(read["done"]):
                    events.append(self.event(moment, "replicate", PRIMARY, store, replica=letter(store),
                                             lag=self.ms(moment) - commit, lsn=written))
        events.append(self.event(read["sent"], "reload", "clients", "app"))
        latency = round((read["done"] - read["sent"]) * 1000)
        for raw in reply.get("trace", []):
            data = dict(raw["data"])
            kind, at, to = raw["type"], raw["at"], raw["to"]
            if kind in ("check", "behind", "caught-up"):
                data["replica"] = letter(to if kind == "check" else at)
            elif kind == "read":
                kind = "read-primary" if to == PRIMARY else "read"
                if to != PRIMARY:
                    data["replica"] = letter(to)
            elif kind in ("give-up", "bounded-timeout"):
                asked, store = data.pop("asked", None), data.pop("replica", None)
                if kind == "give-up" and asked == 1 and store:
                    kind, data["replica"] = "give-up-one", letter(store)
            elif kind == "reply":
                kind, data = self.reply_event(data, written, at, "lsn" in write["reply"], unconfirmed_old)
            events.append(self.event(raw["t"], kind, at, to, **data))
        error = reply.get("error")
        if error or reply.get("version") is None:
            end, outcome = "shown-error", "error"
        elif sample["ryw"]:
            end, outcome = "shown-stale", "stale"
        elif unconfirmed_old:
            end, outcome = "shown-old-unsaved", "ok"
        elif latency >= SLOW_READ_MS:
            end, outcome = "shown-late", "late"
        else:
            end, outcome = "shown-ok", "ok"
        events.append(self.event(read["done"], end, "app", "clients", ms=latency if outcome == "late" else None))
        events[-1]["end"] = True
        order = sorted(range(len(events)), key=lambda i: (events[i]["t"], i))
        events = [events[i] for i in order]
        # The end event stays last even when a clock rounds the reply a millisecond later.
        events.sort(key=lambda e: bool(e.get("end")))
        for before, after in zip(events, events[1:]):
            after["t"] = max(after["t"], before["t"])
        after_trigger = sample["phase"] == "after"
        rank = 0 if outcome == "error" or (outcome == "stale" and after_trigger) else \
            1 if outcome == "late" else 2 if outcome == "stale" else 3
        return dict(id=f"u{user}-r{index}", pair=f"u{user}-r{index}", label=self.label(user, index),
                    outcome=outcome, summary=self.summary(outcome, reply, written, latency, sample, unconfirmed_old),
                    rank=rank, events=events)

    @staticmethod
    def reply_event(data, written, store, saved, unconfirmed_old):
        error = data.get("error")
        if error == "overloaded":
            return "refused", dict(capacity=CAPACITY)
        if error:
            return "unreachable", {}
        if saved and data["version"] < written:
            return "stale-reply", dict(replica=letter(store), applied=data["applied"], floor=written)
        if unconfirmed_old:
            return ("old-primary", {}) if store == PRIMARY else ("old-reply", dict(replica=letter(store)))
        if store == PRIMARY:
            return "fresh-primary", {}
        return "fresh-reply", dict(replica=letter(store))

    @staticmethod
    def label(user, index):
        when = {0: ("Reload at once", "Перезагрузка сразу"), 1: ("Quick reload", "Быстрая перезагрузка"),
                2: ("Reload a moment later", "Перезагрузка чуть позже"),
                3: ("Reload a moment later", "Перезагрузка чуть позже")}.get(index, ("Late reload", "Поздняя перезагрузка"))
        phase = ("after the trigger", "после сбоя") if user >= AFTER_USER else ("before the trigger", "до сбоя")
        pick = letter(STORES[1 + (user + index) % 2])
        return [f"{when[0]}, {phase[0]}, replica {pick} pick", f"{when[1]}, {phase[1]}, выбрана реплика {pick}"]

    @staticmethod
    def summary(outcome, reply, written, latency, sample, unconfirmed_old=False):
        store = sample["store"]
        if store and store != PRIMARY:
            where = (f"replica {letter(store)}", f"реплики {letter(store)}")
        else:
            where = ("the primary", "основного узла")
        if unconfirmed_old and outcome == "ok":
            return [f"Old name from {where[0]}: the save was never confirmed",
                    f"Старое имя с {where[1]}: сохранение так и не подтвердили"]
        if outcome == "stale":
            missing = written - (reply.get("lsn") or 0)
            back = sample["monotonic"]
            entries = "entry" if missing == 1 else "entries"
            return [f"Old name from {where[0]}: {missing} log {entries} missing" + (", after the new one" if back else ""),
                    f"Старое имя с {where[1]}, не хватало записей: {missing}" + (", после нового" if back else "")]
        if outcome == "error":
            if reply.get("error") == "overloaded":
                return [f"Refused after {latency} ms: no free read slot on the primary",
                        f"Отказ через {latency} мс: на основном узле нет свободного слота чтения"]
            return [f"Failed after {latency} ms", f"Ошибка через {latency} мс"]
        if outcome == "late" and sample["fallback"]:
            return [f"New name from the primary after waiting, {latency} ms",
                    f"Новое имя с основного узла после ожидания, {latency} мс"]
        if outcome == "late":
            return [f"New name from {where[0]} after waiting, {latency} ms",
                    f"Новое имя с {where[1]} после ожидания, {latency} мс"]
        return [f"New name from {where[0]} in {latency} ms", f"Новое имя с {where[1]} за {latency} мс"]


def document(runs, *, source, recorded=None, active=None, only=None):
    by_id = {run["id"]: run for run in runs}
    ordered = sorted(runs, key=lambda r: RUN_ORDER.index(r["id"]) if r["id"] in RUN_ORDER else len(RUN_ORDER))
    compare = [pair for pair in COMPARE if pair["before"] in by_id and pair["after"] in by_id]
    story = []
    for step, run_id in STORY:
        run = by_id.get(run_id)
        if run is None:
            continue
        spike = next((c for c in run["causes"] if c["id"] == "lag-spike"), None)
        trigger = run["trigger"]["t"]
        # Story skips predictions before the step starts, so start at the run's first question.
        begin = min([max(0, trigger - 200)] + [q["t"] for q in QUESTIONS if q["run"] == run_id])
        cue = dict(step=step, run=run_id, t=begin, until=spike["to"] if spike else run["duration"])
        victim = next((r["id"] for r in run["requests"] if r["id"] == "u26-r1"), None)
        if victim:
            cue["select"] = victim
        story.append(cue)
    questions = []
    for item in QUESTIONS:
        if item["run"] not in by_id or item["run"] == active:
            continue
        questions.append(item if item["then"]["run"] in by_id else {k: v for k, v in item.items() if k != "then"})
    metrics = METRICS
    runs_out = [by_id[run["id"]] for run in ordered]
    if only is not None:
        runs_out = [run for run in runs_out if run["id"] == only]
    return dict(schema=1, slug="replication-lag", recorded=recorded or date.today().isoformat(), source=source,
                topology=TOPOLOGY, vocab=VOCAB, metrics=metrics, runs=runs_out, compare=compare,
                questions=questions, story=story)
