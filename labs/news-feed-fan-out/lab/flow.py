"""Build the shared flow document from observations of the running services."""
from collections import Counter
from datetime import date
import json
import math
import operator
from pathlib import Path
import time

from . import config as c

SLUG = "news-feed-fan-out"
RECORDING = Path(__file__).resolve().parents[1] / "flow" / "flow.json"
PRESETS = ("write", "hybrid", "loss", "limit", "replica")
RUNS = {
    "custom": ("other", ("Custom settings", "Свои настройки")),
    "write": ("before", ("Fan-out on write", "Рассылка при записи")),
    "hybrid": ("after", ("Hybrid feed", "Гибридная лента")),
    "loss": ("before", ("Uncapped rebuilds", "Восстановление без лимита")),
    "limit": ("after", ("Capped rebuilds", "Восстановление с лимитом")),
    "replica": ("after", ("Cache replica", "Реплика кэша")),
}
CACHES = ("shard0", "shard1", "replica")
LATE_MS = 1000
OPS = {">=": operator.ge, "<": operator.lt, ">": operator.gt, "==": operator.eq}


def node(id, kind, col, row, label, gauges=(), group=None):
    result = dict(id=id, kind=kind, col=col, row=row, label=label, gauges=[
        dict(key=key, label=text, style="number") for key, text in gauges
    ])
    if group:
        result["group"] = group
    return result


def edge(origin, target, en, ru):
    return {"id": f"{origin}-{target}", "from": origin, "to": target, "label": (en, ru)}


DEPTH = ("Pending feed writes", "Записи в очереди")
AGE = ("Oldest ordinary post, ms", "Возраст старейшего обычного поста, мс")
PENDING = ("Reads in service or queued", "Чтения в работе и в очереди")
TOPOLOGY = dict(
    nodes=[
        node("users", "clients", 0, 1, ("Writers and readers", "Авторы и читатели")),
        node("worker", "queue", 1, 0, ("Fan-out queue", "Очередь рассылки"),
             [("depth", DEPTH), ("oldest_ms", AGE)]),
        node("feed", "service", 1, 1, ("Feed API", "Сервис ленты"),
             [("errors", ("Failed opens", "Ошибки открытия")),
              ("partial", ("Partial feeds", "Неполные ленты"))]),
        node("graph", "database", 2, 2, ("Follow graph", "Граф подписок")),
        node("store", "database", 3, 2, ("Post store", "Хранилище постов"),
             [("pending", PENDING), ("store_errors", ("Refused reads", "Отказы в чтении"))]),
        node("shard0", "cache", 2, 0, ("Cache shard A", "Шард кэша A"),
             [("entries", ("Cached posts", "Посты в кэше"))], "shards"),
        node("shard1", "cache", 2, 0, ("Cache shard B", "Шард кэша B"),
             [("entries", ("Cached posts", "Посты в кэше"))], "shards"),
        node("replica", "cache", 3, 0, ("Cache replica", "Реплика кэша"),
             [("entries", ("Cached posts", "Посты в кэше"))]),
    ],
    groups={"shards": ("Feed cache shards", "Шарды кэша ленты")},
    edges=[
        edge("users", "feed", "Feed opens", "Открытия ленты"),
        edge("users", "store", "Publish", "Публикации"),
        edge("users", "graph", "Find followers", "Поиск подписчиков"),
        edge("users", "worker", "Enqueue", "Постановка в очередь"),
        edge("feed", "graph", "Find followed authors", "Поиск авторов ленты"),
        edge("feed", "store", "Read or rebuild", "Чтение или восстановление"),
        *(edge("feed", shard, "Read or fill cache", "Чтение или заполнение кэша") for shard in CACHES),
        *(edge("worker", shard, "Feed writes", "Записи в ленты") for shard in CACHES),
    ],
)

VOCAB = {
    "publish": ("The author publishes a post.", "Автор публикует пост."),
    "stored": ("The new post is stored.", "Пост сохранён."),
    "followers": ("The publisher looks up the author's followers.", "Сервис публикации ищет подписчиков автора."),
    "found": ("The publisher gets the list of followers.", "Сервис публикации получает список подписчиков."),
    "enqueue": ("The publisher queues writes for this post.", "Сервис публикации ставит рассылку поста в очередь."),
    "queued": ("The copy for reader {reader} waits in the queue.", "Копия для читателя {reader} ждёт в очереди."),
    "write": ("The worker adds the post to this follower's cache.", "Воркер добавляет пост в кэш подписчика."),
    "delivered": ("The post reaches the follower's feed after {ms} ms.", "Пост попадает в ленту подписчика через {ms} мс."),
    "late": ("The follower's feed gets the post late, after {ms} ms.", "Пост доходит до ленты с задержкой в {ms} мс.", "bad"),
    "absent": ("This write does not put the post in the follower's feed.", "Эта запись не добавляет пост в ленту подписчика.", "bad"),
    "open": ("The reader opens the feed.", "Читатель открывает ленту."),
    "following": ("The feed service looks up the accounts this reader follows.", "Сервис ленты ищет авторов, на которых подписан читатель."),
    "authors": ("The feed service gets the list of followed authors.", "Сервис ленты получает список авторов."),
    "lookup": ("The feed service looks for cached posts.", "Сервис ленты ищет посты в кэше."),
    "hit": ("The cache returns the stored part of the feed.", "Кэш возвращает сохранённую часть ленты."),
    "miss": ("The cache has no feed for this reader.", "В кэше нет ленты этого читателя.", "warn"),
    "wait": ("The feed service waits for a rebuild slot.", "Сервис ленты ждёт свободного места для восстановления."),
    "shared": ("This open joins a rebuild already in progress.", "Это открытие ждёт уже начатого восстановления."),
    "rebuild": ("The feed service reads the posts needed to rebuild the cache.", "Сервис ленты читает посты для восстановления кэша."),
    "fill": ("The feed service writes the rebuilt feed to the cache.", "Сервис ленты записывает восстановленную ленту в кэш."),
    "filled": ("The cache confirms the write.", "Кэш подтверждает запись."),
    "pull": ("The feed service reads {authors} {authors|author|authors} from the store on open.",
             "При открытии сервис ленты читает из хранилища посты {authors} {authors|автора|авторов|авторов}."),
    "posts": ("The store returns posts to the feed service.", "Хранилище возвращает посты сервису ленты."),
    "check-deletion": ("The feed service checks which posts were deleted.", "Сервис ленты проверяет, какие посты удалены."),
    "checked": ("The store returns the list of deleted posts.", "Хранилище возвращает список удалённых постов."),
    "refused": ("The post store refuses the read because its queue is full.", "Хранилище отклоняет чтение: очередь заполнена.", "bad"),
    "cap": ("The feed service reaches the {wait_ms} ms rebuild limit.",
            "Сервис ленты достигает лимита ожидания восстановления в {wait_ms} мс.", "warn"),
    "opened": ("The reader gets the feed in {ms} ms.", "Читатель получает ленту за {ms} мс."),
    "partial": ("The reader gets only popular posts after {ms} ms.", "Через {ms} мс читатель получает только популярные посты.", "warn"),
    "failed": ("The feed service returns an error after {ms} ms.", "Сервис ленты возвращает ошибку через {ms} мс.", "bad"),
}
VOCAB = {id: {"text": words[:2], **({"tone": words[2]} if len(words) == 3 else {})}
         for id, words in VOCAB.items()}


def metric(key, label, chart=False, better="lower"):
    return dict(key=key, label=label, better=better, chart=chart)


METRICS = [
    metric("depth", DEPTH, True),
    metric("oldest_ms", AGE, True),
    metric("pending", PENDING, True),
    metric("friend_ms", ("Friend's delivery, ms", "Доставка поста друга, мс")),
    metric("many_ms", ("Many popular follows, p99 ms", "Много популярных подписок, p99 мс")),
    metric("healthy_ms", ("Healthy shard opens, p99 ms", "Открытия на исправном шарде, p99 мс")),
    metric("lost_ms", ("Lost shard opens, p99 ms", "Открытия на потерянном шарде, p99 мс")),
    metric("errors", ("Failed opens", "Ошибки открытия")),
    metric("partial", ("Partial opens", "Неполные открытия"), better="none"),
    metric("rebuild_reads", ("Reads for rebuilds", "Чтения для восстановления")),
    metric("replica_entries", ("Replica entries", "Записи в реплике"), better="none"),
]
COMPARE = [
    dict(before="write", after="hybrid", metrics=["friend_ms", "depth", "oldest_ms", "many_ms"]),
    dict(before="loss", after="limit", metrics=["healthy_ms", "lost_ms", "errors", "partial", "rebuild_reads"]),
    dict(before="limit", after="replica", metrics=["healthy_ms", "lost_ms", "partial", "rebuild_reads", "replica_entries"]),
]


def ms(seconds):
    return max(0, round(1000 * seconds))


class Flow:
    def __init__(self, preset, settings):
        self.id = preset
        self.role, self.label = RUNS.get(preset, ("other", (preset, "Другие настройки")))
        self.config = settings | dict(insert_rate=c.INSERT_RATE, read_slots=c.READ_SLOTS,
                                      rebuild_slots=c.REBUILD_SLOTS, rebuild_wait_ms=ms(c.REBUILD_WAIT))
        self.start = None
        self.trigger = None
        self.duration = 14000 if settings["event"] == "delete" else ms(c.DURATION)
        self.samples = []
        self.requests = {}
        self.deliveries = {}
        self.counts = Counter()
        self.open_counts = Counter()
        self.cohorts = [[], []]
        self.final = None

    def elapsed(self, stamp=None):
        return ms((time.monotonic() if stamp is None else stamp) - self.start) if self.start else 0

    def event(self, stamp, type, at, to=None, **fields):
        event = dict(t=self.elapsed(stamp), type=type, at=at, **fields)
        if to:
            event["to"] = to
        return event

    def trace_open(self, kind, serial):
        if kind == "loss":
            # Identical wave and position across recovery presets, including a duplicate.
            wave, position = divmod(serial, 8)
            positions = (0, 5, 6, 7) if wave < 5 else (0, 5)
            if position in positions:
                return f"wave-{wave}-{position}"
        elif kind in ("regular", "delete"):
            loss = self.config["event"] == "loss"
            after = round(c.TRIGGER * (c.LOSS_OPENS if loss else c.OPENS))
            offsets = (0, 1, 2, 3, 7, 13, 17, 21, 27, 33) if loss else range(8)
            if serial in (0, 1, 2) or serial - after in offsets:
                return f"open-{serial}"
        return None

    def opened(self, id, user, kind, started, finished, result, path):
        if result["after"]:
            self.open_counts["errors"] += result["error"]
            self.open_counts["partial"] += result["partial"] and bool(result["posts"])
            self.cohorts[int(user % 4 < 2)].append(result["ms"])
        if not id:
            return
        elapsed = round(result["ms"])
        outcome = "error" if result["error"] else "stale" if result["partial"] else "ok"
        end = {"error": "failed", "stale": "partial", "ok": "opened"}[outcome]
        if kind == "loss" or self.config["event"] == "loss":
            label = (("Lost shard reader", "Читатель на потерянном шарде") if user % 2 == c.LOST_SHARD
                     else ("Healthy shard reader", "Читатель на исправном шарде"))
        else:
            label = (("Many popular follows", "Много популярных подписок") if len(c.followees(user)) > 9
                     else ("One popular follow", "Одна популярная подписка"))
        events = [self.event(started, "open", "users", "feed")]
        for stamp, type, at, to in path:
            event = self.event(stamp, type, at, to)
            if type == "pull":
                event["data"] = {"authors": result["pull"]}
            if type == "cap":
                event["data"] = {"wait_ms": self.config["rebuild_wait_ms"]}
            events.append(event)
        events.append(self.event(finished, end, "feed", "users", end=True, data=dict(ms=elapsed)))
        rank = (2 if outcome != "ok" else 4 if kind == "loss" else 5 if result["after"] else 8)
        summary = {
            "failed": ("Open failed", "Ошибка открытия"),
            "partial": ("Partial feed", "Неполная лента"),
            "opened": ("Feed opened", "Лента открылась"),
        }[end]
        self.requests[id] = dict(id=id, pair=id, label=label, events=events,
                                 rank=rank, outcome=outcome, summary=summary)

    def complete_deliveries(self, paths):
        for post_id, (started, finished, visible) in paths.items():
            delivery = self.deliveries.get(int(post_id))
            if delivery is None:
                continue
            id, user, posted, events = delivery
            if id in self.requests:
                continue
            cache = f"shard{user % 2}"
            elapsed = ms(finished - posted)
            outcome, end = (("dropped", "absent") if not visible else
                            ("late", "late") if elapsed >= LATE_MS else ("ok", "delivered"))
            label = (("Last queued copy of the friend's post", "Последняя копия поста друга в очереди") if id == "friend"
                     else ("Ordinary post before the incident", "Обычный пост до события"))
            summary = {
                "absent": ("Missing from the feed", "Поста нет в ленте"),
                "late": ("Late delivery", "Доставка с задержкой"),
                "delivered": ("Delivered", "Доставлен"),
            }[end]
            events = events + [self.event(started, "write", "worker", cache),
                               self.event(finished, end, cache, end=True, data=dict(ms=elapsed))]
            self.requests[id] = dict(id=id, pair=id, label=label, summary=summary, outcome=outcome,
                                     rank=0 if id == "friend" else 7, events=events)

    def sample(self, work, store, reads, caches):
        t = self.elapsed()
        self.complete_deliveries(work["paths"])
        depth, oldest = work["depth"], round(work["oldest_ordinary"])
        counters = self.counts | Counter(reads["calls"])
        edges = {}
        for e in TOPOLOGY["edges"]:
            id = e["id"]
            if e["from"] == "worker":
                edges[id] = {k: work["writes"].get(f"{e['to']}-{k}", 0) for k in ("out", "back")}
            else:
                edges[id] = {k: counters[f"{id}-{k}"] for k in ("out", "back")}
        nodes = {
            "worker": dict(depth=depth, oldest_ms=oldest,
                           state="bad" if oldest >= LATE_MS else "warn" if depth >= c.INSERT_RATE else "ok"),
            "store": dict(pending=store["pending"], store_errors=store["store_errors"],
                          state="bad" if store["pending"] >= 10 else "warn" if store["pending"] >= 4 else "ok"),
            "feed": dict(errors=self.open_counts["errors"], partial=self.open_counts["partial"]),
        }
        for shard, entries in zip(CACHES, caches):
            state = "idle" if not entries else "ok"
            if self.config["event"] == "loss" and self.trigger and shard == f"shard{c.LOST_SHARD}":
                state = "warn" if entries else "bad"
            nodes[shard] = dict(entries=entries, state=state)
        nodes["replica"]["hits"] = reads["hits"]
        self.samples.append(dict(t=t, nodes=nodes, edges=edges,
                                 series=dict(depth=depth, oldest_ms=oldest, pending=store["pending"])))

    def run(self, result, last, live):
        samples = self.samples
        requests = sorted(self.requests.values(), key=lambda request: (request["rank"], request["events"][0]["t"]))
        friend = self.requests.get("friend")
        shard = result.get("shards", {})
        healthy, lost = shard.get("healthy", {}), shard.get("lost", {})
        baseline = healthy.get("baseline_p99") or 0
        healthy_ms = healthy.get("p99") or 0
        one, many = [sorted(v)[math.ceil(len(v) * .99) - 1] if v else 0 for v in self.cohorts]
        totals = dict(
            depth=max(last.get("peak", 0), max((s["series"]["depth"] for s in samples), default=0)),
            oldest_ms=max((s["series"]["oldest_ms"] for s in samples), default=0),
            pending=max((s["series"]["pending"] for s in samples), default=0),
            friend_ms=friend["events"][-1]["data"]["ms"] if friend else 0,
            celebrity_writes=result.get("celebrity_size") or 0,
            many_ms=round(many), one_ms=round(one), many_ratio=round(many / one, 2) if one else 0,
            healthy_ms=round(healthy_ms), healthy_base_ms=round(baseline),
            healthy_ratio=round(healthy_ms / baseline, 2) if baseline else 0,
            lost_ms=round(lost.get("p99") or 0),
            errors=self.open_counts["errors"], partial=self.open_counts["partial"],
            store_errors=last.get("store_errors", 0), rebuild_reads=last.get("rebuild_reads", 0),
            replica_hits=last.get("replica_hits", 0), replica_entries=last.get("replica_entries", 0),
        )
        now = self.elapsed() if live else self.final or 0
        duration = max(self.duration, now, samples[-1]["t"] if samples else 0)
        run = dict(id=self.id, label=self.label, role=self.role, source="panel", config=self.config,
                   duration=duration, samples=samples, requests=requests, totals=totals)
        if self.trigger is not None:
            label = (("Cache shard A is lost", "Шард кэша A потерян") if self.config["event"] == "loss"
                     else ("The celebrity publishes", "Знаменитость публикует пост") if self.config["event"] in ("post", "delete")
                     else ("Inactive readers return", "Неактивные читатели возвращаются"))
            run["trigger"] = dict(t=self.trigger, label=label)
        if live:
            run.update(live=True, now=now)
        run["causes"] = causes(run)
        return run


def causes(run):
    if "trigger" not in run:
        return []
    trigger = run["trigger"]["t"]
    samples = [s for s in run["samples"] if s["t"] >= trigger]
    totals = run["totals"]
    causes = []

    def show(id, node, tone, title, text, match, score, minimum=850):
        relevant = [s for s in samples if match(s)]
        if not relevant:
            return
        # Keep the first contiguous spell and use its peak as evidence.
        spell = [relevant[0]]
        for s in relevant[1:]:
            if s["t"] - spell[-1]["t"] > 450:
                break
            spell.append(s)
        first = spell[0]["t"]
        last = min(run["duration"], max(spell[-1]["t"], first + minimum))
        if first < last:
            causes.append(dict(id=id, node=node, tone=tone, title=title, text=text,
                               evidence=dict(at=max(spell, key=score)["t"]), **{"from": first, "to": last}))

    series = lambda key: lambda s: s["series"][key]
    if run["id"] == "write":
        show("celebrity-burst", "worker", "bad", ("One post fills the queue", "Один пост заполняет очередь"),
             ("The celebrity post queued {celebrity_writes} {celebrity_writes|copy|copies}.",
              "Пост знаменитости добавил в очередь {celebrity_writes} {celebrity_writes|копию|копии|копий}."),
             lambda s: s["series"]["depth"] >= c.INSERT_RATE * 3, series("depth"))
        show("ordinary-wait", "worker", "bad", ("Ordinary posts wait", "Обычные посты ждут"),
             ("The oldest ordinary post has been pending for {worker.oldest_ms} ms.",
              "Старейший обычный пост ждёт рассылки уже {worker.oldest_ms} мс."),
             lambda s: s["series"]["oldest_ms"] >= LATE_MS, series("oldest_ms"))
    elif run["id"] == "hybrid":
        if 0 < totals["friend_ms"] < LATE_MS and totals["celebrity_writes"] == 0:
            show("celebrity-skips-queue", "worker", "good", ("The queue stays short", "Очередь остаётся короткой"),
                 ("The celebrity creates {celebrity_writes} cache writes and the friend's post arrives in {friend_ms} ms.",
                  "От знаменитости в очередь попадает {celebrity_writes} {celebrity_writes|запись|записи|записей}, а пост друга доходит за {friend_ms} мс."),
                 lambda s: 0 < s["series"]["depth"] < c.INSERT_RATE, series("depth"))
        if totals["one_ms"] and totals["many_ms"] >= 4 * totals["one_ms"]:
            show("read-merge", "store", "warn", ("More work on open", "Больше работы при открытии"),
                 ("Feed-open p99 is {many_ms} ms with many popular follows and {one_ms} ms with one.",
                  "У читателей с множеством популярных подписок p99 открытия равен {many_ms} мс, с одной подпиской — {one_ms} мс."),
                 lambda s: s["series"]["pending"] > 0, series("pending"))
    elif run["id"] == "loss":
        if totals["store_errors"]:
            show("shared-store-fills", "store", "bad", ("Rebuilds crowd the store", "Восстановление перегружает хранилище"),
                 ("The shared store refuses {store_errors} {store_errors|read|reads} during the run.",
                  "Общее хранилище отклоняет {store_errors} {store_errors|чтение|чтения|чтений} за прогон."),
                 lambda s: s["series"]["pending"] >= 10, series("pending"))
        if totals["healthy_ratio"] >= 1.25:
            show("healthy-shard-slows", "shard1", "warn", ("The healthy shard slows too", "Исправный шард тоже замедляется"),
                 ("Even with a cache hit, healthy-shard opens reach {healthy_ms} ms at p99, up from {healthy_base_ms} ms.",
                  "Даже при попадании в исправный кэш p99 открытия растёт с {healthy_base_ms} до {healthy_ms} мс."),
                 lambda s: s["series"]["pending"] >= 4, series("pending"))
    elif run["id"] == "limit" and totals["partial"] > 0 and not totals["store_errors"]:
        partial = lambda s: s["nodes"]["feed"]["partial"] > 0
        show("capped-rebuilds", "store", "good", ("The cap protects the store", "Лимит защищает хранилище"),
             ("With rebuilds capped, the store refuses {store_errors} {store_errors|read|reads}.",
              "При ограничении восстановления хранилище отклоняет {store_errors} {store_errors|чтение|чтения|чтений}."),
             partial, lambda s: -s["t"])
        show("capped-partial", "feed", "bad", ("Some feeds miss friends’ posts", "В некоторых лентах нет постов друзей"),
             ("The wait cap leaves {partial} {partial|open|opens} with just popular posts.",
              "Из-за лимита ожидания {partial} {partial|открытие|открытия|открытий} возвращают только популярные посты."),
             partial, lambda s: -s["t"])
    elif run["id"] == "replica" and totals["replica_hits"] > 0 and not totals["rebuild_reads"]:
        show("replica-serves", "replica", "good", ("The replica serves cached posts", "Реплика отдаёт сохранённые посты"),
             ("The replica handles {replica_hits} cache misses with {rebuild_reads} rebuild reads.",
              "Реплика обслуживает {replica_hits} {replica_hits|промах|промаха|промахов} кэша, а чтений для восстановления — {rebuild_reads}."),
             lambda s: s["nodes"]["replica"]["hits"] > 0, lambda s: -s["t"])
    return causes


def question(id, run, then, metric, op, value, prompt, options, explain, reverse=False, at_start=False):
    choices = [dict(id=key, label=label) for key, label in zip(("correct", "incorrect"), options)]
    if reverse:
        choices.reverse()
    return dict(id=id, run=run["id"], t=0 if at_start else run["trigger"]["t"], prompt=prompt,
                choices=choices, answer="correct", check=dict(run=run["id"], metric=metric, op=op, value=value),
                explain=explain, then=dict(run=then["id"], t=then["trigger"]["t"]))


def supported(check, runs):
    value = runs[check["run"]]["totals"].get(check["metric"])
    return value is not None and OPS[check["op"]](value, check["value"])


def document(runs, source, recorded=None, only=None):
    by_id = {r["id"]: r for r in runs}
    ready = {k: r for k, r in by_id.items() if "trigger" in r}
    questions = []
    finished = {k: r for k, r in ready.items() if not r.get("live")}
    if {"write", "hybrid"} <= finished.keys():
        write, hybrid = finished["write"], finished["hybrid"]
        questions.extend([
            question("friend-waits", write, hybrid, "friend_ms", ">=", LATE_MS,
                     ("What happens to the friend’s post behind the celebrity’s copies?",
                      "Что будет с постом друга в очереди за копиями поста знаменитости?"),
                     [("It waits behind the copies", "Он ждёт за копиями"),
                      ("It gets served first", "Он проходит первым")],
                     ("The friend’s copy arrives after {friend_ms} ms.",
                      "Копия поста друга доходит через {friend_ms} мс.")),
            question("friend-clears", hybrid, write, "friend_ms", "<", LATE_MS,
                     ("What happens to the friend’s delivery when the celebrity moves to the read path?",
                      "Что происходит с доставкой поста друга, когда пост знаменитости переносят на чтение?"),
                     [("The friend’s post arrives sooner", "Пост друга приходит быстрее"),
                      ("The friend’s post still waits behind the celebrity", "Пост друга всё ещё ждёт за постом знаменитости")],
                     ("The friend’s copy now arrives after {friend_ms} ms.",
                      "Теперь копия поста друга доходит через {friend_ms} мс."), reverse=True),
            question("popular-open", hybrid, write, "many_ratio", ">=", 4,
                     ("Who pays more for merging popular posts on open?",
                      "У кого открытие ленты с популярными постами занимает больше времени?"),
                     [("Readers with many popular follows", "У читателей со множеством популярных подписок"),
                      ("Readers with one popular follow", "У читателей с одной популярной подпиской")],
                     ("Open p99 is {many_ms} ms with many popular follows and {one_ms} ms with one.",
                      "У читателей с множеством популярных подписок p99 открытия равен {many_ms} мс, с одной подпиской — {one_ms} мс.")),
        ])
    if {"loss", "limit"} <= finished.keys():
        questions.append(question(
            "healthy-spillover", ready["loss"], ready["limit"], "healthy_ratio", ">=", 1.25,
            ("Can rebuilds slow down a reader on the healthy shard?",
             "Может ли восстановление замедлить читателя на исправном шарде?"),
            [("Yes, reads share the post store", "Да, они пользуются общим хранилищем"),
             ("No, the healthy cache answers on its own", "Нет, исправный кэш справляется сам")],
            ("Healthy-shard open p99 rises from {healthy_base_ms} to {healthy_ms} ms.",
             "На исправном шарде p99 открытия растёт с {healthy_base_ms} до {healthy_ms} мс."), reverse=True))
    if {"limit", "replica"} <= finished.keys():
        questions.append(question(
            "cap-result", ready["limit"], ready["replica"], "partial", ">", 0,
            ("What can a reader get when a rebuild reaches the wait cap?",
             "Что получит читатель, если время ожидания восстановления истечёт?"),
            [("A feed with only popular posts", "Ленту только с популярными постами"),
             ("A complete feed from the lost cache", "Полную ленту из потерянного кэша")],
            ("The cap leaves {partial} {partial|open|opens} with a partial feed.",
             "Из-за лимита {partial} {partial|открытие|открытия|открытий} возвращают неполную ленту.")))
    if {"loss", "replica"} <= finished.keys():
        questions.append(question(
            "replica-rebuild", ready["replica"], ready["loss"], "rebuild_reads", "==", 0,
            ("Does the replica need to rebuild the lost feeds from the store?",
             "Нужно ли реплике восстанавливать потерянные ленты из хранилища?"),
            [("No, the replica already has the cached posts", "Нет, в реплике уже есть сохранённые посты"),
             ("Yes, every cache miss needs a rebuild", "Да, промахи кэша требуют восстановления")],
            ("The replica serves {replica_hits} misses and the store reads {rebuild_reads} posts for rebuilds.",
             "Реплика обслуживает {replica_hits} {replica_hits|промах|промаха|промахов}, а чтений для восстановления — {rebuild_reads}."), at_start=True))
    if source == "panel":
        questions = [q for q in questions if supported(q["check"], finished)]
    story = []
    for step in ("write", "hybrid"):
        if step in ready:
            r = ready[step]
            friend = next((req for req in r["requests"] if req["id"] == "friend"), None)
            if friend:
                story.append(dict(step=step, run=step, t=r["trigger"]["t"], select=friend["id"],
                                  until=min(r["duration"], friend["events"][-1]["t"] + 900)))
    compare = [c for c in COMPARE if c["before"] in by_id and c["after"] in by_id]
    if only is not None:
        runs = [r for r in runs if r["id"] == only]
        questions = [{k: v for k, v in q.items() if k != "then"} for q in questions if q["run"] == only]
        story = [s for s in story if s["run"] == only]
        compare = []
    return dict(schema=1, slug=SLUG, recorded=recorded or date.today().isoformat(), source=source,
                topology=TOPOLOGY, vocab=VOCAB, metrics=METRICS, runs=runs,
                compare=compare, questions=questions, story=story)


def panel_document(live_runs, only=None):
    try:
        recording = json.loads(RECORDING.read_bytes())
    except FileNotFoundError:
        recording = {}
    merged = {r["id"]: r | {"source": "recording"} for r in recording.get("runs", [])}
    merged.update(live_runs)
    return document(list(merged.values()), "panel", recorded=recording.get("recorded"), only=only)
