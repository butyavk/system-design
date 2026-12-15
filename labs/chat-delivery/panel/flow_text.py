"""Text and diagram shared by the panel and recorder."""
from panel.experiment import PRIMARY_DEVICE, TRACE_DEVICES


DEVICES = {
    "phone": ["Phone", "Телефон"],
    "laptop": ["Laptop", "Ноутбук"],
    "tablet": ["Tablet", "Планшет"],
}
PRESET_LABELS = {
    "duplicate": ["Lost acknowledgement", "Потеря подтверждения"],
    "dedup": ["Retry with a unique key", "Повтор с уникальным ключом"],
    "live-only": ["Reconnect without history", "Переподключение без истории"],
    "catch-up": ["Reconnect and read history", "Переподключение с чтением истории"],
}


def gauge(key, en, ru):
    return {"key": key, "label": [en, ru], "style": "number"}


TOPOLOGY = {
    "nodes": [
        {"id": "sender", "kind": "clients", "label": ["Sender", "Отправитель"], "col": 0, "row": 0,
         "gauges": [gauge("pending", "Waiting for ACK", "Ждут подтверждения")]},
        {"id": "gateway", "kind": "gateway", "label": ["Gateway", "Шлюз"], "col": 1, "row": 0,
         "gauges": [gauge("lost_acks", "Lost ACKs", "Потеряно подтверждений")]},
        {"id": "log", "kind": "database", "label": ["SQLite log", "Журнал SQLite"], "col": 1, "row": 1,
         "gauges": [gauge("stored", "Rows", "Записи"), gauge("missing", "Missing on phone", "Ещё нет на телефоне")]},
        *({"id": name, "kind": "device", "label": DEVICES[name], "col": 2, "row": row,
           "gauges": [gauge("online", "Connected", "Подключено"), gauge("received", "Received", "Получено")]}
          for row, name in enumerate(TRACE_DEVICES)),
    ],
    "edges": [
        {"id": "send", "from": "sender", "to": "gateway", "label": ["Sends and ACKs", "Отправки и подтверждения"]},
        {"id": "storage", "from": "gateway", "to": "log", "label": ["Writes and history", "Запись и чтение истории"]},
        *({"id": name, "from": "gateway", "to": name, "label": ["Live and history", "Уведомления и история"]}
          for name in TRACE_DEVICES),
    ],
}

VOCAB = {
    "send": {"text": ["The sender submits message {message}.", "Отправитель посылает сообщение {message}."]},
    "retry": {"text": ["The sender retries with ID {message}.", "Отправитель повторяет запрос с ID {message}."]},
    "write": {"text": ["The gateway attempts to append a row.", "Шлюз пытается добавить запись."]},
    "commit": {"text": ["SQLite saves row {seq}.", "SQLite сохраняет запись {seq}."]},
    "reuse": {"text": ["SQLite returns the existing row {seq}.", "SQLite возвращает существующую запись {seq}."], "tone": "good"},
    "ack-lost": {"text": ["The acknowledgement is lost after row {seq} is saved.", "Подтверждение теряется после сохранения записи {seq}."], "tone": "warn"},
    "ack": {"text": ["The sender receives the acknowledgement for row {seq}.", "Отправитель получает подтверждение записи {seq}."]},
    "dedup-ack": {"text": ["The sender gets the original row number {seq} again.", "Отправитель снова получает исходный номер записи {seq}."], "tone": "good"},
    "notify": {"text": ["The gateway sends a live notification for row {seq}.", "Шлюз отправляет уведомление о записи {seq}."]},
    "receive": {"text": ["The device receives row {seq} live.", "Устройство получает запись {seq} по уведомлению."]},
    "duplicate": {"text": ["The device now has another copy of message {message}.", "Устройство получает ещё одну копию сообщения {message}."], "tone": "bad"},
    "missed": {"text": ["The device is offline when the notification is sent.", "Устройство не в сети в момент уведомления."], "tone": "bad"},
    "device-has-row": {"text": ["The device already has row {seq}.", "Запись {seq} уже есть на устройстве."]},
    "read": {"text": ["The device asks the gateway for rows after {cursor}.", "Устройство просит шлюз прочитать записи после {cursor}."]},
    "history-query": {"text": ["The gateway asks SQLite for rows after {cursor}.", "Шлюз запрашивает в SQLite записи после {cursor}."]},
    "history-row": {"text": ["SQLite returns row {seq} in order.", "SQLite возвращает запись {seq} по порядку."]},
    "history-delivery": {"text": ["The gateway forwards row {seq} from history.", "Шлюз передаёт запись {seq} из истории."]},
    "recovered": {"text": ["The device fills the gap with row {seq}.", "Устройство заполняет пропуск записью {seq}."], "tone": "good"},
    "ignored": {"text": ["The device skips the live notification for a row it already has.", "Устройство пропускает уведомление о записи, которая уже есть."], "tone": "good"},
    "missing": {"text": ["Row {seq} is still missing on the device at the end.", "К концу прогона записи {seq} всё ещё нет на устройстве."], "tone": "bad"},
}

METRICS = [
    {"key": key, "label": [en, ru], "better": better, "chart": chart}
    for key, en, ru, better, chart in [
        ("attempts", "Send attempts", "Попытки отправки", "none", True),
        ("stored", "Rows in the log", "Записи в журнале", "none", False),
        ("delivered", "Rows received by phone", "Записи на телефоне", "none", False),
        ("duplicates", "Duplicates on phone", "Дубли на телефоне", "lower", True),
        ("missing", "Rows missing on phone", "Пропуски на телефоне", "lower", True),
        ("reused", "Reused rows", "Повторно использованные записи", "higher", False),
        ("replayed", "Rows restored on phone", "Записи, дочитанные на телефоне", "higher", False),
        ("missed_signals", "Live signals missed by phone", "Пропущенные уведомления на телефоне", "none", False),
    ]
]

COMPARE = [
    {"before": "duplicate", "after": "dedup", "metrics": ["attempts", "stored", "duplicates", "reused"]},
    {"before": "live-only", "after": "catch-up", "metrics": ["stored", "delivered", "missing", "replayed"]},
]


def question(run, other, question_id, prompt, right, wrong, metric, op, value, explain):
    t = run["trigger"]["t"]
    return {"id": question_id, "run": run["id"], "t": t, "prompt": prompt,
            "choices": [{"id": "yes", "label": right}, {"id": "no", "label": wrong}], "answer": "yes",
            "check": {"run": run["id"], "metric": metric, "op": op, "value": value},
            "explain": explain, "then": {"run": other["id"], "t": t}}


def flow_document(runs, recorded, source):
    complete = {run["id"]: run for run in runs if not run.get("live")}
    questions = []
    if {"duplicate", "dedup"} <= complete.keys():
        before, after = complete["duplicate"], complete["dedup"]
        questions.extend([
            question(before, after, "lost-ack",
                     ["The first ACK was lost, so what will the phone show after the retry?",
                      "Первое подтверждение потерялось: что покажет телефон после повтора?"],
                     ["An extra copy", "Лишнюю копию"], ["Only the original", "Только исходное сообщение"],
                     "duplicates", ">", 0,
                     ["The same message was saved again, leaving {duplicates} extra {duplicates|copy|copies} on the phone.",
                      "Сообщение сохранилось повторно, и на телефоне {duplicates|появилась|появились|появилось} {duplicates} {duplicates|лишняя копия|лишние копии|лишних копий}."]),
            question(after, before, "unique-key",
                     ["What will SQLite do when the retry uses the same unique key?",
                      "Что сделает SQLite, если повтор придёт с тем же уникальным ключом?"],
                     ["Return the original row", "Вернёт исходную запись"], ["Append a new row", "Добавит новую запись"],
                     "reused", ">", 0,
                     ["SQLite reused {reused} {reused|row|rows} for the retry.",
                      "При повторе SQLite вернула {reused} {reused|готовую запись|готовые записи|готовых записей}."]),
        ])
    if {"live-only", "catch-up"} <= complete.keys():
        before, after = complete["live-only"], complete["catch-up"]
        questions.extend([
            question(before, after, "live-gap",
                     ["If the phone only listens for new notifications after reconnecting, will it fill the gap?",
                      "Заполнится ли пропуск, если после подключения телефон слушает только новые уведомления?"],
                     ["The gap stays", "Пропуск останется"], ["The gap closes", "Пропуск заполнится"],
                     "missing", ">", 0,
                     ["New live messages arrived, but {missing} {missing|row is|rows are} still missing on the phone.",
                      "Новые уведомления пришли, но {missing} {missing|записи|записей|записей} на телефоне по-прежнему нет."]),
            question(after, before, "history-gap",
                     ["What will the phone do with history after its last received row?",
                      "Что сделает телефон с историей после последней полученной записи?"],
                     ["Fill the gap", "Заполнит пропуск"], ["Leave the gap open", "Оставит пропуск"],
                     "missing", "==", 0,
                     ["The phone read {replayed} {replayed|row|rows} in order; {missing} still missing.",
                      "Телефон по порядку прочитал {replayed} {replayed|запись|записи|записей}, пропусков осталось: {missing}."]),
        ])
    return {"schema": 1, "slug": "chat-delivery", "recorded": recorded, "source": source,
            "topology": TOPOLOGY, "vocab": VOCAB, "metrics": METRICS, "runs": runs,
            "compare": [pair for pair in COMPARE if all(
                any(run["id"] == pair[role] for run in runs) for role in ("before", "after")
            )],
            "questions": questions,
            "story": [
                {"step": run_id, "run": run_id, "t": 0,
                 "select": ("a-retry" if run_id in ("duplicate", "dedup") else "b") + "-" + PRIMARY_DEVICE,
                 "until": run["duration"]}
                for run_id, run in complete.items()
            ]}
