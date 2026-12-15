"""Translate observations into the shared player format."""
from datetime import date
from math import ceil

from .sale import ABANDON_EVERY, APPS, BUYERS, CAPACITY, PAY_MS, RESERVE_MS, SERVICE_MS, TTL_MS, WRITE_MS

LABELS = {"read": ["Read then write", "Чтение перед записью"],
          "atomic": ["Conditional update", "Условное обновление"],
          "hold": ["Hold with TTL", "Бронь с TTL"]}


def gauge(key, en, ru, limit=None):
    return dict(key=key, label=[en, ru], **(dict(style="bar", max=limit) if limit else dict(style="number")))


NODES = [
    dict(id="buyers", kind="clients", label=["Buyers", "Покупатели"], col=0, row=0,
         gauges=[gauge("done", "Finished", "Завершено", BUYERS), gauge("refused", "Refused", "Отказы")]),
    dict(id="apps", kind="service", label=["Apps", "Приложения"], col=1, row=0,
         gauges=[gauge("waiting", "Waiting", "Ждут записи")]),
    *[dict(id=f"app-{i}", group="apps", kind="service", label=[f"App {i}", f"Прил. {i}"], col=1, row=i-1)
      for i in range(1, APPS+1)],
    dict(id="db", kind="database", label=["Concert", "Концерт"], col=2, row=0, gauges=[
        gauge("sold", "Tickets", "Билеты", CAPACITY), gauge("counter", "DB counter", "Счётчик БД"),
        gauge("holds", "Holds", "Брони", CAPACITY), gauge("stuck", "Unpaid exits", "Ушли без оплаты")]),
]
EDGES = [{"id": "burst", "from": "buyers", "to": "apps", "label": ["Buy", "Купить"]},
         {"id": "sales", "from": "apps", "to": "db", "label": ["DB calls", "Запросы к БД"]}]

WORDS = {
    "send": ["The buyer clicks Buy.", "Покупатель нажимает «Купить»."],
    "check": ["The app checks availability.", "Приложение проверяет наличие мест."],
    "read": ["The app reads sold = {value}.", "Приложение читает sold = {value}."],
    "busy": ["SQLite has another writer.", "В SQLite уже идёт запись."],
    "acquired": ["The writer waited {ms} ms.", "Ожидание записи заняло {ms} мс."],
    "sold": ["The database commits the ticket.", "База сохраняет билет."],
    "full": ["No seat is available.", "Свободных мест нет."],
    "reply": ["The buyer gets the result.", "Покупатель получает ответ."],
    "reserved": ["The database holds a seat.", "База бронирует место."],
    "left": ["The buyer leaves without paying.", "Покупатель уходит без оплаты."],
    "queued": ["All seats are taken for now. The buyer waits.", "Свободных мест пока нет. Покупатель ждёт."],
    "pay": ["Payment arrives. Check the hold again.", "Оплата пришла. Проверяем бронь повторно."],
    "retry": ["The waiting buyer tries again.", "Покупатель из очереди пробует снова."],
}
METRICS = [
    dict(key=k, label=[en, ru], better=better, chart=k in ("sold", "refused", "holds", "oversold"))
    for k, en, ru, better in [
        ("sold", "Tickets", "Билеты", "none"), ("oversold", "Excess tickets", "Лишние билеты", "lower"),
        ("refused", "Refused", "Отказы", "none"), ("holds", "Holds", "Брони", "none"),
        ("stuck", "Abandoned holds", "Брошенные брони", "lower"),
        ("released", "Expired and released", "Освободились по TTL", "none"),
        ("waits", "Lock waits", "Ожидания записи", "lower"),
        ("p99", "Purchase p99, ms", "p99 покупки, мс", "lower")]]


def sample(s):
    excess = max(0, s["sold"] - CAPACITY)
    state = "bad" if excess else "warn" if s["stuck"] or s["sold"] != s["counter"] else "ok"
    nodes = {"buyers": dict(done=s["done"], refused=s["refused"], state="ok"),
             "apps": dict(waiting=s["waiting"], state="warn" if s["waiting"] else "ok"),
             "db": dict(state=state, **{k: s[k] for k in ("sold", "counter", "holds", "stuck")})}
    for i in range(1, APPS+1):
        nodes[f"app-{i}"] = dict(state="ok" if i in s["active"] else "idle")
    return dict(t=s["t"], nodes=nodes, edges={"burst": dict(out=BUYERS, back=s["done"]),
                                              "sales": dict(out=s["outgoing"], back=s["incoming"])},
                series=dict(oversold=excess, **{k: s[k] for k in ("sold", "refused", "holds", "released", "stuck")}))


def causes(name, samples, duration, totals):
    result = []

    def add(key, tone, predicate, title, text):
        first = next((s for s in samples if predicate(s["series"])), None)
        if first and first["t"] < duration:
            if result:
                result[-1]["to"] = first["t"]
            result.append({"id": key, "from": first["t"], "to": duration, "tone": tone, "node": "db",
                           "title": title, "text": text, "evidence": {"at": first["t"], "series": "sold"}})

    if name == "read":
        if "shared" in totals:
            add("race", "bad", lambda s: s["sold"] >= totals["collisionAt"],
                ["Lost update", "Потерянное обновление"],
                ["Apps {first} and {second} both read {shared} and each issued a ticket. Both wrote {next}.",
                 "Приложения {first} и {second} прочитали {shared} и выдали по билету. Оба записали {next}."])
        add("overflow", "bad", lambda s: s["oversold"] > 0,
            ["Capacity exceeded", "Билетов больше, чем мест"],
            ["{sold} tickets for {capacity} seats. The counter still allows sales.",
             "Билетов уже {sold}, мест {capacity}. Счётчик всё ещё разрешает продажи."])
    elif name == "atomic":
        add("limit", "good", lambda s: s["refused"] > 0, ["Limit enforced", "Лимит соблюдён"],
            ["All {sold} seats are sold. The conditional update changes no rows for the next buyer.",
             "Все места проданы ({sold}). Для следующего покупателя условное обновление не меняет ни строки."])
    else:
        add("blocked", "warn", lambda s: s["holds"]+s["sold"] == CAPACITY and s["stuck"],
            ["No seats available", "Свободных мест нет"],
            ["Unpaid holds still count against capacity.", "Неоплаченные брони всё ещё занимают места."])
        add("expiry", "good", lambda s: s["released"], ["Back on sale", "Снова в продаже"],
            ["Expired holds freed {released} {released|seat|seats} for waiting buyers.",
             "Срок брони истёк. Для покупателей из очереди освободилось {released} {released|место|места|мест}."])
    return result


def build(sale, live):
    with sale.lock:
        snapshots = sale.samples.copy()
        events = {i: e.copy() for i, e in sale.events.items()}
    samples = list(map(sample, snapshots))
    last = snapshots[-1]
    name = sale.name
    duration = max(last["t"], *(e[-1]["t"] for e in events.values()), 1)
    totals = dict(samples[-1]["series"], capacity=CAPACITY, counter=last["counter"],
                  waits=sum(e["type"] == "busy" for trace in events.values() for e in trace))
    winners = sorted((trace[-1]["t"], i) for i, trace in events.items()
                     if trace[-1].get("end") and trace[-2]["type"] == "sold")
    totals["p99"] = winners[ceil(len(winners)*.99)-1][0] if winners else 0
    totals["abandoned"] = sum(e[-1]["type"] == "left" for e in events.values())
    priority = []
    seen = {}
    for count, (_, i) in enumerate(winners, 1):
        if name == "read":
            value = events[i][2]["data"]["value"]
            if value in seen:
                j = seen[value]
                totals.update(shared=value, next=value+1, first=(j-1)%APPS+1, second=(i-1)%APPS+1,
                              collisionAt=count)
                priority.extend([j, i])
                break
            seen[value] = i
    if len(winners) > CAPACITY:
        priority.append(winners[CAPACITY][1])
    for kind in ("left", "retry", "full", "busy", "sold"):
        match = next((i for i, trace in events.items() if any(e["type"] == kind for e in trace)
                      and (kind != "retry" or any(e["type"] == "sold" for e in trace))), None)
        if match:
            priority.append(match)
    requests = []
    for i in dict.fromkeys(priority + list(range(1, 9)) + list(range(21, 26)) + [BUYERS]):
        trace = events[i]
        result = trace[-2]["type"] if trace[-1]["type"] == "reply" else trace[-1]["type"]
        requests.append(dict(id=str(i), pair=str(i), rank=len(requests), events=trace,
                             label=[f"Buyer {i}", f"Покупатель {i}"],
                             summary=WORDS[result] if result in ("sold", "full", "left") else ["Pending", "В работе"],
                             outcome={"left": "dropped", "full": "error"}.get(result, "ok")))
    config = dict(capacity=CAPACITY, buyers=BUYERS, apps=APPS, serviceMs=SERVICE_MS, writeMs=WRITE_MS, reserveMs=RESERVE_MS,
                  ttlMs=TTL_MS if sale.ttl else None, paymentMs=PAY_MS, abandonEvery=ABANDON_EVERY)
    return dict(id=name, source="panel", label=["Hold without TTL", "Бронь без TTL"]
                if name == "hold" and not sale.ttl else LABELS[name],
                role={"read": "before", "atomic": "after", "hold": "other"}[name],
                config=config, samples=samples, totals=totals, duration=duration, requests=requests,
                causes=causes(name, samples, duration, totals), **(dict(live=True, now=duration) if live else {}))


def question(run, t, prompt, options, answer, metric, op, value, explain):
    return dict(id=f"predict-{run}", run=run, t=t, prompt=prompt,
                choices=[dict(id=k, label=v) for k, v in options.items()], answer=answer,
                check=dict(run=run, metric=metric, op=op, value=value), explain=explain)


def first_sale(runs):
    """Time of the first issued ticket in run A, so the question comes before any hint of the answer."""
    run = next((r for r in runs if r["id"] == "read"), None)
    return next((s["t"] for s in run["samples"] if s["series"]["sold"] > 0), 250) if run else 250


def document(runs):
    questions = [
        question("read", first_sale(runs),
                 ["How many tickets will be sold with 20 seats?", "Сколько билетов продадут на 20 мест?"],
                 {"limit": ["Exactly 20", "Ровно 20"], "more": ["More than 20", "Больше 20"]},
                 "more", "sold", ">", CAPACITY,
                 ["{sold} tickets were issued. Lost increments left the counter at {counter}.",
                  "Выдали {sold} {sold|билет|билета|билетов}. Из-за потерянных обновлений на счётчике только {counter}."]),
        question("atomic", 250,
                 ["What happens when the last seat goes?", "Что произойдёт после продажи последнего места?"],
                 {"stop": ["Further buyers are refused", "Остальные получат отказ"],
                  "more": ["Waiting writers can still sell", "Ожидающие записи ещё смогут продать билеты"]},
                 "stop", "refused", "==", BUYERS-CAPACITY,
                 ["The database checks the limit when writing. Tickets issued: {sold}, refusals: {refused}.",
                  "База проверяет лимит при записи. Выдано {sold} {sold|билет|билета|билетов}, {refused} {refused|отказ|отказа|отказов}."]),
        question("hold", 1100,
                 ["A buyer left without paying. What happens to the hold when its TTL ends?",
                  "Покупатель ушёл без оплаты. Что будет с бронью по истечении TTL?"],
                 {"stays": ["It blocks the seat indefinitely", "Место останется занятым навсегда"],
                  "free": ["The cleanup returns the seat to sale", "После очистки место вернётся в продажу"]},
                 "free", "released", ">", 0,
                 ["Cleanup released {released} {released|seat|seats}. Waiting buyers could try again.",
                  "После очистки освободилось {released} {released|место|места|мест}. Покупатели из очереди смогли повторить попытку."])]
    if any(r["id"] == "hold" and not r["config"]["ttlMs"] for r in runs):
        questions.pop()
    story = [dict(step=r["id"], run=r["id"], t=0, until=r["duration"], select=r["requests"][0]["id"])
             for r in runs]
    return dict(slug="ticket-oversell", schema=1, recorded=date.today().isoformat(), source="panel",
                topology=dict(nodes=NODES, edges=EDGES), vocab={k: dict(text=v) for k, v in WORDS.items()},
                metrics=METRICS, runs=runs, questions=questions, story=story,
                compare=[dict(before="read", after="atomic", metrics=["sold", "oversold", "refused", "waits", "p99"]),
                         dict(before="atomic", after="hold", metrics=["sold", "refused", "released", "stuck", "p99"])])
