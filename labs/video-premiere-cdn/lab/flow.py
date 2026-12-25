"""Flow metadata and observation of the CDN's model ticks."""
from collections import Counter
from datetime import date
import json
from pathlib import Path

from lab import config as c


RECORDING = Path(__file__).resolve().parents[1] / "flow" / "flow.json"
TICK_MS = round(c.TICK * 1000)
PREMIERE = c.PREMIERE * TICK_MS
FAILURE = c.EVENT * TICK_MS
DURATION = c.END * TICK_MS
PAIRS = (
    ("cold", "collapse", ["origin", "p99", "stall_share"]),
    ("many-collapse", "many-shield", ["origin", "p99", "stall_share"]),
    ("long", "short", ["dead", "last_stale", "post_event_stall", "normal_dns"]),
)
PRESETS = tuple(run for before, after, _ in PAIRS for run in (before, after))
LABELS = {
    "cold": ["Cold premiere", "Премьера с холодным кэшем"],
    "collapse": ["Shared fetch at each edge", "Общая загрузка на узле"],
    "many-collapse": ["16 edges without a shield", "16 узлов без промежуточного кэша"],
    "many-shield": ["16 edges with a shield", "16 узлов с промежуточным кэшем"],
    "long": ["Long DNS TTL", "Долгий срок действия ответа DNS"],
    "short": ["Short DNS TTL", "Короткий срок действия ответа DNS"],
}
# Each pair uses the same viewer and segment coordinates in both presets.
OPENING = (0, 0)
STALL = (0, 1)
STARTUP_TAIL = (41, 0)
PREMIERE_CASES = (STALL, STARTUP_TAIL, OPENING, (1, 0), (3, 0), (4, 1), (9, 1), (20, 1))
DNS_CASES = ((3, 4), (0, 4), (6, 4), (9, 4), (12, 4), (1, 4), (0, 0), (1, 0))


def gauge(key, en, ru, maximum, style="bar"):
    result = dict(key=key, label=[en, ru], style=style)
    if maximum is not None:
        result["max"] = maximum
    return result


def node(id_, kind, en, ru, col, row, *gauges):
    return dict(id=id_, kind=kind, label=[en, ru], col=col, row=row, gauges=gauges)


def edge(src, dst, en, ru):
    return {"id": f"{src}-{dst}", "from": src, "to": dst, "label": [en, ru]}


TOPOLOGY = dict(nodes=[
    node("player", "clients", "Viewers", "Зрители", 0, 1,
         gauge("buffer", "Example buffer, ms", "Буфер выбранного зрителя, мс", c.BUFFER * TICK_MS),
         gauge("stalled", "Viewers stalled now", "Зрителей на паузе", c.VIEWERS)),
    node("dns", "dns", "DNS resolver", "Резолвер DNS", 0, 0),
    node("edge", "cdn", "Edge caches", "Кэши узлов CDN", 1, 1,
         gauge("hit", "Cache hits in the last second, %", "Попадания в кэш за секунду, %", 100)),
    node("shield", "cache", "Shield cache", "Промежуточ\u00adный кэш", 2, 0,
         gauge("waiting", "Pending edge requests", "Запросов от узлов в ожидании", None, "number")),
    node("origin", "store", "Origin", "Источник", 3, 1,
         gauge("active", "Transfers in flight", "Активные передачи", c.SLOTS, "slots"),
         gauge("queue", "Fetches queued", "Загрузок в очереди", c.QUEUE)),
], edges=[
    edge("player", "dns", "Resolve edge", "Определить адрес узла"),
    edge("player", "edge", "Request media", "Запросить видео"),
    edge("edge", "origin", "Fetch directly", "Загрузить напрямую"),
    edge("edge", "shield", "Fetch through shield", "Загрузить через промежуточный кэш"),
    edge("shield", "origin", "Fetch shared copy", "Загрузить общий экземпляр"),
])
LINKS = {(link["from"], link["to"]): link["id"] for link in TOPOLOGY["edges"]}

VOCAB = {
    "resolve": {"text": ["The player asks DNS for an edge.", "Плеер запрашивает у DNS адрес узла."]},
    "route": {"text": ["DNS returns edge {edge}.", "DNS возвращает адрес узла {edge}."]},
    "segment": {"text": ["The player requests the segment at the cached address for edge {edge}.", "Плеер запрашивает сегмент по сохранённому адресу узла {edge}."]},
    "miss": {"text": ["The cache has no copy or fetch to share.", "В кэше нет копии или общей загрузки."]},
    "hit": {"text": ["The cache serves a copy it already has.", "Кэш отдаёт готовую копию."]},
    "join": {"text": ["The request waits for a fetch already in progress.", "Запрос ждёт окончания уже начатой загрузки."], "tone": "good"},
    "dead": {"text": ["The cached DNS address points to a failed edge.", "Сохранённый адрес DNS указывает на отказавший узел."], "tone": "bad"},
    "fetch": {"text": ["The cache sends a fetch upstream.", "Кэш запрашивает копию выше по цепочке."]},
    "copy": {"text": ["The requested copy travels back.", "Запрошенная копия идёт обратно."], "tone": "good"},
    "reject": {"text": ["The fetch fails and the failure travels back.", "Загрузка не удалась, и ответ об отказе идёт обратно."], "tone": "bad"},
    "stall": {"text": ["The buffer empties before the segment arrives.", "Буфер пустеет до получения сегмента."], "tone": "bad"},
    "buffered": {"text": ["The segment goes into the playback buffer.", "Сегмент поступает в буфер плеера."], "tone": "good"},
    "resumed": {"text": ["The segment arrives and playback resumes.", "Сегмент поступает, и воспроизведение возобновляется."], "tone": "warn"},
    "cutoff": {"text": ["The run ends while the player still needs this segment.", "Прогон заканчивается, а плеер ещё ждёт сегмент."], "tone": "bad"},
}


def metric(key, en, ru, chart=False):
    return dict(key=key, label=[en, ru], better="lower", chart=chart)


METRICS = [
    metric("origin", "Origin fetches", "Запросы к источнику", True),
    metric("p99", "First frame p99, s", "Первый кадр p99, с"),
    metric("stall_share", "Time stalled, %", "Время на паузе, %", True),
    metric("dead", "Requests to the failed edge", "Запросы к отказавшему узлу", True),
    metric("last_stale", "Last stale attempt after failure, s", "Последний запрос после отказа, с"),
    metric("post_event_stall", "Time stalled after failure, %", "Время на паузе после отказа, %"),
    metric("normal_dns", "DNS queries/s before failure", "Запросы DNS/с до отказа"),
]


def question(id_, run, other, t, prompt, right, wrong, metric_, op, value, explain):
    return dict(id=id_, run=run, t=t, prompt=prompt, choices=[
        dict(id="right", label=right), dict(id="wrong", label=wrong),
    ], answer="right", check=dict(run=run, metric=metric_, op=op, value=value),
        explain=explain, then=dict(run=other, t=t))


QUESTIONS = [
    question("cold-queue", "cold", "collapse", PREMIERE,
             ["Do simultaneous misses fill the origin queue?", "Одновременные промахи заполнят очередь источника?"],
             ["Yes, the queue fills", "Да, очередь заполнится"], ["No, space remains", "Нет, останутся места"],
             "queue", ">=", c.QUEUE,
             ["All {queue} queue places fill and the origin rejects {errors} fetches during the run.",
              "Очередь заполняется до {queue}, и за прогон источник отклоняет {errors} запросов."]),
    question("edge-collapse", "collapse", "cold", PREMIERE,
             ["Do the edge nodes share a single origin fetch across all edges?", "Узлы CDN используют одну загрузку на все узлы?"],
             ["Each edge starts its own shared fetch", "У каждого узла своя общая загрузка"],
             ["All edges share the same fetch", "У всех узлов одна общая загрузка"],
             "first_segment", "==", 3,
             ["The origin receives {first_segment} fetches for the opening segment, one from each edge.",
              "За первым сегментом к источнику обращается каждый узел, всего {first_segment} запросов."]),
    question("shield-collapse", "many-shield", "many-collapse", PREMIERE,
             ["Does the shield combine fetches across edges?", "Объединяет ли промежуточный кэш запросы разных узлов?"],
             ["Yes, edges share a fetch", "Да, у узлов общая загрузка"], ["No, each edge fetches separately", "Нет, каждый узел загружает отдельно"],
             "first_segment", "==", 1,
             ["The first segment needs {first_segment} origin fetch and the full run needs {origin}.",
              "Первый сегмент требует {first_segment} запроса к источнику, весь прогон — {origin}."]),
    question("dns-expiry", "short", "long", FAILURE,
             ["Does the shorter DNS TTL stop stale attempts within its TTL?", "Прекратятся ли запросы к отказавшему узлу в пределах короткого срока DNS?"],
             ["Yes, players refresh their routes", "Да, плееры обновят адреса"], ["No, stale routes last longer", "Нет, старые адреса сохранятся дольше"],
             "last_stale", "<=", round(c.TTL["short"] * c.TICK, 1),
             ["The last request to the failed edge comes {last_stale} s after failure.",
              "Последний запрос к отказавшему узлу приходит через {last_stale} с после отказа."]),
]


def diagram_node(name):
    if name == "panel":
        return "player"
    return "edge" if name in c.EDGES else name


def event(t, type_, at, to=None, **data):
    result = dict(t=t, type=type_, at=diagram_node(at))
    if to:
        result["to"] = diagram_node(to)
    if data:
        result["data"] = data
    return result


class FlowRun:
    def __init__(self, preset, settings):
        before = {pair[0] for pair in PAIRS}
        after = {pair[1] for pair in PAIRS}
        self.id = preset or "custom"
        self.role = "before" if preset in before else "after" if preset in after else "other"
        self.cases = DNS_CASES if settings["event"] == "down" else PREMIERE_CASES
        self.focus = self.cases[0][0]
        self.config = settings | {"edges": int(settings["edges"]), "viewer": self.focus + 1,
                                  "tick_ms": TICK_MS, "ttl_ms": c.TTL[settings["ttl"]] * TICK_MS}
        self.paths = {self.trace_id(*case): [] for case in self.cases}
        self.complete = {}
        self.stalled = set()
        self.dns = {}
        self.samples = []
        self.counts = {link: Counter(out=0, back=0) for link in LINKS}
        self.spans = {}
        self.last_dead = None
        self.totals = {}

    @staticmethod
    def trace_id(viewer, segment):
        return f"v{viewer + 1}-s{segment + 1}"

    def player_step(self, t, player, response, request, old_segment, was_stalling):
        viewer = player.number
        old_id = self.trace_id(viewer, old_segment)
        if response and "edge" in response and viewer in self.dns:
            self.dns[viewer].append(event(t, "route", "dns", "panel",
                                          edge=chr(65 + c.EDGES.index(response["edge"]))))
        if player.segment != old_segment and old_id in self.paths:
            outcome = "late" if old_id in self.stalled else "ok"
            self.complete[old_id] = outcome
            self.paths[old_id].append(event(t, "resumed" if outcome == "late" else "buffered", "panel"))
        id_ = self.trace_id(viewer, player.segment)
        if id_ not in self.paths:
            return
        path = self.paths[id_]
        if player.stalling and not was_stalling:
            self.stalled.add(id_)
            path.append(event(t, "stall", "panel"))
        if request is None:
            return
        dst = request["to"]
        if dst == "dns":
            lookup = event(t, "resolve", "panel", "dns")
            if player.key == "manifest":
                self.dns[viewer] = [lookup]
            else:
                path.append(lookup)
                self.dns[viewer] = path
        elif request["key"] != "manifest":
            dns = self.dns.pop(viewer, None)
            if dns and dns is not path:
                path.extend(dns)
                path.sort(key=lambda e: e["t"])
            request["trace"] = id_
            path.append(event(t, "segment", "panel", dst, edge=chr(65 + c.EDGES.index(dst))))

    def packet(self, t, src, message):
        """Count real sends in both directions; a shared fetch has one wire send."""
        dst = message["to"]
        link = diagram_node(src), diagram_node(dst)
        if link in self.counts:
            self.counts[link]["out"] += 1
        elif link[::-1] in self.counts:
            self.counts[link[::-1]]["back"] += 1
        id_ = message.get("trace")
        if id_ is not None and src != "panel":
            type_ = "fetch" if "ok" not in message else "copy" if message["ok"] else "reject"
            self.paths[id_].append(event(t, type_, src, dst))

    def decisions(self, t, name, metrics):
        for id_, decision in metrics.get("traces", ()):
            self.paths[id_].append(event(t, decision, name))

    def observe(self, t, stats, players, edges, point, totals):
        origin, shield = stats["origin"], stats["shield"]
        dead = sum(e["dead"] for e in edges)
        joined = sum(e["joined"] for e in edges)
        if dead:
            self.last_dead = t
            self.spans.pop("route-recovery", None)
        focused = players[self.focus]
        hit = point["hit"]
        nodes = dict(
            player=dict(buffer=focused.buffered * TICK_MS, stalled=sum(p.stalling for p in players),
                        state="bad" if focused.stalling else "ok" if focused.buffered else "idle"),
            edge=dict(hit=hit or 0, joined=joined,
                      state="bad" if dead else "idle" if hit is None else "ok" if hit else "warn"),
            shield=dict(waiting=shield["waiting"], state="ok" if shield["waiting"] else "idle"),
            origin=dict(active=origin["active"], queue=origin["queue"],
                        state="bad" if origin["queue"] >= c.QUEUE else "warn" if origin["queue"] else
                        "ok" if origin["active"] else "idle"),
        )
        self.samples.append(dict(t=t, nodes=nodes, edges={LINKS[key]: dict(counter)
                                                         for key, counter in self.counts.items()},
                                 series=dict(origin=totals.get("origin", 0),
                                             stall_share=totals["stall_share"] or 0, dead=totals["dead"])))
        self.totals = {key: totals[key] for key in ("p99", "stall_share", "queue", "errors", "stalls", "dead",
                                                  "last_stale", "post_event_stall", "normal_dns")}
        self.totals.update(origin=totals.get("origin", 0), first_segment=totals["keys"].get("0:high", 0))
        # Highlight the first measured episode of each cause. Extend it while
        # the condition remains true; sparse stale attempts share one window.
        self.mark("queue-full", t, origin["queue"] >= c.QUEUE)
        self.mark("edge-join", t, joined > 0 and t >= PREMIERE)
        self.mark("edge-fanout", t, origin["queue"] > 0 and t >= PREMIERE)
        self.mark("shield-join", t, shield["joined"] > 0 and t >= PREMIERE)
        self.mark("stale-route", t, dead > 0, sparse=True)
        self.mark("route-recovery", t, self.last_dead is not None and t >= self.last_dead + TICK_MS)

    def mark(self, id_, t, condition, *, sparse=False):
        if condition:
            span = self.spans.setdefault(id_, [t, t])
            if sparse or t <= span[1] + TICK_MS:
                span[1] = t

    def requests(self, live):
        out = []
        for rank, (viewer, segment) in enumerate(self.cases):
            id_ = self.trace_id(viewer, segment)
            path = self.paths[id_]
            if not path:
                continue
            outcome = self.complete.get(id_)
            events = list(path)
            if outcome:
                events[-1] = dict(events[-1], end=True)
            elif not live:
                events.append(dict(event(self.samples[-1]["t"], "cutoff", "panel"), end=True))
            names = {
                0: ["Viewer A", "Зритель A"], 1: ["Viewer B", "Зритель B"],
                3: ["Viewer C", "Зритель C"], 4: ["Viewer D", "Зритель D"],
                6: ["Viewer E", "Зритель E"], 9: ["Viewer F", "Зритель F"],
                12: ["Viewer G", "Зритель G"], 20: ["Viewer H", "Зритель H"],
                41: ["Viewer J", "Зритель J"],
            }
            segments = {0: ["opening segment", "первый сегмент"], 1: ["next segment", "следующий сегмент"],
                        4: ["later segment", "сегмент после начала показа"]}
            label = [f"{name} · {part}" for name, part in zip(names[viewer], segments[segment])]
            summary = {
                "ok": ["Arrives without a stall", "Приходит без остановки"],
                "late": ["Arrives after the buffer empties", "Приходит после опустошения буфера"],
                "timeout": ["Still waiting at the end of the run", "Загрузка не закончилась к концу прогона"],
            }
            out.append(dict(id=id_, pair=id_, rank=rank, label=label, events=events,
                            outcome=outcome or "timeout", summary=summary[outcome or "timeout"] if outcome or not live
                            else ["Segment in progress", "Сегмент в ожидании"]))
        return out

    def document(self, live=False):
        now = self.samples[-1]["t"] if self.samples else 0
        requests = self.requests(live)
        causes = list(self.causes())
        important = {e["t"] + offset for request in requests for e in request["events"]
                     for offset in (-TICK_MS, 0, TICK_MS)}
        for cause in causes:
            important.update((cause["from"], cause["to"], cause["evidence"]["at"]))
        if self.last_dead is not None:
            important.add(self.last_dead)
        samples = [
            s for s in self.samples if s["t"] in important or s["t"] == now
            or abs(s["t"] - PREMIERE) <= 1500
            or self.config["event"] == "down" and abs(s["t"] - FAILURE) <= 1500
            or s["t"] % (300 if s["t"] >= PREMIERE else 500) == 0
        ]
        result = dict(id=self.id, role=self.role, source="panel", config=self.config,
                      label=LABELS.get(self.id, ["Local experiment", "Локальный эксперимент"]),
                      duration=DURATION, trigger=dict(t=PREMIERE, label=["Premiere starts", "Начало премьеры"]),
                      requests=requests, samples=samples, totals=self.totals, causes=causes)
        if live:
            result.update(live=True, now=now)
        return result

    def causes(self):
        entries = {
            "queue-full": ("origin", "bad", ["Origin queue is full", "Очередь источника заполнена"],
                           ["The origin has {origin.active} active transfers and {origin.queue} queued fetches.",
                            "У источника {origin.active} активных передач и {origin.queue} загрузок в очереди."]),
            "edge-join": ("edge", "good", ["Viewers share a fetch", "Зрители делят одну загрузку"],
                          ["{edge.joined} viewer requests join fetches already in progress at the edges.",
                           "Узлы добавляют {edge.joined} запросов зрителей к уже начатым загрузкам."]),
            "edge-fanout": ("origin", "bad", ["Edges fetch separately", "Узлы загружают сегмент по отдельности"],
                            ["Separate edge fetches leave {origin.queue} requests waiting at the origin.",
                             "Из-за отдельных загрузок узлов в очереди источника ждут {origin.queue} запросов."]),
            "shield-join": ("shield", "good", ["Edges share a fetch", "Узлы делят одну загрузку"],
                            ["The shield has {shield.waiting} edge requests waiting for shared fetches.",
                             "В промежуточном кэше {shield.waiting} запросов от узлов ждут общих загрузок."]),
            "stale-route": ("edge", "bad", ["Cached route leads to the failed edge", "Старый адрес ведёт к отказавшему узлу"],
                            ["Players keep using the stale address for {last_stale} s after the edge fails.",
                             "После отказа узла плееры продолжают использовать старый адрес ещё {last_stale} с."]),
            "route-recovery": ("dns", "good", ["Stale requests stop", "Запросы по старому адресу прекратились"],
                               ["The last stale request arrived {last_stale} s after the edge failed.",
                                "Последний запрос по старому адресу поступил через {last_stale} с после отказа узла."]),
        }
        selected = {
            "cold": ["queue-full"], "collapse": ["edge-join"], "many-collapse": ["edge-fanout"],
            "many-shield": ["shield-join"], "long": ["stale-route"], "short": ["route-recovery"],
        }
        for id_ in selected.get(self.id, self.spans):
            if id_ not in self.spans:
                continue
            start, end = self.spans[id_]
            node_, tone, title, caption = entries[id_]
            if id_ == "route-recovery":
                end = min(end, start + 1500)
            yield {"id": id_, "from": start, "to": min(end + TICK_MS, DURATION), "node": node_,
                   "tone": tone, "title": title, "text": caption, "evidence": {"at": start}}


def flow_document(runs, source, recorded=None):
    by_id = {run["id"]: run for run in runs}
    ready = {id_ for id_, run in by_id.items() if not run.get("live")}
    compare = [dict(before=b, after=a, metrics=m) for b, a, m in PAIRS if {b, a} <= ready]
    questions = [q for q in QUESTIONS if {q["run"], q["then"]["run"]} <= ready
                 and by_id[q["check"]["run"]]["totals"].get(q["check"]["metric"]) is not None]
    story = []
    select = FlowRun.trace_id(*STALL)
    for step in ("cold", "collapse"):
        traced = next((r for r in by_id.get(step, {}).get("requests", []) if r["id"] == select), None)
        if traced:
            story.append(dict(step=step, run=step, t=PREMIERE, select=select, until=traced["events"][-1]["t"]))
    return dict(schema=1, slug="video-premiere-cdn", source=source, recorded=recorded or date.today().isoformat(),
                topology=TOPOLOGY, vocab=VOCAB, metrics=METRICS, runs=list(by_id.values()),
                compare=compare, questions=questions, story=story)


def panel_document(panel_runs, run_id):
    recording = json.loads(RECORDING.read_text(encoding="utf-8")) if RECORDING.exists() else {}
    runs = {run["id"]: run for run in recording.get("runs", [])}
    runs.update(panel_runs)
    if run_id is not None:
        runs = {run_id: runs[run_id]} if run_id in runs else {}
    return flow_document(runs.values(), "panel", recording.get("recorded"))
