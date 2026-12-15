"""Flow model for the consistent hashing lab: key lookups traced across a topology change.

The lab itself only computes who owns each of 10,000 keys. This module replays the same ownership
as a stream of lookups on a model clock (milliseconds from the start of the run, independent of how
busy the machine is): 100,000 lookups at 10,000 per second, a fifth node joins at 3,000 ms and the
caches are warm before that. A key that changes owner misses once on its new owner and is cached
there afterwards. A node serves 3,500 lookups a second, the origin 3,000 misses a second; what
arrives above that waits in line, and the lookup is served late.

It is plain Python with no web framework, so the panel (`GET /api/flow`) and the recording
(`record_flow.py`, which reads the panel) share it. Numbers in captions come from the run through
placeholders; the checks below are measured thresholds, never fixed times.
"""
from __future__ import annotations

import datetime
import json
import random
from functools import lru_cache
from pathlib import Path

from .placement import KEY_COUNT, KEYS, REQUEST_COUNT, assignments

SLUG = "consistent-hashing"
RECORDING = Path(__file__).resolve().parents[1] / "flow" / "flow.json"

NODES = 4                     # nodes before the change; one more joins
NEW = NODES                   # index of the node that joins
RATE = 10                     # lookups per model millisecond (10,000 a second)
TICK = 100                    # ms per sample and per load window
PER_TICK = RATE * TICK
TICKS = REQUEST_COUNT // PER_TICK
DURATION = TICKS * TICK
TRIGGER = 3000                # ms, the node joins
TRIGGER_INDEX = TRIGGER * RATE
NODE_CAPACITY = 350           # lookups a node serves per tick
ORIGIN_CAPACITY = 300         # misses the origin serves per tick
ORIGIN_MS = 20                # time to read one value at the origin
SEED = 20261215               # the one key stream every run replays

WARN, BAD = 90, 100           # percent of capacity
MOVED_WARN, MOVED_BAD = 30, 50  # percent of keys that changed owner
RECOVERED = 95                # hit rate that ends the cold phase

# preset id -> algorithm, tokens per node (0: not used), hot share of lookups in percent, role
PRESETS = {
    "modulo": ("modulo", 0, 0, "before"),
    "sparse": ("ring", 1, 0, "before"),
    "ring": ("ring", 128, 0, "after"),
    "hot": ("ring", 128, 40, "other"),
}

ran: set = set()              # presets run in this panel since start


def preset_for(algorithm, nodes, change, replicas, hot_percent):
    """The walkthrough preset a panel request matches, or None for any other setting."""
    if nodes != NODES or change != "add":
        return None
    if algorithm == "modulo":
        return "modulo" if hot_percent == 0 else None
    for preset, (algo, tokens, hot, _) in PRESETS.items():
        if algo == "ring" and tokens == replicas and hot == hot_percent:
            return preset
    return None


@lru_cache(maxsize=1)
def background():
    rng = random.Random(SEED)
    return tuple(rng.randrange(KEY_COUNT) for _ in range(REQUEST_COUNT))


def ceil_div(a, b):
    return -(-a // b)


def pct(value, capacity):
    return round(value * 100 / capacity)


class Model:
    """One run: the key of every lookup, where it went, whether it hit and how long it waited."""

    def __init__(self, preset):
        algorithm, tokens, hot, _ = PRESETS[preset]
        replicas = tokens or 1
        self.preset = preset
        self.hot = hot
        self.before = assignments(KEYS, range(NODES), algorithm, replicas)
        self.after = assignments(KEYS, range(NODES + 1), algorithm, replicas)
        self.moved = [b != a for b, a in zip(self.before, self.after)]
        keys = list(background())
        self.hot_at = set()
        if hot:
            for i in range(REQUEST_COUNT):
                if (i + 1) * hot // 100 > i * hot // 100:
                    keys[i] = 0
                    self.hot_at.add(i)
        self.keys = keys
        self.node = [0] * REQUEST_COUNT
        self.hit = [True] * REQUEST_COUNT
        self.nwait = [0] * REQUEST_COUNT
        self.owait = [0] * REQUEST_COUNT
        self.arrivals = [[0] * (NODES + 1) for _ in range(TICKS)]
        self.fetches = [[0] * (NODES + 1) for _ in range(TICKS)]
        self.hits = [0] * TICKS
        self.origin_in = [0] * TICKS
        self.late_in = [0] * TICKS
        seen = bytearray(KEY_COUNT)
        for i, key in enumerate(keys):
            tick = i // PER_TICK
            cold = i >= TRIGGER_INDEX
            node = self.after[key] if cold else self.before[key]
            self.node[i] = node
            order = self.arrivals[tick][node]
            self.arrivals[tick][node] = order + 1
            wait = 0 if order < NODE_CAPACITY else ceil_div((order - NODE_CAPACITY + 1) * TICK, NODE_CAPACITY)
            miss = cold and self.moved[key] and not seen[key]
            late = wait > 0
            if miss:
                seen[key] = 1
                self.hit[i] = False
                order = self.origin_in[tick]
                self.origin_in[tick] = order + 1
                self.fetches[tick][node] += 1
                if order >= ORIGIN_CAPACITY:
                    self.owait[i] = ceil_div((order - ORIGIN_CAPACITY + 1) * TICK, ORIGIN_CAPACITY)
                    late = True
            else:
                self.hits[tick] += 1
            self.nwait[i] = wait
            if late:
                self.late_in[tick] += 1

    def late(self, i):
        return self.nwait[i] > 0 or self.owait[i] > 0


@lru_cache(maxsize=None)
def model(preset):
    return Model(preset)


# ----------------------------------------------------------------------------- topology and texts

def node_id(index):
    return f"n{index + 1}"


def node_gauges():
    return [
        {"key": "keys", "label": ["Share of keys, %", "Доля ключей, %"], "max": 60, "style": "bar"},
        {"key": "load", "label": ["Load, % of capacity", "Нагрузка, % ёмкости"], "max": 200, "style": "bar"},
    ]


def topology():
    nodes = [
        {"id": "clients", "kind": "clients", "label": ["Clients", "Клиенты"], "col": 0, "row": 0},
        {"id": "router", "kind": "gateway", "label": ["Router", "Роутер"], "col": 1, "row": 0,
         "gauges": [{"key": "moved", "label": ["Keys moved, %", "Ключи, сменившие узел, %"], "max": 100, "style": "bar"}]},
    ]
    for index in range(NODES + 1):
        nodes.append({"id": node_id(index), "kind": "cache", "label": [f"Node N{index + 1}", f"Узел N{index + 1}"],
                      "col": 2, "row": 0, "group": "nodes", "gauges": node_gauges()})
    nodes.append({"id": "origin", "kind": "database", "label": ["Origin", "Источник данных"], "col": 3, "row": 0,
                  "gauges": [{"key": "load", "label": ["Misses, % of capacity", "Промахи, % ёмкости"], "max": 300, "style": "bar"}]})
    edges = [{"id": "lookups", "from": "clients", "to": "router", "label": ["Lookups", "Запросы"]}]
    for index in range(NODES + 1):
        edges.append({"id": f"router-{node_id(index)}", "from": "router", "to": node_id(index)})
    for index in range(NODES + 1):
        edges.append({"id": f"{node_id(index)}-origin", "from": node_id(index), "to": "origin",
                      **({"label": ["Misses", "Промахи"]} if index == 0 else {})})
    return {"nodes": nodes, "edges": edges,
            "groups": {"nodes": ["Cache nodes", "Узлы кэша"]}}


VOCAB = {
    "send": {"text": ["A client asks for one key.", "Клиент запрашивает один ключ."]},
    "route": {"text": ["The router hashes the key and picks node N{node}.", "Роутер хеширует ключ и выбирает узел N{node}."]},
    "queue": {"text": ["Node N{node} is over capacity, so the lookup waits {wait} ms.",
                       "Узел N{node} перегружен, запрос ждёт {wait} мс."], "tone": "warn"},
    "hit": {"text": ["N{node} has the key in its cache.", "В кэше N{node} ключ есть."], "tone": "good"},
    "miss": {"text": ["N{node} has no copy of this key yet.", "У N{node} пока нет копии этого ключа."], "tone": "bad"},
    "fetch": {"text": ["N{node} asks the origin for the value.", "N{node} просит значение у источника."]},
    "queue-origin": {"text": ["The origin is over capacity, so the fetch waits {wait} ms.",
                              "Источник перегружен, запрос ждёт {wait} мс."], "tone": "warn"},
    "fetched": {"text": ["The origin returns the value and N{node} keeps a copy.",
                         "Источник возвращает значение, и N{node} сохраняет копию."]},
    "reply": {"text": ["N{node} answers the router.", "N{node} отвечает роутеру."]},
    "ok": {"text": ["The client gets the value after {total} ms.", "Клиент получает значение через {total} мс."], "tone": "good"},
    "late": {"text": ["The client gets the value after {total} ms, late.", "Клиент получает значение через {total} мс, с опозданием."],
             "tone": "bad"},
}

METRICS = [
    {"key": "hit_rate", "label": ["Cache hit rate, %", "Попадания в кэш, %"], "better": "higher", "chart": True, "max": 100},
    {"key": "moved", "label": ["Keys moved, %", "Ключи, сменившие узел, %"], "better": "lower", "chart": True, "max": 100},
    {"key": "busiest", "label": ["Busiest node, % of capacity", "Самый занятый узел, % ёмкости"], "better": "lower",
     "chart": True, "max": 200},
    {"key": "origin", "label": ["Origin load, % of capacity", "Нагрузка на источник, % ёмкости"], "better": "lower",
     "chart": True, "max": 300},
    {"key": "old_to_old", "label": ["Keys moved between old nodes", "Ключи, перешедшие между старыми узлами"], "better": "lower"},
    {"key": "hit_low", "label": ["Lowest hit rate after the change, %", "Худшие попадания в кэш после изменения, %"],
     "better": "higher"},
    {"key": "cold_ms", "label": ["Time until the hit rate recovers, ms", "Время до восстановления попаданий, мс"],
     "better": "lower"},
    {"key": "misses", "label": ["Cold misses after the change", "Холодные промахи после изменения"], "better": "lower"},
    {"key": "origin_peak", "label": ["Origin peak, % of capacity", "Пик нагрузки на источник, % ёмкости"], "better": "lower"},
    {"key": "max_keys", "label": ["Largest share of keys, %", "Наибольшая доля ключей, %"], "better": "lower"},
    {"key": "busiest_peak", "label": ["Busiest node peak, % of capacity", "Пик самого занятого узла, % ёмкости"],
     "better": "lower"},
    {"key": "late", "label": ["Lookups served late", "Запросы с опозданием"], "better": "lower"},
]

COMPARE = [
    {"before": "modulo", "after": "ring", "metrics": ["moved", "old_to_old", "hit_low", "cold_ms", "origin_peak"]},
    {"before": "sparse", "after": "ring", "metrics": ["max_keys", "busiest_peak", "late"]},
]


def questions(picks):
    return [
        {"id": "modulo-keeps", "run": "modulo", "t": TRIGGER,
         "prompt": ["A new node joins. With hash mod N, how many of the {keys} keys keep their owner?",
                    "К кластеру добавляют узел. Сколько из {keys} ключей сохранят владельца при остатке от деления?"],
         "choices": [{"id": "most", "label": ["Most of them", "Большинство"]},
                     {"id": "few", "label": ["Only about one in five", "Только каждый пятый"]}],
         "answer": "few",
         "check": {"run": "modulo", "metric": "moved", "op": ">=", "value": 70},
         "explain": ["{moved}% of the keys changed owner, and {old_to_old} of them moved between old nodes.",
                     "{moved}% ключей сменили владельца, {old_to_old} из них перешли между старыми узлами."],
         "then": {"run": "ring", "t": TRIGGER}},
        {"id": "modulo-origin", "run": "modulo", "t": TRIGGER + TICK,
         "prompt": ["Most keys now sit on a node with no copy. Can the origin keep up with the misses?",
                    "У большинства ключей на новом узле нет копии. Справится ли источник с промахами?"],
         "choices": [{"id": "yes", "label": ["Yes, it has spare capacity", "Да, у него есть запас"]},
                     {"id": "no", "label": ["No, the misses exceed its capacity", "Нет, промахов больше, чем он выдержит"]}],
         "answer": "no",
         "check": {"run": "modulo", "metric": "origin_peak", "op": ">", "value": 100},
         "explain": ["The misses reach the origin at {origin_peak}% of its capacity, and the hit rate drops to {hit_low}%.",
                     "Промахи доходят до источника на уровне {origin_peak}% его ёмкости, попадания в кэш падают до {hit_low}%."],
         "then": {"run": "ring", "t": TRIGGER + TICK}},
        {"id": "ring-old-to-old", "run": "ring", "t": TRIGGER,
         "prompt": ["A new node joins the ring. Can a key move from one old node to another old node?",
                    "К кольцу добавляют узел. Может ли ключ перейти от одного старого узла к другому?"],
         "choices": [{"id": "yes", "label": ["Yes, any key may move", "Да, любой ключ может переехать"]},
                     {"id": "no", "label": ["No, keys only go to the new node", "Нет, ключи уходят только на новый узел"]}],
         "answer": "no",
         "check": {"run": "ring", "metric": "old_to_old", "op": "==", "value": 0},
         "explain": ["All {moved_keys} moved keys went to the new node, and none moved between old nodes.",
                     "Все {moved_keys} перенесённых ключей ушли на новый узел, между старыми узлами не перешёл ни один."],
         "then": {"run": "modulo", "t": TRIGGER}},
        {"id": "sparse-share", "run": "sparse", "t": TRIGGER,
         "prompt": ["Each node has one token on the ring. Will the {keys} keys be shared evenly?",
                    "У каждого узла один токен на кольце. Поделятся ли {keys} ключей поровну?"],
         "choices": [{"id": "even", "label": ["Yes, about evenly", "Да, примерно поровну"]},
                     {"id": "uneven", "label": ["No, one node gets far more", "Нет, одному узлу достанется намного больше"]}],
         "answer": "uneven",
         "check": {"run": "sparse", "metric": "max_keys", "op": ">=", "value": 30},
         "explain": ["N{big} holds {max_keys}% of the keys, against an even {even_keys}%.",
                     "N{big} хранит {max_keys}% ключей при ровной доле {even_keys}%."],
         "then": {"run": "ring", "t": TRIGGER}},
        {"id": "hot-load", "run": "hot", "t": 1000,
         "prompt": ["The keys are shared evenly, but {hot_percent}% of the lookups ask for one key. Will the load be even?",
                    "Ключи поделены поровну, но {hot_percent}% запросов идут за одним ключом. Будет ли нагрузка ровной?"],
         "choices": [{"id": "even", "label": ["Yes, the ring balances it", "Да, кольцо её выровняет"]},
                     {"id": "skewed", "label": ["No, one node takes the hot key", "Нет, горячий ключ достаётся одному узлу"]}],
         "answer": "skewed",
         "check": {"run": "hot", "metric": "busiest_traffic", "op": ">=", "value": 40},
         "explain": ["N{busiest_node} holds {busiest_keys}% of the keys but gets {busiest_traffic}% of the lookups.",
                     "N{busiest_node} хранит {busiest_keys}% ключей, а получает {busiest_traffic}% запросов."],
         "then": {"run": "ring", "t": 1000}},
    ]


def story(picks):
    return [
        {"step": "modulo", "run": "modulo", "t": TRIGGER - 200, "until": TRIGGER + 2400, "select": str(picks["wasted"][0])},
        {"step": "sparse", "run": "sparse", "t": TRIGGER - 200, "until": TRIGGER + 1500, "select": str(picks["crowded"])},
        {"step": "ring", "run": "ring", "t": TRIGGER - 200, "until": TRIGGER + 2400, "select": str(picks["wasted"][0])},
        {"step": "hot", "run": "hot", "t": TRIGGER - 200, "until": TRIGGER + 1500, "select": str(picks["hot_key"])},
    ]


# ----------------------------------------------------------------------------- traced lookups

@lru_cache(maxsize=1)
def picks():
    """Which lookups to trace. The stream is the same in every run, so the same index is the same
    key at the same moment: that is what pairs a request with its twin in the other run."""
    modulo, sparse, ring, hot = (model(p) for p in ("modulo", "sparse", "ring", "hot"))
    big = max(range(NODES + 1), key=lambda n: sum(1 for o in sparse.after if o == n))
    hot_node = hot.after[0]

    used = set()

    def first(test, skip=()):
        for i in range(TRIGGER_INDEX, REQUEST_COUNT):
            if i not in used and i not in skip and test(i):
                used.add(i)
                return i
        raise RuntimeError("no lookup matches")

    def plain(i):
        return hot.keys[i] == ring.keys[i]            # not replaced by the hot key

    def unmoved(i):
        key = ring.keys[i]
        return not (modulo.moved[key] or sparse.moved[key] or ring.moved[key])

    wasted1 = first(lambda i: plain(i) and modulo.moved[ring.keys[i]] and modulo.after[ring.keys[i]] != NEW
                    and not ring.moved[ring.keys[i]] and not sparse.moved[ring.keys[i]]
                    and not modulo.hit[i] and modulo.owait[i] >= 30 and not ring.late(i))
    wasted2 = first(lambda i: plain(i) and modulo.moved[ring.keys[i]] and modulo.after[ring.keys[i]] != NEW
                    and not ring.moved[ring.keys[i]] and not sparse.moved[ring.keys[i]]
                    and not modulo.hit[i] and not modulo.late(i) and not ring.late(i)
                    and modulo.node[i] != modulo.node[wasted1], skip={wasted1})
    to_new = first(lambda i: plain(i) and modulo.after[ring.keys[i]] == NEW and ring.after[ring.keys[i]] == NEW
                   and not modulo.hit[i] and not ring.hit[i] and modulo.owait[i] >= 30 and not ring.late(i))
    stays1 = first(lambda i: plain(i) and unmoved(i) and not any(m.late(i) for m in (modulo, sparse, ring, hot))
                   and sparse.node[i] != big)
    stays2 = first(lambda i: plain(i) and unmoved(i) and not any(m.late(i) for m in (modulo, sparse, ring, hot))
                   and sparse.node[i] != big and ring.node[i] != ring.node[stays1], skip={stays1})
    crowded = first(lambda i: plain(i) and unmoved(i) and sparse.node[i] == big and sparse.nwait[i] >= 30
                    and not ring.late(i) and not modulo.late(i))
    sparse_new = first(lambda i: plain(i) and sparse.moved[ring.keys[i]] and not sparse.hit[i]
                       and not ring.moved[ring.keys[i]] and not ring.late(i))
    key0_ring = first(lambda i: ring.keys[i] == 0)
    hot_key = first(lambda i: i in hot.hot_at and hot.nwait[i] >= 25)
    victims = []
    for _ in range(2):
        victims.append(first(lambda i: plain(i) and ring.hit[i] and not ring.late(i) and hot.node[i] == hot_node
                             and hot.nwait[i] >= 25 and hot.keys[i] != 0, skip=set(victims)))
    quiet = first(lambda i: plain(i) and ring.hit[i] and hot.node[i] != hot_node and not hot.late(i) and not ring.late(i))
    return {"wasted": [wasted1, wasted2], "to_new": to_new, "stays": [stays1, stays2], "crowded": crowded,
            "sparse_new": sparse_new, "key0": key0_ring, "hot_key": hot_key, "victims": victims, "quiet": quiet,
            "big": big, "hot_node": hot_node}


def event(t, kind, at, to=None, **data):
    e = {"t": t, "type": kind, "at": at}
    if to:
        e["to"] = to
    if data:
        e["data"] = data
    return e


def lookup_events(m, i):
    node = node_id(m.node[i])
    number = m.node[i] + 1
    t = i // RATE
    events = [event(t, "send", "clients", "router"),
              event(t + 1, "route", "router", node, node=number)]
    t += 1
    if m.nwait[i]:
        events.append(event(t, "queue", node, node=number, wait=m.nwait[i]))
        t += m.nwait[i]
    if m.hit[i]:
        events.append(event(t + 1, "hit", node, node=number))
        t += 1
    else:
        events.append(event(t + 1, "miss", node, node=number))
        events.append(event(t + 2, "fetch", node, "origin", node=number))
        t += 2
        if m.owait[i]:
            events.append(event(t, "queue-origin", "origin", wait=m.owait[i]))
            t += m.owait[i]
        t += ORIGIN_MS
        events.append(event(t, "fetched", "origin", node, node=number))
    events.append(event(t + 1, "reply", node, "router", node=number))
    start = i // RATE
    late = m.late(i)
    end = event(t + 2, "late" if late else "ok", "router", "clients", total=t + 2 - start)
    end["end"] = True
    events.append(end)
    return events, late, t + 2 - start


def summarize(m, i, total, late):
    n = m.node[i] + 1
    if m.hit[i]:
        if late:
            return [f"Cache hit on N{n}, but it waited {m.nwait[i]} ms in line", f"Попадание в кэш N{n}, но запрос ждал в очереди {m.nwait[i]} мс"]
        return [f"Cache hit on N{n}, {total} ms", f"Попадание в кэш N{n}, {total} мс"]
    if late:
        return [f"Miss on N{n}: the busy origin answered after {total} ms", f"Промах на N{n}: загруженный источник ответил через {total} мс"]
    return [f"Miss on N{n}: the origin answered after {total} ms", f"Промах на N{n}: источник ответил через {total} мс"]


LABELS = {
    "wasted": ("Key {k}: modulo moves it between old nodes", "Ключ {k}: остаток переносит его между старыми узлами"),
    "to_new": ("Key {k}: moves to the new node", "Ключ {k}: переезжает на новый узел"),
    "stays": ("Key {k}: stays where it was", "Ключ {k}: остаётся на месте"),
    "crowded": ("Key {k}: owned by the node with the most keys", "Ключ {k}: принадлежит узлу с наибольшим числом ключей"),
    "sparse_new": ("Key {k}: the new node takes it on the one-token ring", "Ключ {k}: новый узел забирает его на кольце с одним токеном"),
    "key0": ("Key 0 (the hot key of the last experiment)", "Ключ 0 (горячий ключ последнего опыта)"),
    "hot_key": ("Key 0, the hot key", "Ключ 0, горячий ключ"),
    "victim": ("Key {k}: shares a node with the hot key", "Ключ {k}: на одном узле с горячим ключом"),
    "quiet": ("Key {k}: on a quiet node", "Ключ {k}: на спокойном узле"),
}


def requests_for(m, plan):
    """plan: list of (role, lookup index). Rank 0 is the most instructive."""
    out = []
    for role, i in plan:
        events, late, total = lookup_events(m, i)
        key = m.keys[i]
        en, ru = LABELS[role]
        out.append({
            "id": str(i), "pair": f"k{key}",
            "label": [en.format(k=key), ru.format(k=key)],
            "outcome": "late" if late else "ok",
            "summary": summarize(m, i, total, late),
            "rank": 0 if late else (1 if not m.hit[i] else 2),
            "events": events,
        })
    out.sort(key=lambda r: (r["rank"], int(r["id"])))
    for rank, request in enumerate(out):
        request["rank"] = rank
    return out


def plan_for(preset):
    p = picks()
    base = [("wasted", p["wasted"][0]), ("wasted", p["wasted"][1]), ("to_new", p["to_new"]),
            ("stays", p["stays"][0]), ("stays", p["stays"][1]), ("crowded", p["crowded"]),
            ("sparse_new", p["sparse_new"]), ("key0", p["key0"])]
    if preset == "ring":
        base += [("victim", p["victims"][0]), ("victim", p["victims"][1]), ("quiet", p["quiet"])]
    if preset == "hot":
        return [("hot_key", p["hot_key"]), ("victim", p["victims"][0]), ("victim", p["victims"][1]), ("quiet", p["quiet"]),
                ("wasted", p["wasted"][0]), ("to_new", p["to_new"]), ("stays", p["stays"][0])]
    return base


# ----------------------------------------------------------------------------- one run

def state_of(percent):
    return "bad" if percent > BAD else "warn" if percent >= WARN else "ok"


def build_run(preset, source):
    m = model(preset)
    algorithm, tokens, hot, role = PRESETS[preset]
    # ownership before and after, as shares of the keys
    share_before = [sum(1 for o in m.before if o == n) * 100 / KEY_COUNT for n in range(NODES + 1)]
    share_after = [sum(1 for o in m.after if o == n) * 100 / KEY_COUNT for n in range(NODES + 1)]
    moved_keys = sum(m.moved)
    old_to_old = sum(1 for key in range(KEY_COUNT) if m.moved[key] and m.after[key] != NEW)
    donors = len({m.before[key] for key in range(KEY_COUNT) if m.moved[key] and m.after[key] == NEW})
    donor = next((m.before[key] + 1 for key in range(KEY_COUNT) if m.moved[key] and m.after[key] == NEW), 0) if donors == 1 else 0
    moved = round(moved_keys * 100 / KEY_COUNT, 1)
    big = max(range(NODES + 1), key=lambda n: share_after[n])

    load = [[pct(m.arrivals[k][n], NODE_CAPACITY) for n in range(NODES + 1)] for k in range(TICKS)]
    origin = [pct(m.origin_in[k], ORIGIN_CAPACITY) for k in range(TICKS)]
    hit_rate = [round(m.hits[k] * 100 / PER_TICK, 1) for k in range(TICKS)]
    busiest = [max(row) for row in load]

    first_cold = TRIGGER // TICK
    cold_ms = 0
    for k in range(first_cold, TICKS):
        if hit_rate[k] >= RECOVERED:
            cold_ms = (k + 1) * TICK - TRIGGER if k > first_cold else 0
            break
    after_lookups = [sum(m.arrivals[k][n] for k in range(first_cold, TICKS)) for n in range(NODES + 1)]
    total_after = sum(after_lookups)
    busiest_node = max(range(NODES + 1), key=lambda n: after_lookups[n])
    totals = {
        "keys": KEY_COUNT, "nodes": NODES, "nodes_after": NODES + 1, "tokens": tokens, "hot_percent": hot,
        "lookups": REQUEST_COUNT, "even_keys": round(100 / (NODES + 1)),
        "moved_keys": moved_keys, "moved": moved, "old_to_old": old_to_old, "donors": donors, "donor": donor,
        "max_keys": round(share_after[big], 1), "big": big + 1,
        "hit_low": min(hit_rate[first_cold:]), "cold_ms": cold_ms,
        "misses": sum(m.origin_in), "origin_peak": max(origin), "busiest_peak": max(busiest),
        "late": sum(m.late_in),
        "busiest_node": busiest_node + 1, "busiest_keys": round(share_after[busiest_node], 1),
        "busiest_traffic": round(after_lookups[busiest_node] * 100 / total_after, 1),
    }

    samples = []
    routed = [0] * (NODES + 1)
    fetched = [0] * (NODES + 1)
    cumulative = 0
    for k in range(-1, TICKS):
        t = (k + 1) * TICK
        changed = t >= TRIGGER
        shares = share_after if changed else share_before
        if k >= 0:
            cumulative += PER_TICK
            for n in range(NODES + 1):
                routed[n] += m.arrivals[k][n]
                fetched[n] += m.fetches[k][n]
        row_load = load[k] if k >= 0 else [0] * (NODES + 1)
        o = origin[k] if k >= 0 else 0
        nodes = {"clients": {"state": "ok"},
                 "router": {"moved": moved if changed else 0,
                            "state": "bad" if changed and moved >= MOVED_BAD else "warn" if changed and moved >= MOVED_WARN else "ok"},
                 "origin": {"load": o, "state": "idle" if o == 0 else state_of(o)}}
        edges = {"lookups": {"out": cumulative, "back": cumulative, "state": "ok" if k >= 0 else "idle"}}
        for n in range(NODES + 1):
            member = shares[n] > 0
            node_state = "idle" if not member else state_of(row_load[n])
            nodes[node_id(n)] = {"keys": round(shares[n], 1), "load": row_load[n], "state": node_state}
            edges[f"router-{node_id(n)}"] = {"out": routed[n], "back": routed[n], "state": node_state}
            fetch_now = m.fetches[k][n] if k >= 0 else 0
            edges[f"{node_id(n)}-origin"] = {"out": fetched[n], "back": fetched[n],
                                              "state": state_of(o) if fetch_now else "idle"}
        series = {"hit_rate": hit_rate[k] if k >= 0 else 100.0, "moved": moved if changed else 0,
                  "busiest": busiest[k] if k >= 0 else 0, "origin": o}
        samples.append({"t": t, "nodes": nodes, "edges": edges, "series": series})

    return {
        "id": preset, "source": source, "role": role,
        "label": RUN_LABELS[preset],
        "config": {"algorithm": algorithm, "tokens_per_node": tokens, "hot_percent": hot, "nodes": NODES,
                   "nodes_after": NODES + 1, "keys": KEY_COUNT, "lookups_per_second": RATE * 1000,
                   "node_capacity_per_second": NODE_CAPACITY * 1000 // TICK,
                   "origin_capacity_per_second": ORIGIN_CAPACITY * 1000 // TICK, "warm_caches": True},
        "duration": DURATION,
        "trigger": {"t": TRIGGER, "label": ["A fifth node joins", "Добавляют пятый узел"]},
        "samples": samples,
        "requests": requests_for(m, plan_for(preset)),
        "causes": find_causes(role, totals, load, origin),
        "totals": totals,
    }


RUN_LABELS = {
    "modulo": ["Modulo", "Остаток от деления"],
    "sparse": ["One token per node", "Один токен на узел"],
    "ring": ["128 tokens per node", "128 токенов на узел"],
    "hot": ["Hot key", "Горячий ключ"],
}


def cause(cid, kind, target, start, end, tone, title, text, series, at):
    c = {"id": cid, "from": start, "to": end, "tone": tone, "title": title, "text": text,
         "evidence": {"series": series, "at": at}}
    c[kind] = target
    return c


def spans(values, test):
    """First and last tick where `test` holds, plus the tick of the largest value."""
    ticks = [k for k, v in enumerate(values) if test(v)]
    if not ticks:
        return None
    peak = max(ticks, key=lambda k: values[k])
    return ticks[0], ticks[-1], peak


def find_causes(role, totals, load, origin):
    """Every cause here comes from a measured threshold; the windows are where the data crosses it."""
    found = []
    t = totals
    if t["moved"] >= MOVED_BAD:
        end = min(DURATION, TRIGGER + max(t["cold_ms"], 3 * TICK))
        found.append(cause(
            "reshuffled", "node", "router", TRIGGER, end, "bad",
            ["Most keys change owner", "Большинство ключей меняет владельца"],
            ["{moved_keys} of {keys} keys get a new owner, and {old_to_old} of them move between old nodes.",
             "{moved_keys} из {keys} ключей получают нового владельца, {old_to_old} из них переходят между старыми узлами."],
            "moved", TRIGGER + TICK))
    window = spans(origin, lambda v: v > BAD)
    if window:
        first, last, peak = window
        found.append(cause(
            "origin-flooded", "node", "origin", first * TICK, (last + 1) * TICK, "bad",
            ["Misses flood the origin", "Промахи заваливают источник"],
            ["Cold misses reach the origin at {origin}% of its capacity, so the fetches wait.",
             "Холодные промахи доходят до источника на уровне {origin}% его ёмкости, запросы ждут."],
            "origin", (peak + 1) * TICK))
    overloaded = [(sum(1 for k in range(TICKS) if load[k][n] > BAD), n) for n in range(NODES + 1)]
    count, n = max(overloaded)
    if count >= 5:
        first, last, peak = spans([row[n] for row in load], lambda v: v > BAD)
        key = node_id(n)
        if t["hot_percent"]:
            found.append(cause(
                "hot-key", "node", key, first * TICK, (last + 1) * TICK, "bad",
                ["One key overloads a node", "Один ключ перегружает узел"],
                ["{hot_percent}% of the lookups ask for one key, so N{busiest_node} runs at {@.load}% of its capacity "
                 "while it holds only {@.keys}% of the keys.".replace("@", key),
                 "{hot_percent}% запросов идут за одним ключом, поэтому N{busiest_node} работает на {@.load}% ёмкости, "
                 "хотя хранит только {@.keys}% ключей.".replace("@", key)],
                "busiest", (peak + 1) * TICK))
        else:
            found.append(cause(
                "crowded-node", "node", key, first * TICK, (last + 1) * TICK, "bad",
                ["One node holds too many keys", "Один узел хранит слишком много ключей"],
                ["N{big} holds {@.keys}% of the keys and runs at {@.load}% of its capacity, so its lookups wait.".replace("@", key),
                 "N{big} хранит {@.keys}% ключей и работает на {@.load}% ёмкости, поэтому его запросы ждут.".replace("@", key)],
                "busiest", (peak + 1) * TICK))
    if t["donors"] == 1 and t["moved_keys"]:
        found.append(cause(
            "one-donor", "node", node_id(t["donor"] - 1), TRIGGER, TRIGGER + 10 * TICK, "warn",
            ["One old node gives up keys", "Ключи отдаёт один старый узел"],
            ["Only N{donor} loses keys: {moved_keys} move to the new node and the other old nodes keep all of theirs.",
             "Ключи теряет только N{donor}: {moved_keys} уходят на новый узел, остальные старые узлы сохраняют все свои."],
            "moved", TRIGGER + TICK))
    if t["moved_keys"] and t["moved"] < MOVED_WARN and t["old_to_old"] == 0 and role == "after":
        found.append(cause(
            "few-moved", "node", "router", TRIGGER, TRIGGER + max(t["cold_ms"], 3 * TICK), "good",
            ["Only the new node's share moves", "Переезжает только доля нового узла"],
            ["Only {moved}% of the keys move, and all of them go to the new node.",
             "Переезжают только {moved}% ключей, и все они уходят на новый узел."],
            "moved", TRIGGER + TICK))
    if role == "after" and 50 <= t["origin_peak"] <= BAD:
        cold_end = TRIGGER + max(t["cold_ms"], 3 * TICK)
        found.append(cause(
            "origin-holds", "node", "origin", TRIGGER, min(DURATION, cold_end), "good",
            ["The origin absorbs the misses", "Источник справляется с промахами"],
            ["The cold misses peak at {origin_peak}% of the origin's capacity.",
             "Холодные промахи достигают {origin_peak}% ёмкости источника."],
            "origin", (max(range(TRIGGER // TICK, TICKS), key=lambda k: origin[k]) + 1) * TICK))
    if role == "after" and t["busiest_peak"] <= BAD and t["max_keys"] <= 1.35 * t["even_keys"]:
        key = node_id(t["big"] - 1)
        found.append(cause(
            "balanced", "node", key, TRIGGER, min(DURATION, TRIGGER + 3000), "good",
            ["Keys and load are shared evenly", "Ключи и нагрузка распределены ровно"],
            ["The largest share is {max_keys}% of the keys, against an even {even_keys}%, and no node passes {busiest_peak}% of its capacity.",
             "Наибольшая доля составляет {max_keys}% ключей при ровных {even_keys}%, и ни один узел не превышает {busiest_peak}% ёмкости."],
            "busiest", TRIGGER + TICK))
    return found


# ----------------------------------------------------------------------------- documents

def today():
    return datetime.date.today().isoformat()


def load_recording():
    try:
        return json.loads(RECORDING.read_text())
    except (OSError, ValueError):
        return None


def document(live, only=None):
    """The shared flow format. Runs made in this panel since start (`live`) replace the recorded runs
    with the same id; a run that is neither recorded nor made yet is computed here."""
    recording = load_recording()
    recorded = {r["id"]: r for r in recording["runs"]} if recording else {}
    runs = []
    for preset in PRESETS:
        if preset in live or preset not in recorded:
            runs.append(build_run(preset, "panel"))
        else:
            runs.append(dict(recorded[preset], source="recording"))
    p = picks()
    doc = {
        "schema": 1, "slug": SLUG,
        "recorded": recording["recorded"] if recording else today(),
        "source": "panel",
        "topology": topology(), "vocab": VOCAB, "metrics": METRICS,
        "runs": [r for r in runs if only in (None, r["id"])],
        "compare": COMPARE, "questions": questions(p), "story": story(p),
    }
    return doc
