"""Build flow recordings (labs/guide/flow/SPEC.md) from traced runs.

The panel and `record_flow.py` share this module, so a live run and a recorded run have the
same schema. It reads a `Tracer`; it never touches the model.
"""
from datetime import date
import json
from pathlib import Path
from zlib import crc32

from lab import config as c
from lab import flow_text as T
from lab.tracer import NODES

SLUG = "kafka-partitions"
MS = round(c.TICK * 1000)          # one model tick in milliseconds
DURATION = c.END * MS
LATE_S = 2.0                       # an order that waits this long counts as late
SPARE_BUSY = 50                    # a consumer under this share of busy time has free time
SEVERITY = dict(dropped=0, timeout=1, duplicate=2, ignored=3, late=4, stale=5, ok=6)
ROLES = dict(hot="before", salt="after", idempotent="after")
ROLES["commit-after"] = "before"
RUN_IDS = {"before": "commit-before", "after": "commit-after"}
RECORDING = Path(__file__).resolve().parents[1] / "flow" / "flow.json"


def run_id(preset):
    return RUN_IDS.get(preset, preset) if preset else "custom"


def ms(tick):
    return tick * MS


def short(value):
    return int(value) if value == int(value) else value


def sec(ticks):
    return round(ticks * c.TICK + 1e-9, 1)


def pid(p):
    return f"p{p + 1}"


def cid(w):
    return f"c{w + 1}"


def fill(pair, data, ru=False):
    """Substitute {name} in an English/Russian pair; Russian gets a decimal comma."""
    out = []
    for i, text in enumerate(pair):
        values = {k: (str(v).replace(".", ",") if i and isinstance(v, float) else v) for k, v in data.items()}
        out.append(text.format(**values))
    return out


class Run:
    """A traced run plus what the builders need to know about it."""

    def __init__(self, tracer, preset):
        self.tracer = tracer
        self.preset = preset
        self.id = run_id(preset)
        self.done = False
        self.cache = None

    @property
    def settings(self):
        return self.tracer.s


# ---------------------------------------------------------------- topology

def topology(pairs):
    nodes = [dict(id="producer", kind="clients", label=T.NODE_LABELS["producer"], col=0, row=1)]
    for p in range(NODES):
        nodes.append(dict(id=pid(p), kind="queue", col=1, row=p, gauges=T.GAUGES["partition"],
                          label=[s.format(n=p + 1) for s in T.PARTITION_LABEL]))
    for w in range(NODES):
        nodes.append(dict(id=cid(w), kind="worker", col=2, row=w, gauges=T.GAUGES["consumer"],
                          label=[s.format(n=w + 1) for s in T.CONSUMER_LABEL]))
    nodes.append(dict(id="sink", kind="store", label=T.NODE_LABELS["sink"], col=3, row=1, gauges=T.GAUGES["sink"]))
    edges = [dict(id=f"producer-{pid(p)}", **{"from": "producer", "to": pid(p)}, label=T.EDGE_LABELS["producer"])
             for p in range(NODES)]
    edges += [dict(id=f"{pid(p)}-{cid(w)}", **{"from": pid(p), "to": cid(w)}, label=T.EDGE_LABELS["fetch"])
              for p, w in sorted(pairs)]
    edges += [dict(id=f"{cid(w)}-sink", **{"from": cid(w), "to": "sink"}, label=T.EDGE_LABELS["sink"])
              for w in range(NODES)]
    return dict(nodes=nodes, edges=edges)


def pairs_of(tracers):
    pairs = {(i, i) for i in range(NODES)}
    for tracer in tracers:
        pairs |= set(tracer.fetched)
    return pairs


# ------------------------------------------------------------------ totals

def hot_partition(settings):
    return crc32(str(c.HOT_STORE).encode()) % settings["partitions"]


def spare_count(tracer, row):
    """Consumers with free time while some partition is a full batch behind."""
    if max(row["lag"]) < tracer.s["batch"]:
        return 0
    members = {w for w in row["owners"] if w is not None} | set(range(tracer.s["consumers"]))
    return sum(1 for w in members if w != row["crashed"] and row["busy"][w] < SPARE_BUSY)


def first_wait(order):
    return sec(order["apply"][0][0] - order["t"]) if order["apply"] else None


def totals(tracer):
    s, rows = tracer.s, tracer.rows
    last = rows[-1]
    t = dict(max_lag=max(max(r["lag"]) for r in rows), max_age=max(max(r["age"]) for r in rows),
             spare=max(spare_count(tracer, r) for r in rows), shown_hot=last["view"],
             hot_orders=tracer.hot_appended, out_of_order=last["ooo"], lost=last["lost"],
             repeats=last["extra"], replayed=last["replayed"], commits=last["commit_count"],
             produced=sum(tracer.appended), shown=last["shown"])
    if tracer.hot_appended:
        hp = hot_partition(s)
        t["hot_partition"] = f"P{hp + 1}"
        t["hot_partitions"] = len({o["p"] for o in tracer.orders.values() if o["store"] == c.HOT_STORE})
        waits = [first_wait(o) for o in tracer.orders.values()
                 if o["store"] != c.HOT_STORE and o["p"] == hp and o["apply"]]
        t["bystander_wait"] = max(waits, default=0)
    crash = tracer.crash
    if crash:
        ready = ready_tick(tracer)
        t.update(crashed=f"C{crash['worker'] + 1}", partition=f"P{crash['partition'] + 1}",
                 failover=sec((ready or c.END) - crash["tick"]))
        evict = unowned_tick(tracer)
        if evict is not None:
            t["unowned"] = sec((ready or c.END) - evict)
    return t


def unowned_tick(tracer):
    crash = tracer.crash
    for tick, p, old, new in tracer.moves:
        if crash and p == crash["partition"] and new is None and tick >= crash["tick"]:
            return tick
    return None


def ready_tick(tracer):
    crash = tracer.crash
    for tick, p, old, new in tracer.moves:
        if crash and p == crash["partition"] and new is not None and tick > crash["tick"]:
            return tick
    return None


# ----------------------------------------------------------------- samples

def row_state(tracer, row):
    s, thr = tracer.s, tracer.s["batch"]
    behind = max(row["lag"]) >= thr
    nodes = {}
    for p in range(tracer.parts):
        lag = row["lag"][p]
        state = "bad" if lag >= thr else "warn" if lag >= thr / 2 or row["owners"][p] is None else "ok"
        nodes[pid(p)] = dict(lag=lag, age=short(row["age"][p]), state=state)
    members = {w for w in row["owners"] if w is not None} | set(range(s["consumers"]))
    for w in range(tracer.members):
        busy = row["busy"][w]
        own = [row["lag"][p] for p, owner in enumerate(row["owners"]) if owner == w]
        if row["crashed"] == w:
            state = "bad"
        elif w not in members:
            state = "idle"
        elif behind and busy < SPARE_BUSY:
            state = "idle"
        elif own and max(own) >= thr:
            state = "bad" if busy >= 85 else "warn"
        else:
            state = "warn" if busy >= 85 else "ok"
        nodes[cid(w)] = dict(busy=busy, state=state)
    state = "bad" if row["extra"] or row["lost"] else "warn" if row["ooo"] else "ok"
    nodes["sink"] = dict(shown=row["shown"], reordered=row["ooo"], extra=row["extra"], skipped=row["lost"], state=state)
    return nodes


def row_edges(tracer, row, pairs):
    thr = tracer.s["batch"]
    edges = {}
    for p in range(tracer.parts):
        edges[f"producer-{pid(p)}"] = dict(out=row["appended"][p], back=0, state="ok")
    for p, w in sorted(pairs):
        lag = row["lag"][p] if p < tracer.parts else 0
        edges[f"{pid(p)}-{cid(w)}"] = dict(out=row["fetched"].get((p, w), 0), back=row["commits"].get((p, w), 0),
                                           state="bad" if lag >= thr else "warn" if lag >= thr / 2 else "ok")
    for w in range(tracer.members):
        repeats = row["repeated"][w]
        edges[f"{cid(w)}-sink"] = dict(out=row["sent"][w], back=repeats,
                                       state="ok" if not repeats else "warn" if tracer.s["idempotent"] else "bad")
    return edges


def moments(tracer):
    marks = {c.TRIGGER}
    if tracer.crash:
        marks.add(tracer.crash["tick"])
    marks |= {tick for tick, *_ in tracer.moves if tick}
    if tracer.lost_tick:
        marks.add(tracer.lost_tick)
    return sorted(marks)


def sample_ticks(tracer, stride_dense, stride_calm):
    count = len(tracer.rows)
    dense = set()
    for mark in moments(tracer):
        dense |= set(range(max(0, mark - 10), mark + 31))
    keep = set(moments(tracer))     # moments carry cause evidence, so they are always sampled
    ticks = [i for i in range(count) if (i in dense and i % stride_dense == 0) or i % stride_calm == 0 or i in keep]
    if count and (count - 1) not in ticks:
        ticks.append(count - 1)
    return ticks


def samples(tracer, pairs, stride_dense=2, stride_calm=12, final=True):
    out = []
    for i in sample_ticks(tracer, stride_dense, stride_calm):
        row = tracer.rows[i]
        out.append(dict(t=ms(i), nodes=row_state(tracer, row), edges=row_edges(tracer, row, pairs),
                        series=dict(max_lag=max(row["lag"]), max_age=short(max(row["age"])), spare=spare_count(tracer, row),
                                    out_of_order=row["ooo"], repeats=row["extra"], lost=row["lost"])))
    return out


# ------------------------------------------------------------------ causes

def windows(rows, test, gap=10):
    """Contiguous tick ranges where test(row) holds; ranges closer than `gap` ticks merge."""
    found = []
    for row in rows:
        if test(row):
            if found and row["t"] - found[-1][1] <= gap:
                found[-1][1] = row["t"]
            else:
                found.append([row["t"], row["t"]])
    return found


def span(start, end):
    start = ms(start)
    return start, min(DURATION, max(start + MS, ms(end) + MS))


def cause(key, node=None, edge=None, window=None, at=None, series=None):
    start, end = window
    item = dict(id=key, **{"from": start, "to": end}, tone=T.CAUSES[key]["tone"],
                title=T.CAUSES[key]["title"], text=T.CAUSES[key]["text"])
    item.update(node=node) if node else item.update(edge=edge)
    if series:
        item["evidence"] = dict(series=series, at=ms(at) if at is not None else start)
    return item


def causes(tracer, tot, final=True):
    s, rows, thr = tracer.s, tracer.rows, tracer.s["batch"]
    out = []
    hp = hot_partition(s)
    if s["hot"] and s["salt"] == 1 and tracer.hot_appended and hp < tracer.parts:
        behind = windows(rows, lambda r: r["lag"][hp] >= thr)
        if behind:
            out.append(cause("hot-partition", node=pid(hp), window=span(behind[0][0], behind[-1][1])))
            idle = windows(rows, lambda r: spare_count(tracer, r) >= 1)
            if idle:
                at = max((r for r in rows if spare_count(tracer, r)), key=lambda r: (spare_count(tracer, r), -r["t"]))
                free = min((w for w in range(tracer.members) if w != hp and at["busy"][w] < SPARE_BUSY), default=0)
                out.append(cause("idle-consumers", node=cid(free), window=span(idle[0][0], idle[-1][1])))
            if final and tot["shown_hot"] < tot["hot_orders"]:
                out.append(cause("stuck-orders", node="sink", window=(ms(c.INPUT_END), DURATION)))
    if s["salt"] > 1 and tracer.hot_appended:
        first = min(o["t"] for o in tracer.orders.values() if o["store"] == c.HOT_STORE)
        if tot["hot_partitions"] >= 2:
            out.append(cause("spread", node="producer", window=span(first, c.INPUT_END)))
        if tot["max_lag"] < thr:
            out.append(cause("no-lag", node=pid(hp), window=span(first, c.INPUT_END)))
    if tot["out_of_order"]:
        stale = min(a[0] for o in tracer.orders.values() for a in o["apply"] if a[2] == "stale")
        out.append(cause("reorder", node="sink", window=span(stale, c.END - 1)))
    crash = tracer.crash
    if not crash and s["trigger"] == "join":
        for p in range(tracer.parts):
            paused = windows(rows, lambda r: r["owners"][p] is None and r["t"] > 0, gap=1)
            if paused:
                out.append(cause("paused", node=pid(p), window=span(paused[0][0], paused[0][1])))
    if crash:
        ready = ready_tick(tracer)
        end = ready if ready is not None else c.END - 1
        p = crash["partition"]
        out.append(cause("crash", node=cid(crash["worker"]), window=span(crash["tick"], end)))
        evict = unowned_tick(tracer)
        if evict is not None:
            out.append(cause("unowned", node=pid(p), window=span(evict, end), at=end, series="max_lag"))
        if tot["lost"] and tracer.lost_tick is not None:
            out.append(cause("lost-orders", node=pid(p), window=span(tracer.lost_tick, c.END - 1)))
        repeats = [a[0] for o in tracer.orders.values() for a in o["apply"] if a[2] == "repeat"]
        if repeats:
            out.append(cause("replays", node="sink", window=span(min(repeats), c.END - 1)))
        ignored = [a[0] for o in tracer.orders.values() for a in o["apply"] if a[2] == "ignored"]
        if ignored and not tot["repeats"]:
            out.append(cause("dedupe", node="sink", window=span(min(ignored), c.END - 1)))
    return sorted(out, key=lambda item: item["from"])


# --------------------------------------------------------------- selection

def last_apply(order):
    return order["apply"][-1][0] if order["apply"] else None


def pick_hot(h, s):
    """Pair keys for the hot-key family. h: tracer of the unsalted run, s: tracer of the salted run."""
    any_run = h or s
    orders = {o["id"]: o for o in any_run.orders.values()}
    hot = sorted((o for o in orders.values() if o["store"] == c.HOT_STORE), key=lambda o: o["id"])
    picks = {}
    if not hot:
        return picks
    picks["hot-first"] = hot[0]["id"]
    picks["hot-stuck"] = hot[-1]["id"]
    if h:
        hp = hot_partition(h.s)
        served = [o for o in h.orders.values() if o["store"] == c.HOT_STORE and o["apply"]]
        if served:
            worst = max(served, key=first_wait)
            picks["hot-worst"] = worst["id"]
            half = first_wait(worst) / 2
            picks["hot-mid"] = min(served, key=lambda o: abs(first_wait(o) - half))["id"]
            near = [o for o in h.orders.values() if o["store"] != c.HOT_STORE and o["p"] != hp and o["apply"]
                    and first_wait(o) <= 0.5]
            if near:
                picks["normal"] = min(near, key=lambda o: abs(o["t"] - worst["t"]))["id"]
        victims = [o for o in h.orders.values() if o["store"] != c.HOT_STORE and o["p"] == hp and o["apply"]]
        if victims:
            picks["bystander"] = max(victims, key=first_wait)["id"]
    if s:
        stale = [o for o in s.orders.values() if o["apply"] and o["apply"][0][2] == "stale"]
        if stale:
            gap = max(stale, key=lambda o: (o["apply"][0][3] - o["seq"], -o["id"]))
            picks["reorder"] = gap["id"]
            ahead = [o for o in hot if o["seq"] == gap["apply"][0][3]]
            if ahead:
                picks["overtaker"] = ahead[0]["id"]
    return picks


def unfinished(tracer):
    crash = tracer.crash
    ids = tracer.leases[crash["worker"]][2]
    return [i for i in ids if i in tracer.orders
            and not any(a[1] == crash["worker"] for a in tracer.orders[i]["apply"])]


def pick_crash(tracers):
    """Pair keys for the crash family; the three runs share the same orders."""
    ref = next((t for t in tracers if t and t.crash), None)
    if ref is None:
        return {}
    crash = ref.crash
    picks = {}
    done = sorted(i for i in ref.leases[crash["worker"]][2] if i in ref.orders and any(
        a[1] == crash["worker"] for a in ref.orders[i]["apply"]))
    if done:
        picks["replayed-first"], picks["replayed-last"] = done[0], done[-1]
    cut = unfinished(ref)
    if cut:
        picks["unfinished-first"], picks["unfinished-last"] = min(cut), max(cut)
    after = sorted((o for o in ref.orders.values() if o["p"] == crash["partition"] and o["t"] > crash["tick"]),
                   key=lambda o: o["id"])
    if after:
        picks["waiter"] = after[0]["id"]
    served = next((t for t in tracers if t and t.crash and not t.lost), ref)
    waits = [(first_wait(o), o["id"]) for o in served.orders.values() if o["apply"]]
    if waits:
        picks["longest"] = max(waits)[1]
    others = [o for o in served.orders.values() if o["p"] != crash["partition"] and o["apply"] and first_wait(o) <= 1
              and o["t"] >= crash["tick"]]
    for key, partition in (("steady", (crash["partition"] + 1) % ref.parts), ("steady-2", (crash["partition"] + 2) % ref.parts)):
        mine = [o for o in others if o["p"] == partition]
        if mine:
            picks[key] = min(mine, key=lambda o: abs(o["t"] - (crash["tick"] + 20)))["id"]
    return picks


def pick_generic(tracer):
    orders = list(tracer.orders.values())
    served = [o for o in orders if o["apply"]]
    picks = {}
    if served:
        picks["longest"] = max(served, key=first_wait)["id"]
    stuck = [o for o in orders if not o["apply"] and not o["lost"]]
    if stuck:
        picks["hot-stuck"] = max(stuck, key=lambda o: o["id"])["id"]
    stale = [o for o in served if o["apply"][0][2] == "stale"]
    if stale:
        picks["reorder"] = stale[0]["id"]
    again = [o for o in orders if len(o["apply"]) > 1]
    if again:
        picks["replayed-first"] = again[0]["id"]
    cut = [o for o in orders if o["lost"]]
    if cut:
        picks["unfinished-first"] = cut[0]["id"]
    quick = [o for o in served if first_wait(o) <= 0.5]
    for key, index in (("steady", len(quick) // 3), ("steady-2", 2 * len(quick) // 3)):
        if quick:
            picks[key] = quick[index]["id"]
    # Fill up to eight with the longest waits of each partition, then evenly spaced orders.
    extra = [max((o for o in served if o["p"] == p), key=first_wait) for p in range(tracer.parts)
             if any(o["p"] == p for o in served)]
    extra += served[:: max(1, len(served) // 8)]
    for o in extra:
        if len(picks) >= 8:
            break
        if o["id"] not in picks.values():
            picks[f"order-{o['id']}"] = o["id"]
    return picks


def picks_for(runs, recorded):
    """Choose orders to follow. All runs of a family trace the same orders so each has a twin."""
    by_id = {r.id: r.tracer for r in runs.values() if r.tracer.supported}
    hot = pick_hot(by_id.get("hot"), by_id.get("salt")) if {"hot", "salt"} & by_id.keys() else {}
    crash = pick_crash([by_id.get(k) for k in ("commit-after", "idempotent", "commit-before")])
    chosen = {}
    for rid, tracer in by_id.items():
        if rid in recorded:
            chosen[rid] = {k: v for k, v in recorded[rid].items() if v in tracer.orders}
        elif rid in ("hot", "salt"):
            chosen[rid] = hot
        elif rid in ("commit-after", "idempotent", "commit-before"):
            chosen[rid] = crash
        else:
            chosen[rid] = pick_generic(tracer)
        chosen[rid] = {k: v for k, v in chosen[rid].items() if v in tracer.orders}
    return chosen


# ---------------------------------------------------------------- requests

def outcome_of(order, tracer, final):
    kinds = [a[2] for a in order["apply"]]
    if order["lost"] and not order["apply"]:
        return "dropped"
    if not order["apply"]:
        return "timeout"
    if "repeat" in kinds:
        return "duplicate"
    if "ignored" in kinds:
        return "ignored"
    if kinds[0] == "stale":
        return "stale"
    return "late" if first_wait(order) >= LATE_S else "ok"


def request_events(tracer, order, outcome, final):
    s, crash = tracer.s, tracer.crash
    part, early = f"P{order['p'] + 1}", s["commit"] == "before"
    events = []

    def add(tick, kind, at, to=None, **data):
        events.append(dict(t=ms(tick), type=kind, at=at, **({"to": to} if to else {}), data=data))

    add(order["t"], "append", "producer", pid(order["p"]), order=order["id"], store=order["store"],
        partition=part, ahead=order["ahead"])
    for i, (tick, worker, size) in enumerate(order["fetch"]):
        data = dict(consumer=f"C{worker + 1}", partition=part, batch=size, wait=sec(tick - order["t"]))
        if i:
            data["gap"] = sec(tick - crash["tick"]) if crash else 0
        add(tick, "refetch" if i else "fetch", pid(order["p"]), cid(worker), **data)
        if early and order["commit"] and order["commit"][0] == tick and order["commit"][1] == worker:
            add(tick, "commit_early", cid(worker), pid(order["p"]), consumer=data["consumer"], partition=part)
    for tick, worker, kind, newer in order["apply"]:
        data = dict(consumer=f"C{worker + 1}", wait=sec(tick - order["t"]), seq=order["seq"], newer=newer)
        name = dict(first="apply_late" if data["wait"] >= LATE_S else "apply", stale="apply_stale",
                    repeat="apply_repeat", ignored="repeat_ignored")[kind]
        add(tick, name, cid(worker), "sink", **data)
        if outcome in ("late", "stale") or (outcome == "duplicate" and kind == "repeat"):
            break
    if crash and order["fetch"] and order["fetch"][0][1] == crash["worker"] and (len(order["fetch"]) > 1 or order["lost"]):
        add(crash["tick"], "crash", cid(crash["worker"]), consumer=f"C{crash['worker'] + 1}")
    if order["lost"]:
        add(order["lost"], "lost", pid(order["p"]), partition=part)
    if outcome == "timeout":
        ahead = max(0, order["index"] - tracer.committed[order["p"]])
        add(c.END - 1, "still_waiting", pid(order["p"]), partition=part, ahead=ahead)
    elif outcome == "ok" and not early and order["commit"] and order["commit"][0] >= order["apply"][-1][0]:
        tick, worker = order["commit"]
        add(tick, "commit", cid(worker), pid(order["p"]), consumer=f"C{worker + 1}", partition=part)
    order_index = {id(e): i for i, e in enumerate(events)}
    events.sort(key=lambda e: (e["t"], order_index[id(e)]))
    events[-1]["end"] = True
    return events


def request(tracer, order, pair, final):
    outcome = outcome_of(order, tracer, final)
    events = request_events(tracer, order, outcome, final)
    part = f"P{order['p'] + 1}"
    wait = first_wait(order)
    newer = order["apply"][0][3] if order["apply"] else 0
    key = outcome if outcome in T.SUMMARY else "ok"
    shown = dict(order=order["id"], store=order["store"], wait=wait if wait is not None else 0.0,
                 partition=part, newer=newer)
    label = T.PAIR_LABELS.get(pair, T.PAIR_LABELS["other"])
    return dict(id=str(order["id"]), pair=pair, label=fill(label, shown), outcome="ok" if outcome == "ignored" else outcome,
                summary=fill(T.SUMMARY[key], shown), events=events), outcome


def requests(tracer, picks, final):
    built, used = [], set()
    for pair, order_id in picks.items():
        order = tracer.orders.get(order_id)
        if order is None or order_id in used:
            continue
        used.add(order_id)
        if not final and not (order["apply"] or order["lost"]):
            continue
        item, outcome = request(tracer, order, pair, final)
        built.append((SEVERITY[outcome], list(picks).index(pair), item))
    built.sort(key=lambda x: x[:2])
    for rank, (_, _, item) in enumerate(built):
        item["rank"] = rank
    return [item for *_, item in built]


# -------------------------------------------------------------------- runs

def trigger(tracer):
    s = tracer.s
    if s["trigger"] == "crash" and tracer.crash:
        return dict(t=ms(tracer.crash["tick"]), label=T.TRIGGER_LABELS["crash"])
    if s["trigger"] in T.TRIGGER_LABELS and s["trigger"] != "crash":
        return dict(t=ms(c.TRIGGER), label=T.TRIGGER_LABELS[s["trigger"]])
    return None


def build_run(run, pairs, picks, final=True):
    tracer = run.tracer
    s = tracer.s
    tot = totals(tracer)
    config = dict(partitions=s["partitions"], consumers=s["consumers"], rate=s["rate"], hot=s["hot"], salt=s["salt"],
                  batch=s["batch"], commit=s["commit"], idempotent=s["idempotent"], protocol=s["protocol"],
                  hot_store=c.HOT_STORE)
    out = dict(id=run.id, source="panel",
               label=T.RUN_LABELS.get(run.id, T.RUN_LABELS["custom"]), role=ROLES.get(run.id, "other"),
               config=config, duration=DURATION)
    mark = trigger(tracer)
    if mark:
        out["trigger"] = mark
    out.update(samples=samples(tracer, pairs, final=final), requests=requests(tracer, picks, final),
               causes=causes(tracer, tot, final), totals=tot)
    if not final:
        out.update({"x-live": True, "x-t": ms(len(tracer.rows) - 1)})
    return out


def runs_json(runs, recorded=None):
    """Build every supported run in `runs` (dict id -> Run). Finished runs are cached."""
    recorded = recorded or {}
    live = {k: r for k, r in runs.items() if r.tracer.supported and r.tracer.rows}
    pairs = pairs_of(r.tracer for r in live.values())
    picks = picks_for(live, recorded)
    out = []
    for key, run in live.items():
        if run.done and run.cache and run.cache[0] == pairs and run.cache[1] == picks[key]:
            out.append(run.cache[2])
            continue
        built = build_run(run, pairs, picks[key], final=run.done)
        if run.done:
            run.cache = (set(pairs), dict(picks[key]), built)
        out.append(built)
    return out, pairs


# ---------------------------------------------------------------- document

def base_document(runs, pairs, source):
    return dict(schema=1, slug=SLUG, recorded=date.today().isoformat(), source=source,
                topology=topology(pairs), vocab=T.VOCAB, metrics=T.METRICS, runs=runs, compare=[], questions=[], story=[])


_cache = {}


def recorded_document():
    try:
        stamp = RECORDING.stat().st_mtime_ns
        if _cache.get("stamp") != stamp:
            _cache.update(stamp=stamp, doc=json.loads(RECORDING.read_text()))
        return _cache["doc"]
    except (OSError, ValueError):
        return None


def request_id(run, pair):
    return next((q["id"] for q in run["requests"] if q.get("pair") == pair), None)


def end_of(run, pair):
    request = next((q for q in run["requests"] if q.get("pair") == pair), None)
    return request["events"][-1]["t"] if request else None


def complete(doc):
    """Add the comparisons, questions and walkthrough cues that need several runs."""
    runs = {r["id"]: r for r in doc["runs"]}
    doc["compare"] = [dict(before=b, after=a, metrics=m) for b, a, m in T.COMPARES if b in runs and a in runs]
    doc["questions"] = []
    for spec in T.QUESTIONS:
        run = runs.get(spec["run"])
        if not run or (spec["then"] not in runs):
            continue
        at = spec["at"]
        if at == "trigger":
            at = run["trigger"]["t"]
        elif at == "ready":
            at = next(x["to"] for x in run["causes"] if x["id"] == "crash")
        doc["questions"].append(dict(
            id=spec["id"], run=spec["run"], t=at, prompt=spec["prompt"],
            choices=[dict(id=k, label=v) for k, v in spec["choices"]], answer=spec["answer"],
            check=dict(run=spec["run"], **spec["check"]), explain=spec["explain"], then=dict(run=spec["then"], t=at)))
    doc["story"] = []
    if "hot" in runs:
        peak = max(runs["hot"]["samples"], key=lambda x: x["series"]["max_lag"])["t"]
        doc["story"].append(dict(step="hot", run="hot", t=c.TRIGGER * MS - 500, select=request_id(runs["hot"], "hot-mid"),
                                 until=min(DURATION, peak + 500)))
    if "salt" in runs:
        doc["story"].append(dict(step="salt", run="salt", t=c.TRIGGER * MS - 500, select=request_id(runs["salt"], "reorder"),
                                 until=c.INPUT_END * MS))
    if "idempotent" in runs:
        run = runs["idempotent"]
        doc["story"].append(dict(step="replay", run="idempotent", t=max(0, run["trigger"]["t"] - 1000),
                                 select=request_id(run, "replayed-last"),
                                 until=min(DURATION, end_of(run, "replayed-last") + 1500)))
    return doc


def recording_document(built):
    """The canonical recording: the runs from a panel, topology limited to what they use."""
    pairs = {(i, i) for i in range(NODES)}
    for run in built:
        for key in run["samples"][0]["edges"]:
            if key[0] == "p" and key[1].isdigit() and "-c" in key:
                pairs.add((int(key[1]) - 1, int(key.split("-c")[1]) - 1))
    doc = base_document([dict(r, source="recording") for r in built], pairs, "record_flow.py")
    return complete(doc)


def live_document(runs):
    """What GET /api/flow returns: the recording, with runs made in this panel since start on top."""
    recording = recorded_document()
    known = {}
    if recording:
        for r in recording["runs"]:
            known[r["id"]] = {q["pair"]: int(q["id"]) for q in r["requests"] if q.get("pair")}
    built, pairs = runs_json(runs, known)
    doc = base_document([], pairs, "panel")
    if recording:
        have = {e["id"] for e in recording["topology"]["edges"]}
        doc["topology"]["edges"] = recording["topology"]["edges"] + [e for e in doc["topology"]["edges"] if e["id"] not in have]
        doc.update({k: recording[k] for k in ("compare", "questions", "story")})
        doc["recorded"] = recording["recorded"]
    live = {r["id"] for r in built}
    kept = [dict(r, source="recording") for r in (recording["runs"] if recording else []) if r["id"] not in live]
    order = [r["id"] for r in (recording["runs"] if recording else [])]
    doc["runs"] = sorted(kept + built, key=lambda r: order.index(r["id"]) if r["id"] in order else len(order))
    return doc
