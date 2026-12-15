"""Collect the finite charge burst and turn its events into player samples."""
from contextlib import contextmanager
from datetime import date
import json
from pathlib import Path
from threading import Lock
import time
from uuid import uuid4

from lab import charge_trace

ATOMIC = "wallet"  # Existing walkthrough preset ID.
RACE = "race"
UNAVAILABLE = "billing-unavailable"
RESTORED = "billing-restored"
MANUAL = "manual"
RUN_IDS = (RACE, ATOMIC, UNAVAILABLE, RESTORED, MANUAL)
RECORDING = Path(__file__).resolve().parents[1] / "flow" / "flow.json"
OPENING_BALANCE = 1000
CHARGE_AMOUNT = 700
COUNT = 8
SAMPLE_MS = 50

# event: (origin, destination, caption, optional tone)
EVENTS = {
    "charge-send": ("charges", "charge-ingress", ("A charge enters the router.", "Запрос на списание поступает в маршрутизатор.")),
    "charge-direct": ("charges", "billing", ("A charge enters billing.", "Запрос на списание поступает в биллинг.")),
    "billing-call": ("charge-ingress", "billing", ("The router forwards the charge.", "Маршрутизатор передаёт запрос в биллинг.")),
    "ledger-call": ("billing", "account-ledger", ("Billing asks the ledger to check the balance.", "Биллинг запрашивает проверку остатка.")),
    "ledger-atomic": ("billing", "account-ledger", ("The ledger checks and deducts {charge_amount} cents in one update.", "Журнал проверяет остаток и списывает {charge_amount} центов одной операцией.")),
    "balance-read": ("account-ledger", None, ("The check reads a balance of {read_balance} cents before deducting.", "Проверка читает остаток в {read_balance} центов до списания.")),
    "ledger-booked": ("account-ledger", "billing", ("The ledger books the charge.", "В журнале отражено списание.")),
    "ledger-refused": ("account-ledger", "billing", ("The balance is too low for this charge.", "На счёте недостаточно денег для списания."), "warn"),
    "ledger-reused": ("account-ledger", "billing", ("The ledger returns the saved result.", "Журнал возвращает сохранённый результат.")),
    "billing-reply": ("billing", "charge-ingress", ("Billing returns the charge result.", "Биллинг возвращает результат списания.")),
    "billing-unavailable": ("billing", "charge-ingress", ("Billing is unavailable.", "Биллинг недоступен."), "bad"),
    "ingress-timeout": ("charge-ingress", None, ("The router stops waiting for billing.", "Маршрутизатор прекращает ждать ответ биллинга."), "bad"),
    "ingress-error": ("charge-ingress", None, ("The router could not reach billing.", "Маршрутизатор не смог связаться с биллингом."), "bad"),
}
OUTCOMES = {
    "accepted": (("Charge accepted.", "Списание прошло."), "ok", None),
    "refused": (("Charge refused: insufficient balance.", "Списание отклонено из-за недостатка денег."), "error", "warn"),
    "failed": (("The charge could not complete.", "Списание не удалось выполнить."), "error", "bad"),
}
for status, (caption, _, tone) in OUTCOMES.items():
    definition = (caption, tone) if tone else (caption,)
    EVENTS[f"charge-{status}"] = ("charge-ingress", "charges", *definition)
    EVENTS[f"charge-direct-{status}"] = ("billing", "charges", *definition)

RUN_LABELS = {
    RACE: ("Separate balance check and charge", "Проверка остатка отдельно от списания"),
    ATOMIC: ("Atomic balance check and charge", "Атомарная проверка остатка и списание"),
    UNAVAILABLE: ("Billing service unavailable", "Сервис биллинга недоступен"),
    RESTORED: ("Billing service restored", "Сервис биллинга снова доступен"),
}
EDGES = {
    "charge-entry": ("charges", "charge-ingress", ("Charge requests", "Запросы на списание")),
    "charge-direct-entry": ("charges", "billing", ("Direct charge requests", "Прямые запросы на списание")),
    "billing-route": ("charge-ingress", "billing", ("Billing calls", "Обращения к биллингу")),
    "billing-ledger": ("billing", "account-ledger", ("Balance checks and charges", "Проверки остатка и списания")),
}
EDGE_BY_NODES = {(origin, dest): identifier for identifier, (origin, dest, _) in EDGES.items()}

TOPOLOGY = {
    "nodes": [
        {"id": "charges", "kind": "clients", "label": ["Charge requests", "Запросы на списание"], "col": 0, "row": 0,
         "gauges": [{"key": "in_flight", "label": ["Waiting for a result", "Ждут результата"], "style": "number"}]},
        {"id": "charge-ingress", "kind": "gateway", "label": ["Charge router", "Маршрутизатор списаний"], "col": 1, "row": 0,
         "gauges": [{"key": "in_flight", "label": ["Waiting for billing", "Ждут биллинг"], "style": "number"}]},
        {"id": "billing", "kind": "service", "label": ["Billing", "Биллинг"], "col": 2, "row": 0,
         "gauges": [{"key": "accepted", "label": ["Accepted", "Принято"], "style": "number"},
                    {"key": "refused", "label": ["Refused", "Отклонено"], "style": "number"}]},
        {"id": "account-ledger", "kind": "ledger", "label": ["Account ledger", "Журнал счёта"], "col": 3, "row": 0,
         "gauges": [{"key": "balance", "label": ["Balance (cents)", "Остаток (центы)"], "style": "number"},
                    {"key": "pending_reads", "label": ["Waiting to deduct", "Ждут списания"], "style": "number"}]},
    ],
    "edges": [{"id": edge, "from": origin, "to": dest, "label": label}
              for edge, (origin, dest, label) in EDGES.items()],
}
METRICS = [
    {"key": "accepted", "label": ["Charges accepted", "Принятые списания"], "better": "none", "chart": True},
    {"key": "refused", "label": ["Charges refused", "Отклонённые списания"], "better": "none", "chart": True},
    {"key": "failed", "label": ["Charges without a result", "Списания без результата"], "better": "lower", "chart": True},
    {"key": "balance", "label": ["Closing balance (cents)", "Остаток (центы)"], "better": "none", "chart": True},
    {"key": "overspent", "label": ["Overspent (cents)", "Перерасход (центы)"], "better": "lower", "chart": True},
    {"key": "shared_reads", "label": ["Reads of the opening balance", "Чтения начального остатка"], "better": "none", "chart": True},
]


class Capture:
    def __init__(self, preset, route):
        self.preset = preset
        self.route = route
        self.token = "charge-" + uuid4().hex
        self.path = charge_trace.path(self.token)
        self.started = time.monotonic_ns()
        self.completed = False
        self.result = None

    def key(self, index):
        return f"{self.token}-{index}"

    def events(self):
        try:
            with self.path.open("rb") as stream:
                return [json.loads(line) for line in stream if line.endswith(b"\n")]
        except OSError:
            return []

    def view(self):
        with runs_lock:
            if self.result is not None:
                return self.result
            raw = self.events()
            now = (time.monotonic_ns() - self.started) // 1_000_000
        return build_run(self, raw, now)


runs = {}
runs_lock = Lock()


@contextmanager
def capture(preset, route, *, manual=False):
    key = MANUAL if manual else preset
    run = Capture(preset, route)
    try:
        run.path.touch(mode=0o600, exist_ok=False)
    except OSError:
        yield None
        return
    with runs_lock:
        runs[key] = run
    try:
        yield run
    finally:
        try:
            if not run.completed:
                with runs_lock:
                    if runs.get(key) is run:
                        del runs[key]
            else:
                result = build_run(run, run.events(), None)
                with runs_lock:
                    run.result = result
        finally:
            run.path.unlink(missing_ok=True)


class Samples:
    def __init__(self):
        self.totals = dict(accepted=0, refused=0, failed=0, balance=OPENING_BALANCE,
                           overspent=0, shared_reads=0)
        self.edges = {edge: {"out": 0, "back": 0} for edge in EDGES}
        self.pending_reads = set()
        self.booked = 0
        self.outages = 0

    def apply(self, index, event, data):
        at, to, *_ = EVENTS[event]
        if to:
            edge = EDGE_BY_NODES.get((at, to))
            if edge:
                self.edges[edge]["out"] += 1
            else:
                self.edges[EDGE_BY_NODES[to, at]]["back"] += 1
        elif event in ("ingress-timeout", "ingress-error"):
            self.edges["billing-route"]["back"] += 1
        if event == "balance-read":
            self.pending_reads.add(index)
            if not self.booked and data["read_balance"] == OPENING_BALANCE:
                self.totals["shared_reads"] += 1
        if event in ("ledger-booked", "ledger-refused", "ledger-reused"):
            self.pending_reads.discard(index)
        if event == "ledger-booked":
            self.booked += 1
            self.totals["balance"] -= CHARGE_AMOUNT
            self.totals["overspent"] = max(0, -self.totals["balance"])
        if event == "billing-unavailable":
            self.outages += 1
        status = terminal_status(event)
        if status:
            self.totals[status] += 1

    def sample(self, t):
        balance = self.totals["balance"]
        outstanding = lambda edge: self.edges[edge]["out"] - self.edges[edge]["back"]
        return {
            "t": t,
            "nodes": {
                "charges": {"in_flight": outstanding("charge-entry") + outstanding("charge-direct-entry")},
                "charge-ingress": {"in_flight": outstanding("billing-route")},
                "billing": {**{name: self.totals[name] for name in ("accepted", "refused")},
                            "outages": self.outages, "state": "bad" if self.outages else "ok"},
                "account-ledger": {"balance": balance, "pending_reads": len(self.pending_reads),
                                   "state": "bad" if balance < 0 else "warn" if len(self.pending_reads) > 1 else "ok"},
            },
            "edges": {edge: dict(counts) for edge, counts in self.edges.items()},
            "series": dict(self.totals),
        }


def terminal_status(event):
    status = event.rsplit("-", 1)[-1]
    return status if event.startswith("charge-") and status in OUTCOMES else None


def build_run(run, raw, now):
    # The active clock and every process use the same monotonic host clock.
    events = [(max(0, (stamp - run.started) // 1_000_000), index, event, data)
              for stamp, index, event, data in sorted(raw)]
    last_event = events[-1][0] if events else 0
    duration = max(1, now) if now is not None else last_event + 5 * SAMPLE_MS
    step = max(SAMPLE_MS, (duration + 397) // 398)
    state = Samples()
    samples = []
    requests = {}
    cursor = 0
    for t in [*range(0, duration, step), duration]:
        while cursor < len(events) and events[cursor][0] <= t:
            ms, index, event, data = events[cursor]
            at, to, *_ = EVENTS[event]
            request = requests.setdefault(index, {"events": []})
            entry = {"t": ms, "type": event, "at": at}
            if to:
                entry["to"] = to
            if data:
                entry["data"] = data
            status = terminal_status(event)
            if status:
                entry["end"] = True
                request["status"] = status
            state.apply(index, event, data)
            if event == "ledger-booked" and state.totals["overspent"]:
                request["overspent"] = True
            request["events"].append(entry)
            cursor += 1
        samples.append(state.sample(t))
    result = {
        "id": run.preset, "label": RUN_LABELS[run.preset], "source": "panel",
        "role": "before" if run.preset in (RACE, UNAVAILABLE) else "after",
        "config": {"opening_balance": OPENING_BALANCE, "charge_amount": CHARGE_AMOUNT,
                   "charges": COUNT, "atomic": run.preset != RACE, "route": run.route},
        "duration": duration, "samples": samples, "requests": request_views(requests),
        "totals": state.totals,
    }
    result["causes"] = causes(result)
    if now is not None:
        result.update(live=True, now=now)
    return result


def request_views(requests):
    result = []
    for index, request in sorted(requests.items()):
        status = request.get("status")
        view = {"id": f"charge-{index}", "pair": f"charge-{index}",
                "label": ["Charge", "Списание"], "rank": 2, "events": request["events"]}
        if status:
            caption, outcome, _ = OUTCOMES[status]
            view.update(summary=caption, outcome=outcome)
        else:
            view["summary"] = ["Charge in progress.", "Списание выполняется."]
        if request.get("overspent"):
            view.update(rank=0, label=["Charge that overspent", "Списание сверх остатка"],
                        summary=["This charge spent more than the account could cover.", "На это списание не хватало денег."])
        elif status == "accepted":
            view.update(rank=1, label=["Accepted charge", "Принятое списание"])
        elif status == "refused":
            view.update(rank=1, label=["Refused charge", "Отклонённое списание"])
        elif status == "failed":
            view.update(rank=0, label=["Failed charge", "Неудачное списание"])
        result.append(view)
    return result


def causes(run):
    definitions = {
        RACE: [
            ("same-balance", "account-ledger", "bad",
             ["Concurrent reads", "Одновременные чтения"],
             ["{account-ledger.pending_reads} charges read the balance before any of them deducted it.",
              "{account-ledger.pending_reads} {account-ledger.pending_reads|запрос прочитал|запроса прочитали|запросов прочитали} остаток до первого списания."],
             lambda s: s["nodes"]["account-ledger"]["pending_reads"] > 1 and s["series"]["balance"] == OPENING_BALANCE),
            ("negative-balance", "account-ledger", "bad",
             ["Balance below zero", "Отрицательный остаток"],
             ["The balance fell to {account-ledger.balance} cents after separate checks.",
              "После раздельных проверок остаток упал до {account-ledger.balance} центов."],
             lambda s: s["series"]["overspent"] > 0),
        ],
        ATOMIC: [
            ("balance-protected", "account-ledger", "good",
             ["Balance protected", "Остаток защищён"],
             ["The atomic update left {account-ledger.balance} cents after refusing {refused} {refused|charge|charges}.",
              "После атомарного обновления на счёте осталось {account-ledger.balance} центов, отклонено {refused} {refused|списание|списания|списаний}."],
             lambda s: s["series"]["accepted"] == 1 and s["series"]["refused"] > 0 and not s["series"]["overspent"]),
        ],
        UNAVAILABLE: [
            ("billing-offline", "billing", "bad",
             ["Billing unavailable", "Биллинг недоступен"],
             ["Billing returned {billing.outages} unavailable responses, including retries.",
              "Биллинг вернул {billing.outages} {billing.outages|ответ|ответа|ответов} о недоступности с учётом повторных попыток."],
             lambda s: s["nodes"]["billing"]["outages"] > 0),
        ],
        RESTORED: [
            ("billing-back", "billing", "good",
             ["Billing responding", "Биллинг отвечает"],
             ["Billing returned results for {accepted} accepted and {refused} refused charges.",
              "Биллинг принял {accepted} {accepted|списание|списания|списаний} и отклонил {refused} {refused|списание|списания|списаний}."],
             lambda s: s["series"]["accepted"] > 0 and s["series"]["refused"] > 0),
        ],
    }
    result = []
    for identifier, node, tone, title, caption, predicate in definitions[run["id"]]:
        matching = [sample for sample in run["samples"][:-1] if predicate(sample)]
        if not matching:
            continue
        first = matching[0]
        evidence = (max(matching, key=lambda s: s["nodes"][node]["pending_reads"])
                    if identifier == "same-balance" else matching[-1])
        end = next((s["t"] for s in run["samples"] if s["t"] > matching[-1]["t"]), run["duration"])
        result.append({"id": identifier, "node": node, "tone": tone, "title": title, "text": caption,
                       "from": first["t"], "to": end, "evidence": {"at": evidence["t"]}})
    return result


COMPARISONS = [
    {"before": RACE, "after": ATOMIC, "metrics": ["accepted", "refused", "balance", "overspent", "shared_reads"]},
    {"before": UNAVAILABLE, "after": RESTORED, "metrics": ["failed", "accepted", "refused", "balance"]},
]


def question(identifier, run, other, caption, correct, incorrect, explanation, metric, op, value):
    return {
        "id": identifier, "run": run, "t": 0, "prompt": caption,
        "choices": [{"id": "a", "label": correct}, {"id": "b", "label": incorrect}], "answer": "a",
        "check": {"run": run, "metric": metric, "op": op, "value": value},
        "explain": explanation, "then": {"run": other, "t": 0},
    }


QUESTIONS = [
    question("charge-approval", RACE, ATOMIC,
             ["Can a charge pass after the account no longer has enough for it?",
              "Может ли пройти списание, если денег на счёте уже не хватает?"],
             ["Yes, several can pass", "Да, могут пройти несколько"],
             ["No, the balance stops it", "Нет, остатка уже не хватит"],
             ["Billing accepted {accepted} charges after separate checks.",
              "После раздельных проверок прошло {accepted} {accepted|списание|списания|списаний}."],
             "accepted", ">", 1),
    question("charge-balance", ATOMIC, RACE,
             ["Will the atomic update leave enough balance for another charge?",
              "Хватит ли остатка на следующее списание после атомарного обновления?"],
             ["No, the remaining balance is too low", "Нет, остатка не хватит"],
             ["Yes, another charge can pass", "Да, ещё одно списание пройдёт"],
             ["The remaining balance was {balance} cents, below the charge amount.",
              "Остаток составил {balance} центов, меньше суммы списания."],
             "balance", "==", OPENING_BALANCE - CHARGE_AMOUNT),
    question("charge-refusals", ATOMIC, RACE,
             ["What happens to the other charges once the first one is booked?",
              "Что случится с остальными запросами после первого списания?"],
             ["Billing refuses them", "Биллинг их отклонит"],
             ["Billing queues them until the balance changes", "Биллинг отложит их до изменения остатка"],
             ["The balance check refused {refused} charges.",
              "Проверка остатка отклонила {refused} {refused|запрос|запроса|запросов}."],
             "refused", "==", COUNT - 1),
    question("charge-outage", UNAVAILABLE, RESTORED,
             ["Can the router complete a charge while billing is down?",
              "Может ли маршрутизатор провести списание, пока биллинг недоступен?"],
             ["No, billing must respond", "Нет, нужен ответ биллинга"],
             ["Yes, the router can debit directly", "Да, маршрутизатор может списать деньги сам"],
             ["{failed} charges failed to complete while billing was down.",
              "Пока биллинг был недоступен, {failed} {failed|списание не прошло|списания не прошли|списаний не прошли}."],
             "failed", "==", COUNT),
]


def document(available, source, selected=None, recorded=None):
    all_runs = {run["id"]: run for run in available if selected is None or run["id"] == selected}
    comparisons = [pair for pair in COMPARISONS if pair["before"] in all_runs and pair["after"] in all_runs]
    questions = []
    for q in QUESTIONS:
        run = all_runs.get(q["run"])
        if run is None or q["then"]["run"] not in all_runs or run.get("live"):
            continue
        check = q["check"]
        measured = run["totals"][check["metric"]]
        proven = measured > check["value"] if check["op"] == ">" else measured == check["value"]
        if proven:
            questions.append(q)
    story = []
    for identifier in (ATOMIC, RACE):
        run = all_runs.get(identifier)
        if run is None:
            continue
        cue = {"step": identifier, "run": identifier, "t": 0}
        eligible = [q for q in run["requests"] if q.get("outcome") == "ok"]
        if identifier == RACE:
            eligible = [q for q in eligible if any(e["type"] == "ledger-booked" for e in q["events"])]
            refused = {q["pair"] for q in all_runs.get(ATOMIC, {}).get("requests", []) if q.get("outcome") == "error"}
            eligible.sort(key=lambda q: (q["rank"], q["pair"] not in refused, -q["events"][-1]["t"]))
        if eligible:
            cue["select"] = eligible[0]["id"]
        story.append(cue)
    return {
        "schema": 1, "slug": "seam-lab", "recorded": recorded or date.today().isoformat(), "source": source,
        "topology": TOPOLOGY, "vocab": {event: {"text": props[2], **({"tone": props[3]} if len(props) > 3 else {})}
                                     for event, props in EVENTS.items()},
        "metrics": METRICS, "runs": [all_runs[identifier] for identifier in RUN_IDS
                                    if identifier in all_runs],
        "compare": comparisons, "questions": questions, "story": story,
    }


def panel_document(selected):
    try:
        recorded = json.loads(RECORDING.read_text(encoding="utf-8"))
    except FileNotFoundError:
        recorded = {}
    merged = {run["id"]: run for run in recorded.get("runs", [])}
    with runs_lock:
        active = list(runs.items())
    for key, run in active:
        view = run.view()
        if key == MANUAL:
            view = dict(view, id=MANUAL, role="other", label=["Manual run", "Ручной прогон"])
        merged[key] = view
    return document(merged.values(), "panel", selected, recorded.get("recorded"))
