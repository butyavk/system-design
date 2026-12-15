"""English and Russian texts of the flow recording. Every text is a pair [English, Русский]."""

NODES = dict(
    orders=["Order service", "Сервис заказов"],
    db=["Orders database and outbox", "База заказов и таблица outbox"],
    relay=["Relay", "Ретранслятор"],
    broker=["Broker", "Брокер"],
    shipping=["Shipping consumer", "Доставка (потребитель)"],
)

GAUGES = dict(
    orders=[dict(key="lost", label=["Events lost", "Потеряно событий"], style="number"),
            dict(key="saved", label=["Orders saved", "Заказов сохранено"], style="number")],
    db=[dict(key="backlog", label=["Unsent outbox rows", "Неотправленные строки outbox"], max=12, style="slots")],
    relay=[dict(key="republished", label=["Repeated publishes", "Повторные публикации"], style="number")],
    broker=[dict(key="log", label=["Events in the log", "Событий в журнале"], style="number"),
            dict(key="refused", label=["Refused publishes", "Отказов в публикации"], style="number")],
    shipping=[dict(key="shipments", label=["Shipments", "Отправления"], style="number"),
              dict(key="repeats", label=["Repeated deliveries", "Повторные доставки"], style="number"),
              dict(key="extra", label=["Extra shipments", "Лишние отправления"], style="number")],
)

EDGES = dict(
    orders_db=["Writes the order", "Записывает заказ"],
    orders_broker=["Publishes directly", "Публикует напрямую"],
    db_relay=["Reads the outbox", "Читает outbox"],
    relay_broker=["Publishes", "Публикует"],
    broker_shipping=["Delivers", "Доставляет"],
)

VOCAB = dict(
    place=(["Order {order} reaches the order service.", "Заказ {order} приходит в сервис заказов."], None),
    write=(["The service opens a transaction and writes the order.",
            "Сервис открывает транзакцию и записывает заказ."], None),
    write_outbox=(["The service writes the order and an outbox row in one transaction.",
                   "Сервис записывает заказ и строку outbox в одной транзакции."], None),
    commit=(["The database commits the order. The event is not published yet.",
             "База фиксирует заказ. Событие ещё не опубликовано."], None),
    commit_outbox=(["The order and its outbox row are committed together. Unsent rows: {backlog}.",
                    "Заказ и его строка outbox зафиксированы вместе. Неотправленных строк: {backlog}."], None),
    rollback=(["The transaction rolls back. No order, no outbox row and no event exist.",
               "Транзакция откатывается. Нет ни заказа, ни строки outbox, ни события."], "warn"),
    publish=(["The service publishes the event to the broker itself.",
              "Сервис сам публикует событие в брокер."], None),
    crash=(["The service crashes before it publishes. The order is saved, the event is gone for good.",
            "Сервис падает до публикации. Заказ сохранён, а событие потеряно навсегда."], "bad"),
    poll=(["The relay reads the unsent row from the outbox.",
           "Ретранслятор читает неотправленную строку из outbox."], None),
    relay_publish=(["The relay publishes the event to the broker.",
                    "Ретранслятор публикует событие в брокер."], None),
    republish=(["The relay publishes the same row again.",
                "Ретранслятор публикует ту же строку ещё раз."], "warn"),
    refused=(["The broker refuses the publish {tries} {tries|time|times} over {wait} ms. The row stays unsent.",
              "Брокер отказывает в публикации: {tries} {tries|раз|раза|раз} за {wait} мс. Строка остаётся неотправленной."],
             "warn"),
    stored=(["The broker appends the event to its log at offset {offset}.",
             "Брокер добавляет событие в журнал, смещение {offset}."], None),
    stored_again=(["The broker appends the same event again at offset {offset}. The log now holds it twice.",
                   "Брокер снова добавляет то же событие, смещение {offset}. Теперь оно в журнале дважды."], "warn"),
    timeout=(["No reply from the broker after {wait} ms. The relay thinks the publish failed.",
              "Брокер не ответил за {wait} мс. Ретранслятор считает, что публикация не удалась."], "warn"),
    relay_crash=(["The relay crashes after publishing and before it marks the row sent.",
                  "Ретранслятор падает после публикации и до отметки «отправлено»."], "bad"),
    mark_sent=(["The relay marks the row sent.", "Ретранслятор отмечает строку отправленной."], None),
    deliver=(["The broker hands the event to shipping.", "Брокер передаёт событие доставке."], None),
    deliver_again=(["The broker hands the same event to shipping again.",
                    "Брокер снова передаёт доставке то же событие."], "warn"),
    shipped=(["Shipping creates the shipment.", "Доставка создаёт отправление."], None),
    shipped_again=(["Shipping creates a second shipment for the same order. It does not use the event ID to skip a repeat.",
                    "Доставка создаёт второе отправление для того же заказа. Она не использует идентификатор события, чтобы пропустить повтор."],
                   "bad"),
    dedup_skip=(["Shipping finds the event ID already recorded and skips it. Still one shipment.",
                 "Доставка видит, что идентификатор события уже записан, и пропускает его. Отправление по-прежнему одно."],
                "good"),
    consumer_crash=(["Shipping crashes after saving the shipment and before it acknowledges the broker.",
                     "Доставка падает после записи отправления и до подтверждения брокеру."], "bad"),
)

METRICS = dict(
    backlog=(["Unsent outbox rows, peak", "Неотправленные строки outbox, пик"], "lower", True, 12),
    lost=(["Events lost", "Потеряно событий"], "lower", True, 8),
    duplicates=(["Repeated deliveries", "Повторные доставки"], "lower", True, 14),
    extra=(["Extra shipments", "Лишние отправления"], "lower", True, 14),
    shipments=(["Shipments created", "Создано отправлений"], "none", False, None),
    saved=(["Orders saved", "Заказов сохранено"], "none", False, None),
)

RUN_LABELS = {
    "db-first": ["Database first, then publish", "Сначала база, потом публикация"],
    "outbox": ["Transactional outbox", "Outbox в той же транзакции"],
    "dedup": ["Outbox and a consumer that remembers event IDs",
              "Outbox и получатель, который помнит идентификаторы событий"],
}

TRIGGERS = {
    "db-first": ["The service crashes after a commit", "Сервис падает после коммита"],
    "outbox": ["Failures begin: broker outage, then relay and shipping crashes",
               "Начинаются сбои: брокер недоступен, затем падают ретранслятор и доставка"],
    "dedup": ["Failures begin: broker outage, then relay and shipping crashes",
              "Начинаются сбои: брокер недоступен, затем падают ретранслятор и доставка"],
}
