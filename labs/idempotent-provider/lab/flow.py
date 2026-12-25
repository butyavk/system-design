"""Build both live and recorded timelines from the client log and provider ledger."""
from collections import Counter
from datetime import date

from . import config as c

LABELS = {
    "plain": ["A · Retry without a key", "A · Повтор без ключа"],
    "order": ["B · Idempotency key per order", "B · Ключ идемпотентности на заказ"],
    "attempt": ["C · Key per attempt", "C · Ключ на попытку"],
}
PRESET_IDS = tuple(LABELS)
ROLES = dict(zip(PRESET_IDS, ("before", "after", "other")))
NAMES = {
    "orders": ["Orders", "Заказы"],
    "couriers": ["Couriers dispatched", "Отправлено курьеров"],
    "duplicates": ["Duplicate dispatches", "Лишние выезды"],
    "timeouts": ["Timeouts", "Тайм-ауты"],
    "retries": ["Retries", "Повторы"],
}
METRICS = [dict(key=k, label=v, chart=True, better="none" if k == "orders" else "lower")
           for k, v in NAMES.items()]


def node(name, kind, col, en, ru, *keys):
    return dict(id=name, kind=kind, col=col, row=0, label=[en, ru],
                gauges=[dict(key=k, label=NAMES[k], style="number") for k in keys])


TOPOLOGY = dict(nodes=[
    node("shop", "clients", 0, "Shop", "Магазин", "orders"),
    node("service", "service", 1, "Order service", "Сервис заказов", "timeouts", "retries"),
    node("provider", "provider", 2, "Delivery provider", "Служба доставки", "couriers", "duplicates"),
], edges=[
    {"id": "orders", "from": "shop", "to": "service", "label": ["Orders", "Заказы"]},
    {"id": "calls", "from": "service", "to": "provider", "label": ["Dispatch calls", "Вызовы курьера"]},
])


def caption(en, ru, **options):
    return dict(text=[en, ru], **options)


VOCAB = {
    "submit": caption("The shop submits order {order}.", "Магазин передаёт заказ {order}."),
    "call": caption("The order service calls the provider without a key.", "Сервис вызывает провайдера без ключа."),
    "key": caption("The order service sends Idempotency-Key: {key}.", "Сервис отправляет Idempotency-Key: {key}."),
    "dispatch": caption("The provider sends courier #{dispatch}.", "Провайдер отправляет курьера №{dispatch}."),
    "timeout": caption("The order service stops waiting without a reply.", "Сервис не дождался ответа.", tone="warn"),
    "retry": caption("The order service retries without a key.", "Сервис повторяет вызов без ключа.", tone="warn"),
    "retry-key": caption("The order service retries with Idempotency-Key: {key}.",
                         "Сервис повторяет вызов с Idempotency-Key: {key}.", tone="warn"),
    "extra": caption("The provider sends another courier, #{dispatch}, for the same order.",
                     "На тот же заказ выезжает ещё один курьер №{dispatch}.", tone="bad"),
    "wait": caption("The first dispatch is still in progress. The retry waits for its result.",
                    "Первый вызов ещё выполняется. Повтор с тем же ключом ждёт результата.", tone="warn"),
    "replay": caption("The provider finds the original dispatch #{dispatch} by key.",
                      "По ключу провайдер находит исходный вызов №{dispatch}.", tone="good"),
    "reply": caption("The order service receives dispatch #{dispatch}.", "Сервис получает номер вызова {dispatch}."),
    "ok": caption("The shop receives confirmation.", "Магазин получает подтверждение.", tone="good"),
    "duplicate": caption("The shop sees a confirmation despite the extra dispatch.",
                         "Магазин получает подтверждение, хотя выехал лишний курьер.", tone="bad"),
}


def question(name, prompt, first, second, answer, explain, metric, op, value):
    return dict(id="predict-" + name, run=name, t=0, prompt=prompt,
                choices=[dict(id="first", label=first), dict(id="second", label=second)],
                answer=answer, explain=explain, check=dict(run=name, metric=metric, op=op, value=value))


QUESTIONS = [
    question("plain", [f"How many couriers will the provider send for {c.ORDERS} orders without a key?",
                       f"Сколько курьеров выедет на {c.ORDERS} заказов без ключа?"],
             ["As many as orders", "Столько же, сколько заказов"], ["More than orders", "Больше, чем заказов"],
             "second", ["The provider treated each retry as a new dispatch and sent {couriers} {couriers|courier|couriers}.",
                        "Провайдер принял каждый повтор за новый вызов и отправил {couriers} {couriers|курьера|курьеров|курьеров}."],
             "couriers", ">", c.ORDERS),
    question("order", ["What happens when the retry carries the original order ID as its key?",
                       "Что произойдёт, если повторить вызов с тем же ID заказа в ключе?"],
             ["The provider returns the original dispatch", "Провайдер вернёт прежний вызов"],
             ["Another courier leaves", "Провайдер отправит ещё одного курьера"], "first",
             ["The provider returned the original result on {retries} {retries|retry|retries}. Duplicate dispatches: {duplicates}.",
              "Провайдер вернул исходный результат {retries} {retries|раз|раза|раз}. Лишних выездов — {duplicates}."],
             "duplicates", "==", 0),
    question("attempt", ["Will a new key on each retry prevent duplicates?",
                         "Спасёт ли новый ключ при каждом повторе от дублей?"],
             ["Yes, each key is unique", "Да, каждый ключ уникален"],
             ["No, the provider sees a new operation", "Нет, провайдер увидит новую операцию"], "second",
             ["Each fresh key missed the saved result, causing {duplicates} extra {duplicates|dispatch|dispatches}.",
              "Под новым ключом нет прежнего результата. Лишних выездов — {duplicates}."],
             "duplicates", ">", 0),
]


def readings(count):
    return dict(orders=count["submit"], couriers=count["dispatch"] + count["extra"],
                duplicates=count["extra"], timeouts=count["timeout"], retries=count["retry"] + count["retry-key"])


def sample(t, count):
    values = readings(count)
    waiting = count["call"] + count["key"] > count["reply"]
    warning = waiting and count["timeout"] > count["extra"] + count["replay"]
    return dict(t=t, series=values, nodes={
        "shop": dict(orders=values["orders"]),
        "service": dict(timeouts=values["timeouts"], retries=values["retries"], state="warn" if warning else "ok"),
        "provider": dict(couriers=values["couriers"], duplicates=values["duplicates"],
                         state="bad" if count["extra"] else "ok"),
    }, edges={
        "orders": dict(out=values["orders"], back=count["ok"] + count["duplicate"]),
        "calls": dict(out=count["call"] + count["key"] + values["retries"], back=count["reply"],
                      state="warn" if warning else "ok"),
    })


def causes(name, first, duration):
    items = []
    timeout = first.get("timeout")
    outcome = first.get("extra") or first.get("replay")
    if timeout and timeout < duration:
        items.append({"id": "lost", "from": timeout, "to": outcome or duration, "edge": "calls",
                      "tone": "warn", "title": ["Reply too late", "Ответ опоздал"],
                      "text": ["The courier is already on the way. The order service has no reply.",
                               "Курьер уже в пути. Сервис заказов не получил ответ."]})
    if outcome and outcome < duration:
        replay = "replay" in first
        items.append({"id": "result", "from": outcome, "to": duration, "node": "provider",
                      "tone": "good" if replay else "bad",
                      "title": ["Same dispatch", "Прежний вызов"] if replay else ["Extra courier", "Лишний курьер"],
                      "text": ["The key matches, so the provider returns the saved result.",
                               "Ключ совпал, и провайдер вернул сохранённый результат."] if replay else
                              ["No key, so the provider treats the retry as a new dispatch.",
                               "Ключа нет, и провайдер принимает повтор за новый вызов."] if name == "plain" else
                              ["No matching key. The provider sends another courier for the same order.",
                               "Совпадения по ключу нет. Провайдер отправляет ещё одного курьера на тот же заказ."]})
    return items


def build_run(name, start, stop, events, live):
    duration = max(1, (stop - start) // 1_000_000)
    count = Counter()
    traces, first, samples = {}, {}, []
    tick = 0
    for stamp, order, kind, at, to, data in sorted(events, key=lambda row: row[0]):
        t = (stamp - start) // 1_000_000
        while tick < t:
            samples.append(sample(tick, count))
            tick += 75
        count[kind] += 1
        first.setdefault(kind, t)
        path = traces.setdefault(order, [])
        event = dict(t=t, type=kind, at=at, data=data)
        if to:
            event["to"] = to
        if kind == "ok" and any(e["type"] == "extra" for e in path):
            event["type"] = "duplicate"
        if kind == "ok":
            event["end"] = True
        path.append(event)
    while tick < duration:
        samples.append(sample(tick, count))
        tick += 75
    samples.append(sample(duration, count))
    requests = []
    for order, path in traces.items():
        types = {e["type"] for e in path}
        summary = (["Extra courier", "Лишний курьер"] if "extra" in types else
                   ["Waited for dispatch", "Дождались выезда"] if "wait" in types and "replay" in types else
                   ["Saved dispatch", "Прежний вызов"] if "replay" in types else
                   ["Confirmed", "Подтверждено"] if "ok" in types else ["Pending", "В работе"])
        requests.append(dict(id=str(order), pair=str(order), label=[f"Order {order}", f"Заказ {order}"],
                             outcome="duplicate" if "extra" in types else "ok", summary=summary,
                             rank=0 if order == c.SLOW_ORDER else order if order in c.LATE else order + c.ORDERS,
                             events=path))
    run = dict(id=name, label=LABELS[name], role=ROLES[name], config=dict(c.CONFIG, key=name),
               source="panel", duration=duration, samples=samples, requests=requests, totals=readings(count),
               causes=causes(name, first, duration))
    if "timeout" in first:
        run["trigger"] = dict(t=first["timeout"], label=["First timeout", "Первый тайм-аут"])
    if live:
        run.update(live=True, now=duration)
    return run


def document(runs, source="panel"):
    story = []
    questions = []
    for run in runs:
        if run.get("live"):
            continue
        name = run["id"]
        request = min(run["requests"], key=lambda r: r["rank"])
        timeout = run["trigger"]["t"]
        if name == "plain":
            # The narration explains the first timeout, so follow the order that hit it.
            request = next((r for r in run["requests"]
                            if any(e["type"] == "timeout" and e["t"] == timeout for e in r["events"])), request)
        story.append(dict(step=name, run=name, t=0, select=request["id"], until=run["duration"]))
        questions.append(dict(next(q for q in QUESTIONS if q["run"] == name), t=timeout))
    return dict(schema=1, slug="idempotent-provider", recorded=date.today().isoformat(), source=source,
                topology=TOPOLOGY, vocab=VOCAB, metrics=METRICS, runs=runs, questions=questions, story=story,
                compare=[dict(before=a, after=b, metrics=list(NAMES)) for a, b in zip(PRESET_IDS, PRESET_IDS[1:])])
