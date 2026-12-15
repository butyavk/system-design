"""Flow schema data and measurements for the rate-limiter panel."""

from collections import Counter
from datetime import date
import time

from . import config as c

COMPARE = [
    {"before": "fixed", "after": "sliding",
     "metrics": ["peak_rolling", "bot_admitted", "bot_rejected", "peak_queue", "ordinary_errors"]},
    {"before": "local", "after": "protected",
     "metrics": ["bot_admitted", "peak_aligned", "peak_queue", "backend_errors"]},
]
PRESET_IDS = tuple(run_id for pair in COMPARE for run_id in (pair["before"], pair["after"]))
ROLES = {pair[role]: role for pair in COMPARE for role in ("before", "after")}
LABELS = {
    "unlimited": ["No limit", "Без лимита"],
    "protected": ["Shared atomic counter", "Общий атомарный счётчик"],
    "fixed": ["Fixed window", "Фиксированное окно"],
    "sliding": ["Sliding log", "Скользящее окно"],
    "token": ["Token bucket", "Корзина токенов"],
    "token-steady": ["Token bucket under load", "Корзина токенов под нагрузкой"],
    "local": ["Local counters", "Локальные счётчики"],
    "split": ["Separate read and write", "Раздельные чтение и запись"],
    "atomic": ["Atomic batch check", "Атомарная проверка серии запросов"],
    "slow-open": ["Slow store, pass through", "Медленное хранилище, пропуск"],
    "down-open": ["Store down, pass through", "Хранилище недоступно, пропуск"],
    "down-closed": ["Store down, reject", "Хранилище недоступно, отказ"],
    "down-local": ["Store down, local quota", "Хранилище недоступно, локальная квота"],
    "custom": ["Custom settings", "Свои настройки"],
}
GATEWAY = "gateways"


def node(node_id, kind, en, ru, col, row=0, **fields):
    return dict(id=node_id, kind=kind, label=[en, ru], col=col, row=row, **fields)


def gauge(key, en, ru, *, style="number", **fields):
    return dict(key=key, label=[en, ru], style=style, **fields)


def edge(edge_id, start, end, en, ru):
    return {"id": edge_id, "from": start, "to": end, "label": [en, ru]}


TOPOLOGY = {
    "groups": {"gateways": [f"{c.GATEWAYS} gateways", f"{c.GATEWAYS} шлюза"]},
    "nodes": [
        node("clients", "clients", "Clients", "Клиенты", 0),
        # The box is a node with the group's id; each gateway is a replica inside it.
        node(GATEWAY, "gateway", "Gateways", "Шлюзы", 1,
             gauges=[gauge("local_counters", "Local counters", "Локальные счётчики")]),
        *(node(f"gateway-{i}", "gateway", f"Gateway {i}", f"Шлюз {i}", 1, group=GATEWAY)
          for i in range(1, c.GATEWAYS + 1)),
        node("store", "store", "Quota store", "Хранилище квот", 1, 1,
             gauges=[gauge("store_entries", "Bot entries", "Записи бота")]),
        node("backend", "service", "Backend", "Бэкенд", 2,
             gauges=[gauge("busy", "Busy slots", "Занятые слоты", style="slots", max=c.SLOTS),
                     gauge("queue", "Queue", "Очередь", style="slots", max=c.QUEUE)]),
    ],
    "edges": [
        edge("ingress", "clients", GATEWAY, "Requests", "Запросы"),
        edge("quota", GATEWAY, "store", "Quota operations", "Операции с квотой"),
        edge("upstream", GATEWAY, "backend", "Admitted requests", "Пропущенные запросы"),
    ],
}


def vocab(en, ru, **fields):
    return dict(text=[en, ru], **fields)


VOCAB = {
    "send": vocab("The client sends a request to gateway {gateway}.",
                  "Клиент отправляет запрос на шлюз {gateway}."),
    "decide": vocab("The gateway asks the store to check and update the quota together.",
                    "Шлюз просит хранилище проверить и обновить квоту одной операцией."),
    "get": vocab("The gateway reads the shared counter.", "Шлюз читает общий счётчик."),
    "set": vocab("The gateway writes the shared counter.", "Шлюз обновляет общий счётчик."),
    "local-check": vocab("The gateway checks its own quota for this key.",
                         "Шлюз проверяет свою квоту для этого ключа."),
    "store-reply": vocab("The store replies to the gateway.", "Хранилище отвечает шлюзу."),
    "store-fault": vocab("The store did not return a usable reply.", "Шлюз не получил ответ от хранилища.", tone="warn"),
    "deny": vocab("The limiter refuses the request.", "Лимитер отклоняет запрос.", tone="warn"),
    "forward": vocab("The gateway forwards the request to the backend.", "Шлюз передаёт запрос бэкенду."),
    "wait": vocab("The request joins the queue at position {position}.",
                  "Запрос встаёт в очередь на место {position}.", tone="warn"),
    "work": vocab("The backend starts work and brings the busy slot count to {busy}.",
                  "Бэкенд начинает обработку и доводит число занятых слотов до {busy}."),
    "queue-full": vocab("The backend refuses the request with {queue} already waiting.",
                        "Бэкенд отклоняет запрос, пока в очереди ждут {queue} запросов.", tone="bad"),
    "backend-reply": vocab("The backend returns a successful response.", "Бэкенд возвращает успешный ответ."),
    "backend-refusal": vocab("The backend reports overload to the gateway.",
                             "Бэкенд сообщает шлюзу о перегрузке.", tone="bad"),
    "ok": vocab("The client receives a successful response.", "Клиент получает успешный ответ.", tone="good"),
    "limited": vocab("The client receives HTTP {status} from the limiter.",
                     "Клиент получает HTTP {status} от лимитера.", tone="warn"),
    "overloaded": vocab("The client receives HTTP {status} because the backend is full.",
                        "Клиент получает HTTP {status} из-за перегрузки бэкенда.", tone="bad"),
}


def metric(key, en, ru, better, **fields):
    return dict(key=key, label=[en, ru], better=better, **fields)


METRICS = [
    metric("bot_rolling", "Bot admissions in the last second", "Допуски бота за последнюю секунду",
           "lower", chart=True),
    metric("backend_queue", "Backend queue", "Очередь бэкенда", "lower"),
    metric("peak_rolling", "Peak bot admissions in a rolling second", "Пик допусков бота за скользящую секунду", "lower"),
    metric("bot_admitted", "Bot requests admitted", "Пропущенные запросы бота", "lower"),
    metric("bot_rejected", "Bot requests rate-limited", "Запросы бота, отклонённые лимитером", "higher"),
    metric("peak_aligned", "Peak bot admissions in an aligned window", "Пик допусков бота за фиксированное окно", "lower"),
    metric("peak_queue", "Peak backend queue", "Пик очереди бэкенда", "lower"),
    metric("ordinary_errors", "Ordinary requests refused by backend", "Запросы обычных клиентов, отклонённые бэкендом", "lower"),
    metric("backend_errors", "Requests refused by backend", "Запросы, отклонённые бэкендом", "lower"),
]


def question(question_id, run_id, next_id, prompt, yes, no, answer, key, value, explain):
    t = c.TRIGGER * 1000
    return dict(id=question_id, run=run_id, t=t, prompt=prompt,
                choices=[dict(id="yes", label=yes), dict(id="no", label=no)], answer=answer,
                check=dict(run=run_id, metric=key, op="==", value=value),
                explain=explain, then=dict(run=next_id, t=t))


QUESTIONS = [
    question("cross-boundary", "fixed", "sliding",
             ["Can the bot spend both fixed quotas within a single sliding second?",
              "Может ли бот потратить обе фиксированные квоты за одну скользящую секунду?"],
             ["Yes, the fixed counter resets.", "Да, фиксированный счётчик сбрасывается."],
             ["No, the first burst still counts.", "Нет, первый всплеск ещё учитывается."],
             "yes", "peak_rolling", 2 * c.LIMIT,
             ["The bot passes {peak_rolling} requests in one sliding second with a quota of {limit} per fixed window.",
              "За скользящую секунду проходят {peak_rolling} запросов бота при квоте {limit} на фиксированное окно."]),
    question("keep-counting", "sliding", "fixed",
             ["Will any requests in the next bot burst pass the sliding window?",
              "Пройдёт ли хоть один запрос из следующего всплеска бота через скользящее окно?"],
             ["Yes, the boundary frees the quota.", "Да, граница освобождает квоту."],
             ["No, the first burst still counts.", "Нет, первый всплеск ещё учитывается."],
             "no", "after_boundary_admitted", 0,
             ["Admissions from the next burst stay at {after_boundary_admitted} while the first burst fills the window.",
              "Пока окно занято первым всплеском, допусков из следующего — {after_boundary_admitted}."]),
    question("spread-key", "local", "protected",
             ["Can one bot key spend a separate quota at every gateway?",
              "Может ли один ключ бота потратить отдельную квоту на каждом шлюзе?"],
             ["Yes, each gateway has its own counter.", "Да, у каждого шлюза свой счётчик."],
             ["No, the gateways share the counter.", "Нет, у шлюзов общий счётчик."],
             "yes", "peak_aligned", c.LIMIT * c.GATEWAYS,
             ["The bot passes {peak_aligned} requests in a window by spending {gateways} separate quotas.",
              "С {gateways} отдельными квотами число допусков бота за окно доходит до {peak_aligned}."]),
]


def document(runs, *, source, recorded=None, active=None):
    by_id = {run["id"]: run for run in runs}
    story = []
    fixed = by_id.get("fixed")
    sliding = by_id.get("sliding")
    denied = {r["pair"] for r in sliding["requests"] if r["outcome"] == "dropped"} if sliding else set()
    slips = [r for r in fixed["requests"] if r["rank"] == 0 and r["pair"] in denied] if fixed else []
    twin = min(slips, key=lambda r: int(r["id"]))["pair"] if slips else None
    for step in ("fixed", "sliding"):
        run = by_id.get(step)
        if run:
            t = run["trigger"]["t"]
            sends = [r["events"][0]["t"] for r in run["requests"] if
                     r["label"][0] == "Bot before the boundary"]
            cause = next((c for c in run["causes"] if c["tone"] in ("good", "bad")), None)
            cue = dict(step=step, run=step, t=min(sends, default=min(t, run["duration"])),
                       until=cause["to"] if cause else run["duration"])
            select = next((r["id"] for r in run["requests"] if r["pair"] == twin), None)
            if select:
                cue["select"] = select
            story.append(cue)

    questions = []
    for question_data in QUESTIONS:
        run_id = question_data["run"]
        if run_id not in by_id or run_id == active:
            continue
        if question_data["then"]["run"] in by_id:
            questions.append(question_data)
        else:
            questions.append({k: v for k, v in question_data.items() if k != "then"})
    return dict(schema=1, slug="rate-limiter", recorded=recorded or date.today().isoformat(),
                source=source, topology=TOPOLOGY, vocab=VOCAB, metrics=METRICS,
                runs=runs, compare=[p for p in COMPARE if p["before"] in by_id and p["after"] in by_id],
                questions=questions, story=story)


def event(start, event_type, at, **fields):
    return dict(t=int((time.monotonic() - start) * 1000), type=event_type, at=at, **fields)


def trace_serials(arrivals, event_name):
    """Bound detail up front and choose the same logical requests in each twin run."""
    selected = set()
    bot_offset = Counter()
    for serial, (tick, kind, key) in enumerate(arrivals):
        if kind == "ordinary" and key == "ordinary-0" and tick in (40, 1790, 2040, 2290, 2540, 4290):
            selected.add(serial)
        elif kind == "bot":
            batch = tick if event_name in ("boundary", "batch") else 0
            offset = bot_offset[batch]
            bot_offset[batch] += 1
            # Each boundary burst traces more than one quota, even if replies reorder.
            if event_name in ("boundary", "batch") and offset < c.LIMIT + 2:
                selected.add(serial)
            elif event_name not in ("boundary", "batch") and (offset < 16 or 24 <= offset < 28 or 46 <= offset < 54):
                selected.add(serial)
    return selected


class FlowRun:
    def __init__(self, preset, settings):
        run_id = preset or "custom"
        self.run = dict(
            id=run_id, label=LABELS[run_id], role=ROLES.get(run_id, "other"), source="panel",
            config=settings | dict(limit=c.LIMIT, window_seconds=1, gateways=c.GATEWAYS,
                                   slots=c.SLOTS, queue=c.QUEUE),
            duration=1,
            trigger=dict(t=c.TRIGGER * 1000, label=self.trigger_label(settings["event"])),
            samples=[], requests=[], causes=[],
            totals=dict(limit=c.LIMIT, gateways=c.GATEWAYS, bot_admitted=0, bot_rejected=0,
                        after_boundary_admitted=0, peak_aligned=0, peak_rolling=0, peak_queue=0,
                        backend_errors=0, ordinary_errors=0),
        )
        self.sent = self.replied = self.post_trigger_rejections = 0
        self.windows = Counter()
        self.active_causes = {}
        self.cause_peaks = {}
        self.start = None

    @staticmethod
    def trigger_label(event_name):
        return {
            "boundary": ["Fixed-window boundary", "Граница фиксированного окна"],
            "batch": ["Batch arrives", "Приходит серия запросов"],
            "slow": ["Counter store slows down", "Хранилище квот замедляется"],
            "down": ["Counter store goes down", "Хранилище квот отключается"],
        }.get(event_name, ["Bot traffic starts", "Бот начинает отправлять запросы"])

    def reply(self, serial, arrival, kind, gateway, reply, send):
        self.replied += 1
        status = reply["status"]
        totals = self.run["totals"]
        if kind == "bot":
            if status == 429:
                totals["bot_rejected"] += 1
                if arrival >= c.TRIGGER:
                    self.post_trigger_rejections += 1
            else:
                totals["bot_admitted"] += 1
                window = int(arrival)
                self.windows[window] += 1
                totals["peak_aligned"] = max(totals["peak_aligned"], self.windows[window])
                if self.run["config"]["event"] == "boundary" and arrival >= c.TRIGGER:
                    totals["after_boundary_admitted"] += 1
        if status == 503:
            totals["backend_errors"] += 1
            if kind == "ordinary":
                totals["ordinary_errors"] += 1
        if send is None:
            return

        if kind == "ordinary":
            label = ["Ordinary request", "Запрос обычного клиента"]
        elif self.run["config"]["event"] == "boundary":
            label = (["Bot after the boundary", "Запрос бота после границы"] if arrival >= c.TRIGGER
                     else ["Bot before the boundary", "Запрос бота до границы"])
        else:
            label = ["Bot request", "Запрос бота"]

        end_type, outcome, summary = {
            200: ("ok", "ok", ["Served by the backend", "Бэкенд обработал запрос"]),
            429: ("limited", "dropped", ["Refused by the limiter", "Лимитер отклонил запрос"]),
            503: ("overloaded", "error", ["Refused by the backend", "Бэкенд отклонил запрос"]),
        }[status]
        end = event(self.start, end_type, GATEWAY, to="clients", via=f"gateway-{gateway + 1}",
                    data={"status": status}, end=True)
        rank = 3
        if kind == "ordinary" and status == 200:
            rank = 2
        elif status != 200:
            rank = 1
        elif kind == "bot" and arrival >= c.TRIGGER:
            rank = 0
        self.run["requests"].append(dict(
            id=str(serial), pair=f"{self.run['config']['event']}-{serial}", label=label,
            rank=rank, outcome=outcome, summary=summary, events=[send, *reply["trace"], end],
        ))
        self.run["duration"] = max(self.run["duration"], end["t"])

    def sample(self, elapsed, backend, store, gateways):
        t = int(elapsed * 1000)
        queue, busy, rolling = backend["queue"], backend["active"], backend["bot_rolling"]
        totals = self.run["totals"]
        totals["peak_rolling"] = max(totals["peak_rolling"], rolling)
        totals["peak_queue"] = max(totals["peak_queue"], queue)
        backend_state = "bad" if queue == c.QUEUE else "warn" if queue else "ok" if busy else "idle"
        gateway_state = "bad" if self.run["id"] == "local" and rolling > c.LIMIT else "ok"
        store_state = "bad" if self.run["id"] == "fixed" and rolling > c.LIMIT else "ok" if store["ops"] else "idle"
        sample = dict(t=t,
                      nodes={"clients": {"state": "ok" if self.sent else "idle"},
                             GATEWAY: {"state": gateway_state, "local_counters": sum(g["state"] for g in gateways)},
                             "store": {"state": store_state, "store_entries": store["state"]},
                             "backend": {"state": backend_state, "busy": busy, "queue": queue}},
                      edges={"ingress": {"out": self.sent, "back": self.replied},
                             "quota": {"out": store["received"], "back": store["replied"]},
                             "upstream": {"out": backend["received"], "back": backend["replied"], "state": backend_state}},
                      series={"bot_rolling": rolling, "backend_queue": queue})
        self.run["samples"].append(sample)
        self.run["duration"] = max(self.run["duration"], t)
        self.detect_causes(t, rolling, busy, queue)

    def detect_causes(self, t, rolling, busy, queue):
        run_id = self.run["id"]
        if run_id == "fixed":
            self.cause("window-reset", rolling > c.LIMIT, t, "store", "bad",
                       ["Both fixed quotas spent", "Потрачены обе квоты"],
                       ["The reset lets {bot_rolling} bot requests through in one sliding second.",
                        "Сброс поднимает число допусков бота за скользящую секунду до {bot_rolling}."],
                       "bot_rolling")
        elif run_id == "sliding":
            self.cause("recent-admissions", rolling == c.LIMIT and self.post_trigger_rejections > 0,
                       t, "store", "good",
                       ["Earlier requests still count", "Ранние запросы ещё учитываются"],
                       ["The sliding log still counts {bot_rolling} bot admissions when the next burst arrives.",
                        "К началу следующего всплеска в журнале ещё {bot_rolling} допущенных запросов бота."],
                       "bot_rolling")
        elif run_id == "local":
            self.cause("replica-quotas", rolling > c.LIMIT, t, GATEWAY, "bad",
                       ["Separate quotas add up", "Локальные квоты складываются"],
                       ["The key spends separate quotas and passes {bot_rolling} requests in a sliding second.",
                        "С отдельными квотами число допусков бота за скользящую секунду доходит до {bot_rolling}."],
                       "bot_rolling")
        elif run_id == "protected":
            self.cause("shared-limit", rolling >= c.LIMIT and self.post_trigger_rejections > 0 and
                       self.run["totals"]["peak_aligned"] == c.LIMIT, t, "store", "good",
                       ["One shared quota", "Одна общая квота"],
                       ["One atomic counter caps the busiest fixed window at {peak_aligned} bot requests.",
                        "Общий атомарный счётчик ограничивает число допусков бота за окно до {peak_aligned}."],
                       "bot_rolling")
        self.cause("backend-queue", busy == c.SLOTS and queue >= 2 * c.SLOTS, t, "backend", "warn",
                   ["Backend work piles up", "Запросы копятся в очереди"],
                   ["All slots are busy and {backend_queue} requests are waiting.",
                    "Все слоты заняты, в очереди ждут {backend_queue} запросов."],
                   "backend_queue", strongest=True)

    def cause(self, cause_id, condition, t, node_id, tone, title, message, evidence, *, strongest=False):
        # Keep the first measured span for quota behavior and the largest queue for congestion.
        value = self.run["samples"][-1]["series"][evidence]
        span = self.active_causes.get(cause_id)
        if span is None:
            if condition and (strongest or cause_id not in self.cause_peaks):
                self.active_causes[cause_id] = (t, t, value)
            return
        start, evidence_at, best = span
        if t <= start:
            return
        if condition and value > best:
            evidence_at, best = t, value
            self.active_causes[cause_id] = (start, evidence_at, best)
        peak, peak_start = self.cause_peaks.get(cause_id, (-1, -1))
        if best > peak or start == peak_start:
            marker = {"id": cause_id, "from": start, "to": t, "node": node_id,
                      "tone": tone, "title": title, "text": message,
                      "evidence": {"series": evidence, "at": evidence_at}}
            self.run["causes"] = [c for c in self.run["causes"] if c["id"] != cause_id] + [marker]
            self.cause_peaks[cause_id] = (best, start)
        if not condition:
            del self.active_causes[cause_id]
