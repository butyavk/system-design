"""English and Russian texts for the flow recording. Every text is an [English, Russian] pair.

Numbers in texts come through {placeholders} from event data, samples or run totals.
The only hand-written numbers are configuration constants that also appear in `config`:
store #3 (hot_store), 4 consumers and 4 key suffixes.
"""

NODE_LABELS = {
    "producer": ["Order producer", "Генератор заказов"],
    "sink": ["Store view and notifications", "Витрина и уведомления"],
}
PARTITION_LABEL = ["Partition P{n}", "Партиция P{n}"]
CONSUMER_LABEL = ["Consumer C{n}", "Потребитель C{n}"]

GAUGES = {
    "partition": [
        dict(key="lag", label=["Lag, orders", "Отставание, заказов"], max=130, style="bar"),
        dict(key="age", label=["Oldest, s", "Старейший, с"], style="number"),
    ],
    "consumer": [dict(key="busy", label=["Busy, %", "Занят, %"], max=100, style="bar")],
    "sink": [
        dict(key="shown", label=["Orders in view", "Заказов в витрине"], style="number"),
        dict(key="reordered", label=["Out of order", "Вне порядка"], style="number"),
        dict(key="extra", label=["Extra notifications", "Лишние уведомления"], style="number"),
        dict(key="skipped", label=["Skipped", "Пропущено"], style="number"),
    ],
}

EDGE_LABELS = {
    "producer": ["Orders by key", "Заказы по ключу"],
    "fetch": ["Fetched · committed", "Выдано · зафиксировано"],
    "sink": ["Applied · repeats", "Применено · повторы"],
}

VOCAB = {
    "append": dict(text=[
        "Order #{order} of store #{store} goes to {partition}. Orders ahead of it: {ahead}.",
        "Заказ №{order} магазина №{store} уходит в {partition}. Перед ним в очереди: {ahead}."]),
    "fetch": dict(text=[
        "{consumer} takes a batch of {batch} orders from {partition}. This order waited {wait} s.",
        "{consumer} берёт из {partition} пачку из {batch} заказов. Этот заказ ждал {wait} с."]),
    "refetch": dict(tone="warn", text=[
        "{consumer} takes over {partition} {gap} s after the crash and starts from the last committed offset.",
        "{consumer} берёт {partition} через {gap} с после сбоя и начинает с последнего зафиксированного смещения."]),
    "commit_early": dict(tone="warn", text=[
        "{consumer} commits the offset before processing. {partition} counts the whole batch as done.",
        "{consumer} фиксирует смещение до обработки. {partition} считает всю пачку готовой."]),
    "apply": dict(text=[
        "{consumer} processes it. The store view shows the order after {wait} s.",
        "{consumer} обрабатывает заказ. Витрина показывает его через {wait} с."]),
    "apply_late": dict(tone="bad", text=[
        "The store view shows it only after {wait} s. The customer waited that long.",
        "Витрина показывает заказ только через {wait} с. Столько ждал клиент."]),
    "apply_stale": dict(tone="warn", text=[
        "Order {seq} of this store arrives after order {newer}. The view gets them out of order.",
        "Заказ {seq} этого магазина приходит после заказа {newer}. Витрина получает их вне порядка."]),
    "apply_repeat": dict(tone="bad", text=[
        "The sink gets this order a second time and notifies the customer again.",
        "Приёмник получает этот заказ второй раз и снова уведомляет клиента."]),
    "repeat_ignored": dict(tone="good", text=[
        "The sink knows this order ID and ignores the repeat.",
        "Приёмник уже знает ID заказа и игнорирует повтор."]),
    "commit": dict(text=[
        "{consumer} commits the offset. {partition} marks the batch as done.",
        "{consumer} фиксирует смещение. {partition} считает пачку выполненной."]),
    "crash": dict(tone="bad", text=[
        "{consumer} stops in the middle of its batch and sends no more heartbeats.",
        "{consumer} останавливается посреди пачки и больше не подаёт сигналов живости."]),
    "lost": dict(tone="bad", text=[
        "The offset is already past this order. The new owner never reads it.",
        "Смещение уже прошло этот заказ. Новый владелец его не прочитает."]),
    "still_waiting": dict(tone="bad", text=[
        "The run ends. The order is still in {partition}, with {ahead} orders before it.",
        "Опыт закончился. Заказ всё ещё в {partition}. Перед ним в очереди: {ahead}."]),
}

METRICS = [
    dict(key="max_lag", label=["Worst partition lag, orders", "Отставание худшей партиции, заказов"],
         better="lower", chart=True, max=130),
    dict(key="max_age", label=["Oldest waiting order, s", "Самый старый ждущий заказ, с"],
         better="lower", chart=True, max=10),
    dict(key="spare", label=["Consumers with free time while a partition lags",
                             "Потребители со свободным временем при отстающей партиции"], better="lower"),
    dict(key="shown_hot", label=["Store #3 orders in the view", "Заказы магазина №3 в витрине"], better="higher"),
    dict(key="out_of_order", label=["Store #3 orders out of order", "Заказы магазина №3 вне порядка"],
         better="lower", chart=True, max=70),
    dict(key="lost", label=["Orders skipped", "Пропущенные заказы"], better="lower", chart=True, max=10),
    dict(key="repeats", label=["Extra notifications", "Лишние уведомления"], better="lower", chart=True, max=5),
    dict(key="replayed", label=["Orders processed again", "Заказы, обработанные повторно"], better="none"),
]

RUN_LABELS = {
    "hot": ["One hot store", "Один горячий магазин"],
    "salt": ["Key with 4 suffixes", "Ключ с 4 суффиксами"],
    "commit-before": ["Commit before processing", "Фиксация до обработки"],
    "commit-after": ["Commit after, no dedupe", "Фиксация после, без дедупликации"],
    "idempotent": ["Commit after, dedupe at the sink", "Фиксация после, дедупликация у приёмника"],
    "custom": ["Your settings", "Ваши настройки"],
}
TRIGGER_LABELS = {
    "hot": ["Store #3 starts sending most orders", "Магазин №3 начинает присылать большинство заказов"],
    "crash": ["A consumer stops in the middle of a batch", "Потребитель останавливается посреди пачки"],
    "join": ["A fourth consumer joins the group", "В группу входит четвёртый потребитель"],
    "slow": ["Orders become slow to process", "Заказы начинают обрабатываться медленнее"],
}

CAUSES = {
    "hot-partition": dict(tone="bad", title=["One partition falls behind", "Одна партиция отстаёт"], text=[
        "All orders of store #3 share one key, so they all go to {hot_partition}. It falls up to {max_lag} orders behind and the oldest order waits up to {max_age} s.",
        "Заказы магазина №3 имеют один ключ, поэтому все идут в {hot_partition}. Отставание партиции доходит до {max_lag} заказов, самый старый заказ ждёт до {max_age} с."]),
    "idle-consumers": dict(tone="warn", title=["Free consumers cannot help", "Свободные потребители не помогают"], text=[
        "{spare} consumers have free time, but a partition has one owner in a group. They cannot take over {hot_partition}.",
        "Потребителей со свободным временем: {spare}. Но у партиции в группе один владелец, поэтому они не могут взять {hot_partition}."]),
    "stuck-orders": dict(tone="bad", title=["Orders still waiting", "Заказы всё ещё ждут"], text=[
        "By the end only {shown_hot} of {hot_orders} orders of store #3 are in the view. The rest wait in {hot_partition}.",
        "К концу в витрине только {shown_hot} из {hot_orders} заказов магазина №3. Остальные ждут в {hot_partition}."]),
    "spread": dict(tone="good", title=["The hot key is spread", "Горячий ключ разделён"], text=[
        "The key gets one of 4 suffixes, so orders of store #3 go to {hot_partitions} partitions instead of one.",
        "К ключу добавляется один из 4 суффиксов, поэтому заказы магазина №3 расходятся по партициям: {hot_partitions} вместо одной."]),
    "no-lag": dict(tone="good", title=["No partition falls behind", "Ни одна партиция не отстаёт"], text=[
        "The worst lag is only {max_lag} orders and no order waits longer than {max_age} s.",
        "Худшее отставание: {max_lag}. Ни один заказ не ждёт дольше {max_age} с."]),
    "reorder": dict(tone="warn", title=["Orders arrive out of order", "Заказы приходят вне порядка"], text=[
        "{out_of_order} orders of store #3 reach the view after a newer one, because partitions work in parallel.",
        "Вне порядка в витрину попадают заказы магазина №3: {out_of_order}. Партиции работают параллельно."]),
    "paused": dict(tone="warn", title=["The partition pauses", "Партиция приостановлена"], text=[
        "Reading from this partition pauses while the group changes owners. Its orders wait.",
        "Чтение из этой партиции приостановлено, пока группа меняет владельцев. Её заказы ждут."]),
    "crash": dict(tone="bad", title=["A consumer crashes", "Потребитель падает"], text=[
        "{crashed} stops in the middle of a batch. The group needs {failover} s to hand {partition} to someone else.",
        "{crashed} останавливается посреди пачки. Группе нужно {failover} с, чтобы передать {partition} другому."]),
    "unowned": dict(tone="warn", title=["Nobody owns the partition", "У партиции нет владельца"], text=[
        "{partition} has no owner for {unowned} s, so new orders pile up. When a new owner is ready, the lag is {max_lag}.",
        "У {partition} нет владельца {unowned} с, новые заказы копятся. К появлению нового владельца отставание: {max_lag}."]),
    "lost-orders": dict(tone="bad", title=["Orders are skipped", "Заказы пропущены"], text=[
        "The offset was committed before processing, so the new owner starts after the batch. {lost} orders are never processed.",
        "Смещение зафиксировано до обработки, поэтому новый владелец начинает после пачки. Не обработаны никогда: {lost}."]),
    "replays": dict(tone="bad", title=["Orders are processed twice", "Заказы обрабатываются дважды"], text=[
        "The new owner starts from the last commit, so {replayed} orders come again and {repeats} customers get a second notification.",
        "Новый владелец начинает с последней фиксации. Заказов пришло снова: {replayed}, клиентов со вторым уведомлением: {repeats}."]),
    "dedupe": dict(tone="good", title=["The sink ignores repeats", "Приёмник игнорирует повторы"], text=[
        "{replayed} orders come again, but the sink knows their IDs. Extra notifications: {repeats}.",
        "Заказов пришло снова: {replayed}, но приёмник знает их ID. Лишних уведомлений: {repeats}."]),
}

# Request labels keyed by pair; {order} and {store} come from the order itself.
PAIR_LABELS = {
    "hot-first": ["Store #{store}, first hot order", "Магазин №{store}, первый горячий заказ"],
    "hot-mid": ["Store #{store}, order {order} in the middle of the surge", "Магазин №{store}, заказ {order} в разгар нагрузки"],
    "hot-worst": ["Store #{store}, order {order} with the longest wait", "Магазин №{store}, заказ {order} с самым долгим ожиданием"],
    "hot-stuck": ["Store #{store}, last hot order {order}", "Магазин №{store}, последний горячий заказ {order}"],
    "bystander": ["Store #{store}, order {order} in the hot partition", "Магазин №{store}, заказ {order} в горячей партиции"],
    "normal": ["Store #{store}, order {order}, another partition", "Магазин №{store}, заказ {order}, другая партиция"],
    "reorder": ["Store #{store}, order {order} overtaken", "Магазин №{store}, заказ {order} обогнали"],
    "overtaker": ["Store #{store}, order {order} overtakes", "Магазин №{store}, заказ {order} обгоняет"],
    "replayed-first": ["Store #{store}, order {order} handled before the crash", "Магазин №{store}, заказ {order} обработан до сбоя"],
    "replayed-last": ["Store #{store}, order {order} handled just before the crash", "Магазин №{store}, заказ {order} обработан перед самым сбоем"],
    "unfinished-first": ["Store #{store}, order {order} in the crashed batch", "Магазин №{store}, заказ {order} в пачке до сбоя"],
    "unfinished-last": ["Store #{store}, last order {order} in the crashed batch", "Магазин №{store}, последний заказ {order} в пачке до сбоя"],
    "waiter": ["Store #{store}, order {order} arrives after the crash", "Магазин №{store}, заказ {order} приходит после сбоя"],
    "longest": ["Store #{store}, order {order} with the longest wait", "Магазин №{store}, заказ {order} с самым долгим ожиданием"],
    "steady": ["Store #{store}, order {order}, other partition", "Магазин №{store}, заказ {order}, другая партиция"],
    "steady-2": ["Store #{store}, order {order}, other partition", "Магазин №{store}, заказ {order}, другая партиция"],
    "other": ["Store #{store}, order {order}", "Магазин №{store}, заказ {order}"],
}

SUMMARY = {
    "ok": ["Shown after {wait} s", "Показан через {wait} с"],
    "late": ["Waited {wait} s in {partition}", "Ждал {wait} с в {partition}"],
    "timeout": ["Still waiting in {partition} when the run ends", "К концу опыта всё ещё ждёт в {partition}"],
    "stale": ["Arrived after order {newer} of the same store", "Пришёл после заказа {newer} того же магазина"],
    "duplicate": ["Processed twice, the customer was notified twice", "Обработан дважды, клиент уведомлён дважды"],
    "ignored": ["Processed twice, the sink ignored the repeat", "Обработан дважды, приёмник проигнорировал повтор"],
    "dropped": ["Skipped, never processed", "Пропущен, не обработан никогда"],
}

COMPARES = [
    ("hot", "salt", ["max_lag", "max_age", "spare", "shown_hot", "out_of_order"]),
    ("commit-after", "idempotent", ["repeats", "replayed", "lost", "max_age"]),
    ("commit-before", "idempotent", ["lost", "repeats", "replayed", "max_age"]),
]

# Question texts. The numbers each `check` proves are in the run totals.
QUESTIONS = [
    dict(id="one-owner", run="hot", at="trigger", then="salt", answer="one",
         check=dict(metric="spare", op=">=", value=3),
         prompt=["Store #3 now sends most orders, all with one key. How many of the 4 consumers can work on them?",
                 "Магазин №3 теперь присылает большинство заказов с одним ключом. Сколько из 4 потребителей могут их обрабатывать?"],
         choices=[("all", ["All four share the load", "Все четыре делят нагрузку"]),
                  ("one", ["Only the owner of that partition", "Только владелец этой партиции"])],
         explain=["{spare} other consumers stayed under 50% busy while {hot_partition} fell {max_lag} orders behind.",
                  "Потребителей, занятых меньше чем на 50%, пока {hot_partition} отставала: {spare}. Отставание дошло до {max_lag} заказов."]),
    dict(id="bystander", run="hot", at=6100, then="salt",  answer="long",
         check=dict(metric="bystander_wait", op=">=", value=3),
         prompt=["An order from another store lands in the same partition as store #3. How long can it wait?",
                 "Заказ другого магазина попал в ту же партицию, что и магазин №3. Сколько он может ждать?"],
         choices=[("usual", ["As long as usual", "Как обычно"]),
                  ("long", ["As long as the hot orders before it", "Столько же, сколько горячие заказы перед ним"])],
         explain=["The longest wait of such an order was {bystander_wait} s.",
                  "Самое долгое ожидание такого заказа: {bystander_wait} с."]),
    dict(id="order-kept", run="salt", at="trigger", then="hot", answer="no",
         check=dict(metric="out_of_order", op=">=", value=1),
         prompt=["The key now has 4 suffixes. Do the orders of store #3 always reach the view in the order they were placed?",
                 "У ключа теперь 4 суффикса. Заказы магазина №3 всегда попадают в витрину в том порядке, в котором их оформили?"],
         choices=[("yes", ["Yes, orders keep their sequence", "Да, порядок сохраняется"]),
                  ("no", ["No, partitions work in parallel", "Нет, партиции работают параллельно"])],
         explain=["{out_of_order} orders of store #3 reached the view after a newer one.",
                  "Вне порядка в витрину попали заказы магазина №3: {out_of_order}."]),
    dict(id="replay", run="commit-after", at="trigger", then="idempotent", answer="again",
         check=dict(metric="replayed", op=">=", value=1),
         prompt=["A consumer has processed some orders and notified customers. It crashes before it commits. What does the new owner do with those orders?",
                 "Потребитель обработал часть заказов и уведомил клиентов. Он падает до фиксации смещения. Что сделает новый владелец с этими заказами?"],
         choices=[("skip", ["Skips them, the effect already happened", "Пропустит: эффект уже произошёл"]),
                  ("again", ["Processes them again", "Обработает их снова"])],
         explain=["{replayed} orders came again and {repeats} customers got a second notification.",
                  "Снова пришло заказов: {replayed}. Клиентов со вторым уведомлением: {repeats}."]),
    dict(id="dedupe", run="idempotent", at="ready", then="commit-after", answer="ignored",
         check=dict(metric="replays_ignored", op=">=", value=1),
         prompt=["The sink keeps order IDs. The new owner reads the same orders again. Are they processed twice?",
                 "Приёмник хранит ID заказов. Новый владелец читает те же заказы снова. Обработаются ли они дважды?"],
         choices=[("never", ["No, they are never read again", "Нет, их больше не прочитают"]),
                  ("ignored", ["Yes, but the sink ignores the repeats", "Да, но приёмник игнорирует повторы"])],
         explain=["{replayed} orders were processed again. Extra notifications: {repeats}.",
                  "Повторно обработано заказов: {replayed}. Лишних уведомлений: {repeats}."]),
    dict(id="commit-first", run="commit-before", at="trigger", then="commit-after", answer="skipped",
         check=dict(metric="lost", op=">=", value=1),
         prompt=["The offset is committed before processing, then the consumer crashes in the middle of a batch. What happens to the orders it had not processed?",
                 "Смещение зафиксировано до обработки, потом потребитель падает посреди пачки. Что будет с необработанными заказами?"],
         choices=[("again", ["The new owner processes them", "Новый владелец их обработает"]),
                  ("skipped", ["They are skipped", "Они будут пропущены"])],
         explain=["{lost} orders were never processed.", "Не обработаны никогда: {lost}."]),
]
