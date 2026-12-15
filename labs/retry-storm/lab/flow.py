"""Measurements and shared flow document for the recorder and the panel."""

from bisect import bisect_left
from collections import deque
from datetime import date
import json
from pathlib import Path
import time

from lab import config
from lab.policy import Budget

RECORDING = Path(__file__).resolve().parents[1] / "flow" / "flow.json"
SLUG = "retry-storm"
PRESETS = {
    "e1": ("before", ["Naive retries", "Наивные повторы"]),
    "e2": ("other", ["Exponential backoff", "Экспоненциальная задержка"]),
    "e3": ("other", ["Backoff with jitter", "Задержка со случайным разбросом"]),
    "e4": ("after", ["Retry budget at one layer", "Бюджет повторов на одном уровне"]),
    "e5": ("other", ["Circuit breaker", "Предохранитель"]),
    "e6": ("other", ["Deadlines and load shedding", "Дедлайны и сброс нагрузки"]),
    "e7": ("other", ["All safeguards", "Все меры защиты"]),
    "e8": ("other", ["Immediate failure", "Быстрый отказ"]),
    "manual": ("other", ["Manual run", "Ручной прогон"]),
}
EDGES = [
    {"id": "client-front", "from": "client", "to": "frontend", "label": ["Client attempts", "Попытки клиента"]},
    {"id": "front-back", "from": "frontend", "to": "backend", "label": ["Backend attempts", "Попытки вызова бэкенда"]},
]
AMPLIFICATION = ["Backend attempts per request", "Попыток вызова бэкенда на запрос"]
BUSY = ["Busy workers", "Занятые обработчики"]
QUEUE = ["Waiting attempts", "Попытки в очереди"]
WINDOW_MS = 5000
RECOVERED_RPS = 10
QUEUE_WARNING = config.QUEUE_LIMIT
MAX_SAMPLES = 400

# (at, destination, English, Russian, optional tone)
EVENTS = {
    "request": ("client", None, "A user starts a request.", "Пользователь отправляет запрос."),
    "client_send": ("client", "frontend", "The client calls the frontend.", "Клиент обращается к фронтенду."),
    "client_retry": ("client", "frontend", "The client sends attempt {attempt}.", "Клиент отправляет попытку {attempt}.", "warn"),
    "client_wait_timeout": ("client", None, "The client stops waiting for this attempt.", "Клиент перестаёт ждать ответа на эту попытку.", "warn"),
    "client_unreachable": ("client", None, "The client could not reach the frontend.", "Клиент не смог связаться с фронтендом.", "bad"),
    "front_answer_error": ("frontend", "client", "The frontend returns status {status}.", "Фронтенд возвращает код {status}.", "bad"),
    "client_budget": ("client", None, "The client has no retry tokens left.", "Бюджет повторов клиента исчерпан.", "warn"),
    "front_send": ("frontend", "backend", "The frontend calls the backend.", "Фронтенд обращается к бэкенду."),
    "front_retry": ("frontend", "backend", "The frontend sends backend attempt {attempt}.", "Фронтенд отправляет попытку {attempt} вызова бэкенда.", "warn"),
    "front_timeout": ("frontend", None, "The frontend stops waiting while backend work can continue.", "Фронтенд перестаёт ждать, пока бэкенд ещё может работать.", "warn"),
    "front_unreachable": ("frontend", None, "The frontend could not reach the backend.", "Фронтенд не смог связаться с бэкендом.", "bad"),
    "front_budget": ("frontend", None, "The frontend has no retry tokens left.", "Бюджет повторов фронтенда исчерпан.", "warn"),
    "front_deadline": ("frontend", None, "The frontend stops because the deadline passed.", "Фронтенд прекращает попытки по истечении дедлайна.", "warn"),
    "front_breaker": ("frontend", None, "The circuit breaker blocks the call.", "Предохранитель блокирует вызов.", "warn"),
    "back_queue": ("backend", None, "The attempt joins a queue of {queue}.", "Попытка встаёт в очередь. В ней {queue} {queue|попытка|попытки|попыток}.", "warn"),
    "back_start": ("backend", None, "The attempt takes a backend worker.", "Попытка занимает обработчик бэкенда."),
    "back_late": ("backend", None, "The backend finishes after the caller's deadline.", "Бэкенд заканчивает работу после дедлайна вызывающей стороны.", "warn"),
    "back_down": ("backend", None, "The backend refuses the call immediately.", "Бэкенд сразу отклоняет вызов.", "bad"),
    "back_shed": ("backend", None, "The backend sheds the extra attempt.", "Бэкенд сбрасывает лишнюю попытку.", "bad"),
    "back_overflow": ("backend", None, "The backend rejects the attempt because its queue is full.", "Бэкенд отклоняет попытку, потому что очередь полна.", "bad"),
    "back_expired": ("backend", None, "The backend skips work past its deadline.", "Бэкенд пропускает работу с истёкшим дедлайном.", "warn"),
    "back_answer": ("backend", "frontend", "The frontend receives a successful backend reply.", "Фронтенд получает успешный ответ бэкенда.", "good"),
    "back_error": ("backend", "frontend", "The backend returns status {status}.", "Бэкенд возвращает код {status}.", "bad"),
    "user_ok": ("frontend", "client", "The client receives a successful reply.", "Клиент получает успешный ответ.", "good"),
    "user_error": ("client", None, "The request ends in an error.", "Запрос завершается ошибкой.", "bad"),
    "user_timeout": ("client", None, "The request ends in a timeout.", "Запрос завершается по тайм-ауту.", "bad"),
    "settled_error": ("client", None, "This work belonged to a request that already failed.", "Эта работа относилась к запросу, который уже завершился ошибкой.", "bad"),
    "settled_timeout": ("client", None, "This work belonged to a request that already timed out.", "Эта работа относилась к запросу, который уже завершился по тайм-ауту.", "bad"),
    "settled_ok": ("client", None, "This work belonged to a request that already succeeded.", "Эта работа относилась к запросу, который уже завершился успешно."),
}
OUTCOMES = {"user_ok": "ok", "user_error": "error", "user_timeout": "timeout"}

METRICS = [
    {"key": "ratio", "label": AMPLIFICATION, "better": "lower", "chart": True},
    {"key": "busy", "label": BUSY, "better": "none", "chart": True, "max": config.WORKERS},
    {"key": "queue", "label": QUEUE, "better": "lower", "chart": True, "max": config.QUEUE_CAP},
    {"key": "ok_rps", "label": ["Successful replies per second", "Успешные ответы в секунду"], "better": "higher", "chart": True},
    {"key": "blocked", "label": ["Retries blocked by the budget", "Повторы, остановленные бюджетом"], "better": "none"},
    {"key": "users", "label": ["User requests", "Запросы пользователей"], "better": "none"},
    {"key": "attempts", "label": ["Backend attempts", "Попытки вызова бэкенда"], "better": "lower"},
    {"key": "ok", "label": ["Successful replies", "Успешные ответы"], "better": "higher"},
    {"key": "release_queue", "label": ["Queue when the stall ended", "Очередь в конце замедления"], "better": "lower"},
]

CAUSES = {
    "amplified": ("edge", "front-back", "bad",
                  ["Retries add load", "Повторы добавляют нагрузку"],
                  ["When retries surged, the backend saw {ratio} attempts per user request.", "При всплеске повторов бэкенд получил {ratio} вызова на запрос."]),
    "queueing": ("node", "backend", "bad",
                 ["The queue grows", "Очередь растёт"],
                 ["As the queue began to grow, {backend.busy} workers were busy and {backend.queue} attempts were waiting.",
                  "Когда очередь начала расти, было занято {backend.busy} {backend.busy|место|места|мест}. В очереди было {backend.queue} {backend.queue|попытка|попытки|попыток}."]),
    "released": ("node", "backend", "warn",
                  ["The stall ends", "Бэкенд больше не зависает"],
                  ["The backend can work again with {backend.queue} attempts still waiting.",
                   "Бэкенд снова может работать, в очереди ещё {backend.queue} {backend.queue|попытка|попытки|попыток}."]),
    "draining": ("node", "backend", "warn",
                 ["Old attempts are draining", "Старые попытки уходят из очереди"],
                 ["As the backlog started draining, the queue fell to {backend.queue} attempts.",
                  "Когда очередь начала рассасываться, в ней осталось {backend.queue} {backend.queue|попытка|попытки|попыток}."]),
    "stuck": ("node", "backend", "bad",
              ["Retries keep the service down", "Повторы мешают восстановлению"],
              ["After the stall, the queue still held {backend.queue} attempts and the service returned {ok_rps} successful replies per second.",
               "После остановки в очереди осталось {backend.queue} {backend.queue|попытка|попытки|попыток}. Успешных ответов в секунду: {ok_rps}."]),
    "limited": ("node", "frontend", "good",
                ["The retry budget limits extra work", "Бюджет ограничивает повторы"],
                ["When the budget began to limit retries, it had already blocked {blocked}.", "Бюджет начал сдерживать повторы. К этому моменту он остановил {blocked} {blocked|повтор|повтора|повторов}."]),
    "recovered": ("node", "backend", "good",
                  ["The service recovers", "Сервис восстанавливается"],
                  ["The service is back to {ok_rps} successful replies per second.", "Частота успешных ответов восстановилась до {ok_rps} в секунду."]),
}


def gauge(key, label, style, maximum=None):
    result = {"key": key, "label": label, "style": style}
    if maximum is not None:
        result["max"] = maximum
    return result


def document(runs, source):
    return {
        "schema": 1, "slug": SLUG, "recorded": date.today().isoformat(), "source": source,
        "topology": {
            "nodes": [
                {"id": "client", "kind": "clients", "label": ["Clients", "Клиенты"], "col": 0, "row": 0,
                 "gauges": [gauge("ok_rps", METRICS[3]["label"], "number")]},
                {"id": "frontend", "kind": "service", "label": ["Frontend", "Фронтенд"], "col": 1, "row": 0,
                 "gauges": [gauge("ratio", AMPLIFICATION, "number")]},
                {"id": "backend", "kind": "service", "label": ["Backend", "Бэкенд"], "col": 2, "row": 0,
                 "gauges": [gauge("busy", BUSY, "slots", config.WORKERS), gauge("queue", QUEUE, "bar", config.QUEUE_CAP)]},
            ],
            "edges": EDGES,
        },
        "vocab": {
            key: {"text": [en, ru], **({"tone": tone[0]} if tone else {})}
            for key, (_, _, en, ru, *tone) in EVENTS.items()
        },
        "metrics": METRICS,
        "runs": runs,
    }


def panel_document(runs, run_id=None):
    try:
        recorded = json.loads(RECORDING.read_text(encoding="utf-8"))
    except FileNotFoundError:
        recorded = document([], "panel")
    merged = {run["id"]: {**run, "source": "recording"} for run in recorded["runs"]}
    merged.update(runs)
    recorded.update(teaching(list(merged.values())))
    recorded.update(source="panel", runs=[run for key, run in merged.items() if run_id is None or key == run_id])
    return recorded


def ratio(attempts, users):
    return round(attempts / users, 2) if users else 0


def deltas(counts, baseline):
    return {key: int(value - baseline.get(key, 0)) for key, value in counts.items()}


class FlowRun:
    def __init__(self, serial, preset, settings, local, front, back):
        self.serial = str(serial)
        self.preset = preset
        self.settings = {key: val for key, val in settings.items() if key not in
                         ("reset_at", "traffic_on", "backend_stall", "backend_down")}
        self.settings.update(workers=config.WORKERS, queue_cap=config.QUEUE_CAP,
                             queue_warning=QUEUE_WARNING, retry_budget_percent=int(Budget.RATIO * 100),
                             recovery_window_ms=WINDOW_MS, recovered_rps=RECOVERED_RPS)
        self.started = time.monotonic()
        self.cursors = {name: view["cursor"] for name, view in (("front", front), ("back", back))}
        self.baseline = dict(client=dict(local), front=front["counts"], back=back["counts"])
        self.requests = {}
        self.user_number = 0
        self.samples = []
        self.window = deque()
        self.markers = {}
        self.trigger = None
        self.released = None
        self.release_queue = 0
        self.queue_peak = 0
        self.busy_peak = 0
        self.observe(local, front, back)

    def enroll(self):
        self.user_number += 1
        n = self.user_number
        # Ordinals line up across recordings of the same arrival sequence.
        if n <= 4 or 72 <= n <= 192 and n % 6 == 0 or 216 <= n <= 888 and (n - 216) % 48 == 0:
            trace = f"{self.serial}:{n}"
            self.requests[trace] = []
            self.event(trace, "request")
            return trace
        return None

    def event(self, trace, kind, **data):
        if trace in self.requests:
            self.requests[trace].append((time.monotonic(), kind, data))

    def observe(self, local, front, back):
        t = round(1000 * (time.monotonic() - self.started))
        for name, view in (("front", front), ("back", back)):
            self.cursors[name] = view["cursor"]
            for trace, stamp, kind, data in view["events"]:
                if trace in self.requests:
                    self.requests[trace].append((stamp, kind, data))
        cc, fc, bc = (deltas(counts, self.baseline[key])
                      for key, counts in (("client", local), ("front", front["counts"]), ("back", back["counts"])))
        users, ok = cc.get("users", 0), cc.get("user_ok", 0)
        attempts = fc.get("attempts", 0)
        queue, busy = back["queue"], back["busy"]
        self.queue_peak, self.busy_peak = max(self.queue_peak, queue), max(self.busy_peak, busy)
        blocked = cc.get("budget_spent", 0) + fc.get("budget_spent", 0)

        self.window.append((t, users, attempts, ok))
        while len(self.window) > 2 and self.window[1][0] <= t - WINDOW_MS:
            self.window.popleft()
        past, prev_users, prev_attempts, prev_ok = self.window[0]
        rate = round((ok - prev_ok) * 1000 / (t - past), 2) if t > past else 0
        amp = ratio(attempts - prev_attempts, users - prev_users)

        fault = "stall" if back["stall"] else "down" if back["down"] else None
        if fault and self.trigger is None:
            label = ["The backend stalls", "Бэкенд замирает"] if fault == "stall" else [
                "The backend starts refusing requests", "Бэкенд начинает отклонять запросы"]
            self.trigger = {"t": t, "label": label}
        if not fault and self.trigger and self.released is None:
            self.released = t
            if self.preset != "e8":
                self.markers["released"] = t
            self.release_queue = queue

        if self.trigger:
            if amp >= 2:
                self.markers.setdefault("amplified", t)
            if busy == config.WORKERS and queue >= QUEUE_WARNING:
                self.markers.setdefault("queueing", t)
            if blocked:
                self.markers.setdefault("limited", t)
        if self.released is not None and past >= self.released:
            if rate < 2 and queue >= QUEUE_WARNING and amp >= 2:
                self.markers.setdefault("stuck", t)
            if rate < RECOVERED_RPS and QUEUE_WARNING <= queue <= 0.8 * self.release_queue:
                self.markers.setdefault("draining", t)
            if rate >= RECOVERED_RPS and queue < QUEUE_WARNING:
                self.markers.setdefault("recovered", t)

        load_state = "bad" if queue >= QUEUE_WARNING else "warn" if fault or queue else "ok"
        retry_state = "bad" if amp >= 2 else "warn" if blocked and fault else "ok"
        self.samples.append({
            "t": t,
            "nodes": {
                "client": {"ok_rps": rate, "state": "bad" if "stuck" in self.markers and rate < 2 else "ok"},
                "frontend": {"ratio": amp, "state": retry_state},
                "backend": {"queue": queue, "busy": busy, "state": load_state},
            },
            "edges": {
                "client-front": {"out": cc.get("client_attempts", 0), "back": cc.get("client_replies", 0),
                                 "state": retry_state},
                "front-back": {"out": attempts, "back": fc.get("backend_replies", 0), "state": load_state},
            },
            "series": {"ratio": amp, "queue": queue, "busy": busy, "ok_rps": rate, "blocked": blocked},
        })
        self.totals = {"ratio": ratio(attempts, users), "busy": self.busy_peak, "queue": self.queue_peak,
                       "ok_rps": rate, "blocked": blocked, "users": users, "attempts": attempts,
                       "ok": ok, "release_queue": self.release_queue}
        if len(self.samples) > 2 * MAX_SAMPLES:
            self.samples = self.visible_samples()

    def visible_samples(self, request_times=()):
        if len(self.samples) <= MAX_SAMPLES:
            return self.samples.copy()
        times = [sample["t"] for sample in self.samples]
        anchors = set(self.markers.values())
        if self.trigger:
            anchors.add(self.trigger["t"])
        important = {0, len(times) - 1, *(bisect_left(times, t) for t in anchors)}
        detail = set(important)
        for t in anchors:
            detail.update(range(bisect_left(times, t - 800), bisect_left(times, t + 1700)))
        for t in request_times:
            i = bisect_left(times, t)
            if i < len(times):
                detail.add(i)
        for spacing in (350, 500, 1000, 2000):
            selected = detail.copy()
            last = -spacing
            for i, t in enumerate(times):
                if i in selected or t - last >= spacing:
                    selected.add(i)
                    last = t
            if len(selected) <= MAX_SAMPLES:
                return [self.samples[i] for i in sorted(selected)]
        pause_points = sorted(detail - important)
        available = MAX_SAMPLES - len(important)
        return [self.samples[i] for i in sorted(important.union(
            pause_points[i * len(pause_points) // available] for i in range(min(available, len(pause_points)))
        ))]

    def paths(self, now):
        requests = []
        for trace, log in self.requests.items():
            events = []
            outcome = None
            for stamp, kind, data in sorted(log, key=lambda event: event[0]):
                t = max(0, round(1000 * (stamp - self.started)))
                if t > now:
                    continue
                at, to, *_ = EVENTS[kind]
                event = {"t": t, "type": kind, "at": at}
                if to:
                    event["to"] = to
                if data:
                    event["data"] = data
                events.append(event)
                if kind in OUTCOMES:
                    outcome = OUTCOMES[kind]
            if outcome is None:
                continue
            if events[-1]["type"] not in OUTCOMES:
                kind = "settled_" + outcome
                events.append({"t": events[-1]["t"], "type": kind, "at": "client"})
            events[-1]["end"] = True
            attempts = sum(e["type"] in ("front_send", "front_retry") for e in events)
            name = "request-" + trace.split(":")[1]
            label = ["User request", "Запрос пользователя"]
            # Request summaries fall back to run totals; use stable outcome text here.
            summary = {
                "ok": ["The client got a reply.", "Клиент получил ответ."],
                "error": ["The client ran out of attempts.", "Клиент исчерпал попытки."],
                "timeout": ["The client timed out.", "Истёк тайм-аут клиента."],
            }[outcome]
            requests.append({"id": name, "pair": name, "label": label, "outcome": outcome,
                             "summary": summary, "rank": -attempts, "events": events})
        requests.sort(key=lambda request: request["rank"])
        for rank, request in enumerate(requests):
            request["rank"] = rank
        return requests

    def view(self, live=False):
        now = self.samples[-1]["t"]
        role, label = PRESETS[self.preset]
        paths = self.paths(now)
        # Keep exact evidence plus denser samples near the most instructive paths.
        samples = self.visible_samples(e["t"] for path in paths[:6] for e in path["events"])
        causes = []
        for key, start in self.markers.items():
            anchor, location, tone, title, text = CAUSES[key]
            period = {"released": 3000, "limited": 4000, "recovered": 5500}.get(key, 3500)
            end = min(now, start + period)
            if end > start:
                evidence_key = {"amplified": "ratio", "queueing": "queue", "released": "queue",
                                "stuck": "ok_rps", "draining": "queue", "limited": "blocked", "recovered": "ok_rps"}[key]
                causes.append({"id": key, "from": start, "to": end, anchor: location,
                               "tone": tone, "title": title, "text": text,
                               "evidence": {"at": start, "series": evidence_key}})
        run = {"id": self.preset, "label": label, "role": role, "source": "panel",
               "config": self.settings, "duration": max(1, now), "samples": samples,
               "requests": paths, "causes": causes, "totals": self.totals}
        if self.trigger:
            run["trigger"] = self.trigger
        if live:
            run.update(live=True, now=now)
        return run


def teaching(runs):
    """Use the current run's own evidence when a panel run replaces a recording."""
    story, questions = [], []
    by_id = {run["id"]: run for run in runs}
    for step, preset, result in (("storm", "e1", "stuck"), ("budget", "e4", "recovered")):
        run = by_id.get(preset)
        if run is None:
            continue
        t = run.get("trigger", {}).get("t", 0)
        end = next((cause["to"] for cause in run["causes"] if cause["id"] == result), run["duration"])
        cue = {"step": step, "run": preset, "t": t, "until": end}
        requests = run["requests"]
        selected = next((path for path in requests if path.get("rank") == 0), None)
        if selected:
            cue["select"] = selected["id"]
        story.append(cue)

    def marker_time(run, marker):
        if marker == "trigger":
            return run.get("trigger", {}).get("t")
        return next((cause["from"] for cause in run["causes"] if cause["id"] == marker), None)

    def add(id, run_id, marker, metric, op, value, prompt, yes, no, explain):
        run = by_id.get(run_id)
        if run is None or run.get("live"):
            return
        result = run["totals"][metric]
        if not (result >= value if op == ">=" else result <= value):
            return
        t = marker_time(run, marker)
        if t is None:
            return
        question = {"id": id, "run": run_id, "t": t, "prompt": prompt,
                    "choices": [{"id": "yes", "label": yes}, {"id": "no", "label": no}], "answer": "yes",
                    "check": {"run": run_id, "metric": metric, "op": op, "value": value}, "explain": explain}
        other_id = "e4" if run_id == "e1" else "e1"
        if other_id in by_id:
            other_t = marker_time(by_id[other_id], marker)
            if other_t is not None:
                question["then"] = {"run": other_id, "t": other_t}
        questions.append(question)

    add("amplification", "e1", "trigger", "ratio", ">=", 2,
        ["Will the slowdown make the backend handle many more attempts than user requests?",
         "Станет ли у бэкенда заметно больше попыток, чем запросов пользователей?"],
        ["Yes, retries will multiply the attempts", "Да, повторы умножат попытки"],
        ["No, most requests will make one attempt", "Нет, у большинства будет по одной попытке"],
        ["Across the run the frontend made {ratio} backend attempts per user request.",
         "Среднее число вызовов бэкенда на запрос выросло до {ratio}."])
    add("queue-after-stall", "e1", "released", "release_queue", ">=", QUEUE_WARNING,
        ["Will lifting the stall leave a backlog?",
         "Останется ли очередь после того, как бэкенд снова заработает?"],
        ["Yes, old attempts will still be waiting", "Да, старые попытки ещё будут ждать"],
        ["No, the queue will already be clear", "Нет, очередь уже опустеет"],
        ["When the stall ended, {release_queue} attempts were still queued.",
         "Когда бэкенд снова заработал, длина очереди была {release_queue}."])
    add("bounded-attempts", "e4", "trigger", "ratio", "<=", 1.2,
        ["Will the budget keep backend traffic close to the original request rate?",
         "Удержит ли бюджет поток вызовов бэкенда близко к исходному потоку запросов?"],
        ["Yes, the budget keeps extra attempts low", "Да, бюджет ограничит число попыток"],
        ["No, retries will still multiply the load", "Нет, повторы всё равно умножат нагрузку"],
        ["The frontend made {ratio} backend attempts per user request and skipped {blocked} retries.",
         "При {ratio} вызова на запрос бюджет остановил {blocked} {blocked|повтор|повтора|повторов}."])
    add("recovery", "e4", "released", "ok_rps", ">=", RECOVERED_RPS,
        ["Will the service recover after the stall?",
         "Восстановится ли сервис после замедления?"],
        ["Yes, it will serve new requests again", "Да, новые запросы снова будут проходить"],
        ["No, the queue will keep it overloaded", "Нет, очередь продолжит перегружать сервис"],
        ["The final window reached {ok_rps} successful replies per second.",
         "В конце прогона частота успешных ответов достигла {ok_rps} в секунду."])
    return {"story": story, "questions": questions,
            "compare": [{"before": "e1", "after": "e4", "metrics": ["ratio", "queue", "release_queue", "ok_rps"]}]
            if {"e1", "e4"} <= by_id.keys() else []}
