"""Build flow recordings (labs/guide/flow/SPEC.md) from the step notes the services keep.

The panel and `record_flow.py` share this module, so a live run and a recorded run have the same
schema. It only reads notes; it never touches the lab. Written for Python 3.9+ because the
recorder runs with the system `python3`, while the panel runs under the lab's own 3.11+.

A note is `[monotonic seconds, kind, event id, data]`. Every process uses the same monotonic
clock, so the notes of the order service, relay, broker and shipping line up without any
correction. Time 0 of a run is the start of traffic, `LEAD` seconds before the faults begin.
"""
from bisect import bisect_right
from datetime import date
import json
from pathlib import Path

from lab import config as c
from lab import flow_text as T

SLUG = "dual-write-outbox"
RECORDING = Path(__file__).resolve().parents[1] / "flow" / "flow.json"
SOURCES = ("orders", "relay", "broker", "shipping")
FLOW_PRESETS = ("db-first", "outbox", "dedup")     # the walkthrough runs; run ids are the preset names
ROLES = {"db-first": "before", "outbox": "after", "dedup": "after"}
STEP = 80                       # ms between samples
RECENT = 250                    # ms a failure keeps its node and edge highlighted
RECENT_BAD = 600
BACKLOG_WARN = 4                # unsent rows that make the outbox node warn
BACKLOG_BAD = 8
LATE_MS = 600                   # an order that waits this long before shipping counts as late
BASELINE = 8                    # orders 1..8 come before the faults (see panel.main.traffic)
LAST_ORDER = 44


# ---------------------------------------------------------------- notes

def timeline(trace):
    notes = []
    for source in SOURCES:
        for t, kind, event_id, data in trace.get(source) or []:
            notes.append((t, source, kind, event_id, data))
    notes.sort(key=lambda note: note[0])        # stable: equal times keep the source order
    return notes


class Facts:
    """Times (ms from the start of traffic) of every kind of step, for counting at any moment."""

    def __init__(self, notes, t0):
        self.t0 = t0
        self.at = {}
        self.units = {}
        stored_ids = set()
        for t, source, kind, event_id, data in notes:
            ms = (t - t0) * 1000.0
            self.units.setdefault(event_id, []).append((t, source, kind, event_id, data))
            add = self.add
            if source == "orders":
                if kind in ("place", "begin", "commit", "rollback", "crash"):
                    add(kind, ms)
                if kind == "commit" and data.get("outbox"):
                    add("commit_outbox", ms)
                if kind == "publish":
                    add("orders_publish", ms)
                if kind == "published" and data["result"] == "ok":
                    add("orders_ok", ms)
            elif source == "relay":
                if kind == "poll":
                    add("poll", ms)
                elif kind == "publish":
                    add("relay_publish", ms)
                elif kind == "published":
                    add("relay_" + data["result"], ms)
                elif kind == "relay_crash":
                    add("relay_crash", ms)
                elif kind == "marked":
                    add("marked", ms)
            elif source == "broker":
                if kind == "refused":
                    add("refused", ms)
                elif kind == "stored":
                    add("stored", ms)
                    if data.get("ambiguous"):
                        add("ambiguous", ms)
                    if event_id in stored_ids:
                        add("stored_again", ms)
                    stored_ids.add(event_id)
            else:
                if kind == "recv":
                    add("recv", ms)
                elif kind == "apply":
                    add("apply", ms)
                    if data["applied"]:
                        add("applied", ms)
                        if not data["seen"]:
                            add("applied_first", ms)
                    if data["seen"]:
                        add("seen", ms)
                        add("extra" if data["applied"] else "skipped", ms)
                elif kind == "consumer_crash":
                    add("consumer_crash", ms)
                elif kind == "ack":
                    add("ack", ms)

    def add(self, key, ms):
        self.at.setdefault(key, []).append(ms)

    def n(self, key, t=None):
        times = self.at.get(key, [])
        return len(times) if t is None else bisect_right(times, t)

    def recent(self, key, t, window=RECENT):
        times = self.at.get(key, [])
        high = bisect_right(times, t)
        return high > 0 and times[high - 1] > t - window

    def first(self, key):
        times = self.at.get(key)
        return times[0] if times else None

    def last(self, key):
        times = self.at.get(key)
        return times[-1] if times else None

    def backlog(self, t):
        return self.n("commit_outbox", t) - self.n("marked", t)

    def lost(self, t):
        return self.n("crash", t)


# --------------------------------------------------------------- picks

def hit(number, frequency):
    return c.every(number, frequency)


def schedule():
    """Which orders each fault touches, taken from the presets and not from a recording.

    A lost order is one that crashes after its commit in the db-first run and that the outbox run saves
    and ships without any fault of its own. The same order id is then in both runs, so the pair shows
    one order twice: lost without the outbox, delivered with it.
    """
    first = BASELINE + 1
    orders = range(first, LAST_ORDER + 1)
    crash = c.PRESETS["db-first"]["order_crash"]
    outbox = c.settings("outbox", {})
    faults = dict(rollback=outbox["rollback"], ambiguous=outbox["ambiguous"],
                  relay_crash=outbox["relay_crash"], consumer_crash=outbox["consumer_crash"])

    def only(key):
        return next(n for n in orders if hit(n, faults[key])
                    and not any(hit(n, faults[k]) for k in faults if k != key))

    clean_orders = [n for n in orders if not any(hit(n, f) for f in faults.values())]
    lost = [n for n in clean_orders if c.crashes(n, crash)][:3]
    normals = [3] + [next(n for n in clean_orders if n >= start and n not in lost and not c.crashes(n, crash))
                     for start in (24, 38)]
    return dict(lost=lost, normals=normals,
                rollback=next(n for n in orders if hit(n, outbox["rollback"])),
                ambiguous=only("ambiguous"), relay=only("relay_crash"), consumer=only("consumer_crash"))


# ------------------------------------------------------- one request

def request_events(uid, notes, facts, mode):
    """The path of one order as request events, plus what happened to it."""
    t0 = facts.t0
    events, info = [], dict(wait=None, refused=0, dedup=False, again=False, crashed=False,
                            rolled_back=False, timeout=False, relay_crash=False, consumer_crash=False)
    stored = deliver = 0
    publisher = "orders"
    streak = attempt = placed = None
    published_at = None
    last_apply = last_ack = None

    def add(t, kind, at, to=None, data=None):
        event = dict(t=max(0, round((t - t0) * 1000)), type=kind, at=at)
        if to:
            event["to"] = to
        if data:
            event["data"] = data
        events.append(event)
        return event

    for t, source, kind, _, data in notes:
        if source == "orders":
            if kind == "place":
                placed = t
                add(t, "place", "orders", data=dict(order=data["order"]))
            elif kind == "begin":
                add(t, "write_outbox" if mode == "outbox" else "write", "orders", to="db")
            elif kind == "commit":
                if data["outbox"]:
                    add(t, "commit_outbox", "db", data=dict(backlog=facts.backlog((t - t0) * 1000)))
                else:
                    add(t, "commit", "db")
            elif kind == "rollback":
                info["rolled_back"] = True
                add(t, "rollback", "db")
            elif kind == "crash":
                info["crashed"] = True
                add(t, "crash", "orders")
            elif kind == "publish":
                publisher = "orders"
                add(t, "publish", "orders", to="broker")
        elif source == "relay":
            if kind == "poll":
                attempt = len(events)
                add(t, "poll", "db", to="relay")
            elif kind == "publish":
                publisher = "relay"
                published_at = t
                add(t, "republish" if stored else "relay_publish", "relay", to="broker")
            elif kind == "published":
                if data["result"] == "timeout":
                    info["timeout"] = True
                    add(t, "timeout", "relay", data=dict(wait=round((t - published_at) * 1000)))
            elif kind == "relay_crash":
                info["relay_crash"] = True
                add(t, "relay_crash", "relay")
            elif kind == "marked":
                add(t, "mark_sent", "relay", to="db")
        elif source == "broker":
            if kind == "refused":
                info["refused"] += 1
                now = max(0, round((t - t0) * 1000))
                if streak is not None and attempt is not None:
                    del events[attempt:]                 # one line for a run of identical refusals
                    streak["data"] = dict(tries=streak["data"]["tries"] + 1, wait=now - streak["t"])
                else:
                    streak = add(t, "refused", "broker", to="relay", data=dict(tries=1, wait=0))
            elif kind == "stored":
                streak = None
                stored += 1
                add(t, "stored_again" if stored > 1 else "stored", "broker",
                    to="relay" if publisher == "relay" else "orders", data=dict(offset=data["offset"]))
        else:
            if kind == "recv":
                deliver += 1
                add(t, "deliver_again" if deliver > 1 else "deliver", "broker", to="shipping")
            elif kind == "apply":
                add(t, ("shipped_again" if data["applied"] else "dedup_skip") if data["seen"]
                    else "shipped", "shipping")
                last_apply = t
                info["again"] = info["again"] or (data["seen"] and data["applied"])
                info["dedup"] = info["dedup"] or (data["seen"] and not data["applied"])
                if info["wait"] is None and data["applied"] and placed is not None:
                    info["wait"] = round((t - placed) * 1000)
            elif kind == "consumer_crash":
                info["consumer_crash"] = True
                add(t, "consumer_crash", "shipping")
            elif kind == "ack":
                last_ack = t
    info["stored"] = stored
    info["deliveries"] = deliver
    info["complete"] = bool(events) and (info["crashed"] or info["rolled_back"]
                                         or (last_apply is not None and last_ack is not None
                                             and last_ack >= last_apply))
    if info["complete"]:
        events[-1]["end"] = True
    return events, info


def outcome_of(info):
    if info["crashed"]:
        return "dropped"
    if info["rolled_back"]:
        return "error"
    if info["again"]:
        return "duplicate"
    if info["dedup"]:
        return "ok"                  # the repeat arrived and changed nothing
    if info["wait"] is not None and info["wait"] >= LATE_MS:
        return "late"
    return "ok"


def describe(number, kind, info):
    """Label, summary and rank of one chosen order."""
    n = number
    if kind == "lost":
        return (["Order {0} · crash after the commit".format(n), "Заказ {0} · сбой после коммита".format(n)],
                ["Saved in the database, never published. Shipping never hears of it.",
                 "Сохранён в базе, но не опубликован. Доставка о нём не узнает."], 0)
    if kind == "twin":
        wait = info["wait"]
        if info["refused"]:
            text = ["Waited in the outbox while the broker refused publishes, then shipped after {0} ms."
                    .format(wait), "Ждал в outbox, пока брокер отказывал, затем доставлен через {0} мс."
                    .format(wait)]
        else:
            text = ["Saved with an outbox row, published by the relay, shipped after {0} ms.".format(wait),
                    "Сохранён вместе со строкой outbox, опубликован ретранслятором, доставлен через {0} мс."
                    .format(wait)]
        return (["Order {0} · saved with an outbox row".format(n), "Заказ {0} · сохранён со строкой outbox".format(n)],
                text, 1)
    if kind == "rollback":
        return (["Order {0} · rolled back".format(n), "Заказ {0} · откат".format(n)],
                ["Rolled back: no order, no outbox row, no event. Nothing to repair.",
                 "Откат: нет ни заказа, ни строки outbox, ни события. Чинить нечего."], 2)
    if kind in ("ambiguous", "relay", "consumer"):
        name = dict(ambiguous=("broker reply is late", "ответ брокера опоздал"),
                    relay=("relay crashes after publishing", "ретранслятор падает после публикации"),
                    consumer=("shipping crashes before the ack", "доставка падает до подтверждения"))[kind]
        label = (["Order {0} · {1}".format(n, name[0]), "Заказ {0} · {1}".format(n, name[1])])
        if info["again"]:
            return label, ["Delivered twice. Shipping made a second shipment for one order.",
                           "Доставлен дважды. Доставка создала второе отправление для одного заказа."], 0
        return label, ["Delivered twice. Shipping skipped the second delivery: one shipment.",
                       "Доставлен дважды. Доставка пропустила вторую доставку: отправление одно."], 0
    wait = info["wait"]
    return (["Order {0} · no failure".format(n), "Заказ {0} · без сбоев".format(n)],
            ["Saved, published and shipped in {0} ms.".format(wait), "Сохранён, опубликован и доставлен за {0} мс."
             .format(wait)], 3)


def pick_requests(facts, mode, live_now=None):
    plan = schedule()
    chosen = []                                   # (order id, kind, pair)
    if mode == "db-first":
        chosen += [(n, "lost", "lost-{0}".format(i + 1)) for i, n in enumerate(plan["lost"])]
    else:
        chosen += [(n, "twin", "lost-{0}".format(i + 1)) for i, n in enumerate(plan["lost"])]
        chosen += [(plan["rollback"], "rollback", "rollback-1")]
        chosen += [(plan[k], k, "dup-" + k) for k in ("ambiguous", "relay", "consumer")]
    chosen += [(n, "normal", "normal-{0}".format(i + 1)) for i, n in enumerate(plan["normals"])]
    requests = []
    for number, kind, pair in chosen:
        notes = facts.units.get(number)
        if not notes:
            continue
        if live_now is not None and live_now - (notes[-1][0] - facts.t0) * 1000 < 1000:
            continue                              # still moving: show it when it settles
        events, info = request_events(number, notes, facts, mode)
        if not info["complete"]:
            continue
        label, summary, rank = describe(number, kind, info)
        requests.append(dict(id=str(number), pair=pair, label=label, outcome=outcome_of(info),
                             summary=summary, rank=rank, events=events))
    requests.sort(key=lambda q: (q["rank"], int(q["id"])))
    return requests


# ------------------------------------------------------------ samples

def node_states(facts, t, mode, v):
    saved, lost = v["saved"], v["lost"]
    orders = ("idle" if not facts.n("place", t) else "bad" if facts.recent("crash", t, RECENT_BAD)
              else "warn" if lost else "ok")
    db = ("idle" if not facts.n("begin", t) else "bad" if v["backlog"] >= BACKLOG_BAD
          else "warn" if v["backlog"] >= BACKLOG_WARN else "ok")
    relay = ("idle" if not facts.n("poll", t) else "bad" if facts.recent("relay_crash", t)
             else "warn" if facts.recent("refused", t) or facts.recent("relay_timeout", t) else "ok")
    broker = ("idle" if not (facts.n("stored", t) or facts.n("refused", t))
              else "warn" if facts.recent("refused", t) else "ok")
    shipping = ("idle" if not facts.n("recv", t) else "bad" if facts.recent("extra", t, RECENT_BAD)
                else "warn" if v["extra"] else "ok")
    return dict(orders=orders, db=db, relay=relay, broker=broker, shipping=shipping)


def sample_at(facts, t, mode):
    n = lambda key: facts.n(key, t)
    v = dict(saved=n("commit"), lost=facts.lost(t), backlog=facts.backlog(t), extra=n("extra"),
             duplicates=n("seen"), shipments=n("applied"), republished=n("stored_again"),
             log=n("stored"), refused=n("refused"))
    state = node_states(facts, t, mode, v)
    nodes = dict(
        orders=dict(lost=v["lost"], saved=v["saved"], state=state["orders"]),
        db=dict(backlog=v["backlog"], state=state["db"]),
        relay=dict(republished=v["republished"], state=state["relay"]),
        broker=dict(log=v["log"], refused=v["refused"], state=state["broker"]),
        shipping=dict(shipments=v["shipments"], repeats=v["duplicates"], extra=v["extra"], state=state["shipping"]),
    )

    def edge(out, back, bad=False, warn=False):
        return dict(out=out, back=back, state="idle" if not out else "bad" if bad else "warn" if warn else "ok")

    edges = {
        "orders-db": edge(n("begin"), n("commit") + n("rollback")),
        "orders-broker": edge(n("orders_publish"), n("orders_ok"), bad=facts.recent("crash", t, RECENT_BAD)),
        "db-relay": edge(n("poll"), n("marked"), warn=v["backlog"] >= BACKLOG_WARN),
        "relay-broker": edge(n("relay_publish"), n("relay_ok"), bad=facts.recent("relay_crash", t),
                             warn=facts.recent("refused", t) or facts.recent("relay_timeout", t)),
        "broker-shipping": edge(n("recv"), n("ack"), bad=facts.recent("extra", t, RECENT_BAD),
                                warn=facts.recent("seen", t)),
    }
    series = dict(backlog=v["backlog"], lost=v["lost"], duplicates=v["duplicates"], extra=v["extra"])
    return dict(t=int(round(t)), nodes=nodes, edges=edges, series=series)


def sample_grid(duration):
    grid = list(range(0, int(duration), STEP))
    if not grid or grid[-1] != int(duration):
        grid.append(int(duration))
    return grid


# ------------------------------------------------------------- totals

def relay_replays(notes):
    """Relay crashes after which the relay published the same event again and the broker stored it again."""
    step, replayed = {}, 0          # event id -> 1 after the crash, 2 after the relay publishes again
    for t, source, kind, event_id, data in notes:
        if source == "relay" and kind == "relay_crash":
            step[event_id] = 1
        elif source == "relay" and kind == "publish" and step.get(event_id) == 1:
            step[event_id] = 2
        elif source == "broker" and kind == "stored" and step.get(event_id) == 2:
            step[event_id] = 3
            replayed += 1
    return replayed


def totals_of(facts, samples, notes):
    stored_ids = {}
    for t, source, kind, event_id, data in notes:
        if source == "broker" and kind == "stored":
            stored_ids[event_id] = stored_ids.get(event_id, 0) + 1
    heard = {event_id for t, source, kind, event_id, data in notes
             if source == "shipping" and kind == "apply" and data["applied"]}
    refused = facts.at.get("refused", [])
    saved = facts.n("commit")
    return dict(
        saved=saved, rollbacks=facts.n("rollback"), lost=facts.n("crash"),
        backlog=max(s["series"]["backlog"] for s in samples),
        duplicates=facts.n("seen"), extra=facts.n("extra"), skipped=facts.n("skipped"),
        shipments=facts.n("applied"), published=facts.n("stored"), log_repeats=facts.n("stored_again"),
        relay_crashes=facts.n("relay_crash"), relay_replays=relay_replays(notes), ambiguous=facts.n("ambiguous"),
        consumer_crashes=facts.n("consumer_crash"), refused=len(refused),
        outage_ms=round(refused[-1] - refused[0]) if len(refused) > 1 else 0,
        heard=len(heard), unheard=saved - len(heard),
        timeout_ms=round(c.PUBLISH_TIMEOUT * 1000), restart_ms=round(c.RESTART_DELAY * 1000),
    )


# ------------------------------------------------------------- causes

def window(start, end, duration):
    start = min(max(0, int(round(start))), int(duration) - 1)
    end = min(int(duration), max(int(round(end)), start + 1))
    return start, end


def causes_of(facts, samples, totals, mode, duration, config):
    out = []

    def cause(cid, tone, title, text, start, end, node=None, edge=None, evidence=None):
        start, end = window(start, end, duration)
        item = dict(id=cid, **{"from": start, "to": end})
        item["node" if node else "edge"] = node or edge
        item.update(tone=tone, title=title, text=text)
        item["evidence"] = dict(at=end if evidence is None else int(evidence))
        out.append(item)

    first_crash, last_crash = facts.first("crash"), facts.last("crash")
    if first_crash is not None:
        cause("event-lost", "bad", ["The event is lost", "Событие потеряно"],
              ["The service saved the order and crashed before it published. Orders left without an event: {lost}.",
               "Сервис сохранил заказ и упал до публикации. Заказов без события: {lost}."],
              first_crash, last_crash + RECENT_BAD, node="orders", evidence=duration)
        cause("no-event", "bad", ["Nothing travels this way", "По этой связи ничего не идёт"],
              ["The broker log holds {published} events for {saved} saved orders. Shipping misses {unheard} "
               "{unheard|order|orders} and cannot know it.",
               "В журнале брокера {published} событий на {saved} сохранённых заказов. Доставка не знает о "
               "заказах: {unheard}, и узнать не может."],
              first_crash, duration, edge="orders-broker", evidence=duration)
    if mode == "db-first":
        return out

    if totals["lost"] == 0 and facts.n("commit_outbox"):
        cause("saved-together", "good", ["Saved together", "Сохранено вместе"],
              ["The order and its outbox row commit in one transaction. {saved} orders saved, {lost} events lost.",
               "Заказ и строка outbox сохраняются одной транзакцией. Заказов: {saved}, потерянных событий: {lost}."],
              facts.first("commit_outbox"), facts.last("marked") or duration, node="db", evidence=duration)
    marks = [s for s in samples if s["series"]["backlog"] >= BACKLOG_WARN]
    if facts.n("refused") and marks:
        peak = max(marks, key=lambda s: s["series"]["backlog"])
        stop = next((s["t"] for s in samples if s["t"] > marks[0]["t"] and s["series"]["backlog"] < BACKLOG_WARN),
                    duration)
        cause("broker-down", "warn", ["The broker is down for a moment", "Брокер ненадолго недоступен"],
              ["The broker refused {refused} publishes. Up to {backlog} {backlog|row|rows} waited in the outbox "
               "and none was lost.",
               "Брокер отказал в публикации {refused} {refused|раз|раза|раз}. В outbox ждали до {backlog} "
               "{backlog|строки|строк|строк}, ни одна не потеряна."],
              marks[0]["t"], stop, node="db", evidence=peak["t"])
    if facts.n("stored_again"):
        start = min(x for x in (facts.first("relay_crash"), facts.first("ambiguous"),
                                facts.first("relay_timeout")) if x is not None)
        cause("republish", "bad" if config["dedup"] is False else "warn",
              ["The relay publishes again", "Ретранслятор публикует снова"],
              ["{relay_crashes} relay crashes and {ambiguous} late broker replies made the relay publish a row "
               "again. The log holds {log_repeats} repeated events.",
               "Сбоев ретранслятора: {relay_crashes}, поздних ответов брокера: {ambiguous}. Из-за них строка "
               "публиковалась снова, повторов в журнале: {log_repeats}."],
              start, facts.last("stored_again") + RECENT_BAD, node="relay", evidence=duration)
    if facts.n("extra"):
        cause("second-shipment", "bad", ["Applied twice", "Применено дважды"],
              ["Shipping got {duplicates} repeated deliveries and applied each one again: {extra} extra shipments.",
               "Доставка получила повторных доставок: {duplicates}, и применила каждую заново. Лишних "
               "отправлений: {extra}."],
              facts.first("extra"), duration, node="shipping", evidence=duration)
    if facts.n("skipped") and not facts.n("extra"):
        cause("event-id-kept", "good", ["The event ID is remembered", "Идентификатор события запомнен"],
              ["Shipping stores each event ID with its effect. It skipped {skipped} repeated deliveries: "
               "{extra} extra shipments.",
               "Доставка записывает идентификатор события вместе с эффектом. Пропущено повторных доставок: "
               "{skipped}, лишних отправлений: {extra}."],
              facts.first("skipped"), duration, node="shipping", evidence=duration)
        cause("still-repeated", "warn", ["Deliveries still repeat", "Доставки всё равно повторяются"],
              ["The broker still delivered {duplicates} events twice. A crash can come before any "
               "acknowledgement.",
               "Брокер всё равно доставил дважды событий: {duplicates}. Сбой может случиться до любого "
               "подтверждения."],
              facts.first("seen"), duration, edge="broker-shipping", evidence=duration)
    return out


# ---------------------------------------------------------- the run

def run_id(preset):
    return preset if preset in FLOW_PRESETS else "custom"


def build_run(trace, config, preset, t0, end, live=False):
    """One run of the recording. `end` is the last moment seen, in the services' monotonic seconds."""
    notes = timeline(trace)
    facts = Facts(notes, t0)
    mode = config["mode"]
    last = max([(end - t0) * 1000.0] + [(n[0] - t0) * 1000.0 for n in notes]) if notes else (end - t0) * 1000.0
    duration = int(round(last)) + (0 if live else 20)
    duration = max(duration, 5 * STEP)
    samples = [sample_at(facts, t, mode) for t in sample_grid(duration)]
    totals = totals_of(facts, samples, notes)
    failures = [x for x in (facts.first("crash"), facts.first("refused"), facts.first("relay_timeout"),
                            facts.first("relay_crash"), facts.first("consumer_crash")) if x is not None]
    first_failure = min(failures) if failures else c.LEAD * 1000.0
    shown = dict(mode=mode, dedup=config["dedup"], order_crash=config["order_crash"], rollback=config["rollback"],
                 ambiguous=config["ambiguous"], relay_crash=config["relay_crash"],
                 consumer_crash=config["consumer_crash"], outage=config["outage"])
    run = dict(id=run_id(preset), label=T.RUN_LABELS[preset], role=ROLES[preset], config=shown,
               duration=duration,
               trigger=dict(t=int(round(first_failure)), label=T.TRIGGERS[preset]),
               samples=samples, requests=pick_requests(facts, mode, duration if live else None),
               causes=causes_of(facts, samples, totals, mode, duration, config), totals=totals)
    if live:
        run.update(live=True, now=duration)
    return run


# ------------------------------------------------------------ document

def topology():
    nodes = [
        dict(id="orders", kind="service", label=T.NODES["orders"], col=0, row=1, gauges=T.GAUGES["orders"]),
        dict(id="db", kind="database", label=T.NODES["db"], col=1, row=0, gauges=T.GAUGES["db"]),
        dict(id="relay", kind="worker", label=T.NODES["relay"], col=2, row=0, gauges=T.GAUGES["relay"]),
        dict(id="broker", kind="broker", label=T.NODES["broker"], col=2, row=1, gauges=T.GAUGES["broker"]),
        dict(id="shipping", kind="service", label=T.NODES["shipping"], col=3, row=1, gauges=T.GAUGES["shipping"]),
    ]
    edges = [
        {"id": "orders-db", "from": "orders", "to": "db", "label": T.EDGES["orders_db"]},
        {"id": "orders-broker", "from": "orders", "to": "broker", "label": T.EDGES["orders_broker"]},
        {"id": "db-relay", "from": "db", "to": "relay", "label": T.EDGES["db_relay"]},
        {"id": "relay-broker", "from": "relay", "to": "broker", "label": T.EDGES["relay_broker"]},
        {"id": "broker-shipping", "from": "broker", "to": "shipping", "label": T.EDGES["broker_shipping"]},
    ]
    return dict(nodes=nodes, edges=edges)


def vocab():
    out = {}
    for key, (text, tone) in T.VOCAB.items():
        out[key] = dict(text=text, **({"tone": tone} if tone else {}))
    return out


def metrics():
    out = []
    for key, (label, better, chart, top) in T.METRICS.items():
        item = dict(key=key, label=label, better=better, chart=chart)
        if top:
            item["max"] = top
        out.append(item)
    return out


COMPARE = [
    dict(before="db-first", after="outbox", metrics=["lost", "backlog", "duplicates", "extra"]),
    dict(before="outbox", after="dedup", metrics=["duplicates", "extra", "shipments", "lost"]),
]


def find(run, pair):
    return next((q for q in run["requests"] if q.get("pair") == pair), None)


def when(request, kind, default=None):
    event = next((e for e in request["events"] if e["type"] == kind), None) if request else None
    return event["t"] if event else default


def cause_of(run, cid):
    return next((x for x in run["causes"] if x["id"] == cid), None)


def questions(runs):
    by = {r["id"]: r for r in runs}
    out = []
    first, outbox, dedup = by.get("db-first"), by.get("outbox"), by.get("dedup")
    if first and find(first, "lost-1"):
        twin = outbox and find(outbox, "lost-1")
        item = dict(
            id="after-the-commit", run="db-first", t=first["trigger"]["t"],
            prompt=["An order arrives. The service commits it and crashes before it publishes the event. "
                    "Will shipping ever hear about this order?",
                    "Приходит заказ. Сервис фиксирует его и падает до публикации события. "
                    "Узнает ли доставка об этом заказе?"],
            choices=[dict(id="yes", label=["Yes, the broker finds the order in the database",
                                           "Да, брокер найдёт заказ в базе"]),
                     dict(id="no", label=["No, nothing remembers that an event is owed",
                                          "Нет, никто не помнит, что событие нужно отправить"])],
            answer="no", check=dict(run="db-first", metric="lost", op=">=", value=6),
            explain=["{lost} orders were saved and never published. The database has them, the broker does not.",
                     "Сохранено заказов без события: {lost}. База их помнит, брокер — нет."])
        if twin:
            item["then"] = dict(run="outbox", t=when(twin, "commit_outbox", 0))
        out.append(item)
    if outbox and cause_of(outbox, "broker-down"):
        out.append(dict(
            id="broker-down", run="outbox", t=outbox["trigger"]["t"],
            prompt=["The broker refuses publishes and orders keep arriving. Where do their events wait?",
                    "Брокер отказывает в публикации, а заказы продолжают приходить. Где ждут их события?"],
            choices=[dict(id="outbox", label=["In the outbox table, saved with each order",
                                              "В таблице outbox, вместе с каждым заказом"]),
                     dict(id="dropped", label=["They are dropped until the broker returns",
                                               "Их отбрасывают, пока брокер не вернётся"])],
            answer="outbox", check=dict(run="outbox", metric="backlog", op=">=", value=4),
            explain=["Up to {backlog} rows waited in the outbox and {lost} events were lost.",
                     "В outbox ждали до {backlog} строк, потеряно событий: {lost}."]))
    if outbox and find(outbox, "dup-relay"):
        item = dict(
            id="relay-restart", run="outbox", t=when(find(outbox, "dup-relay"), "commit_outbox", 0),
            prompt=["What if the relay publishes a row and crashes before marking it sent? What will it do after the "
                    "restart?",
                    "Допустим, ретранслятор опубликует строку и упадёт до отметки «отправлено». Что он сделает после "
                    "перезапуска?"],
            choices=[dict(id="again", label=["It publishes the row again", "Опубликует строку ещё раз"]),
                     dict(id="skip", label=["It knows the row went out and skips it",
                                            "Поймёт, что строка ушла, и пропустит её"])],
            answer="again", check=dict(run="outbox", metric="relay_replays", op=">=", value=2),
            explain=["The relay crashed {relay_crashes} times after publishing. After {relay_replays} of them it "
                     "published the same event again.",
                     "Ретранслятор падал после публикации раз: {relay_crashes}. После {relay_replays} из них он "
                     "опубликовал то же событие ещё раз."])
        twin = dedup and find(dedup, "dup-relay")
        if twin:
            item["then"] = dict(run="dedup", t=when(twin, "relay_crash", 0))
        out.append(item)
    if outbox and find(outbox, "dup-consumer"):
        item = dict(
            id="second-delivery", run="outbox", t=when(find(outbox, "dup-consumer"), "deliver_again", 0),
            prompt=["The broker delivers an event a second time. Shipping does not use the event ID to "
                    "skip a repeat. What does it do?",
                    "Брокер доставляет событие второй раз. Доставка не использует идентификатор события, "
                    "чтобы пропустить повтор. Что она сделает?"],
            choices=[dict(id="second", label=["Creates a second shipment", "Создаст второе отправление"]),
                     dict(id="skip", label=["Notices the repeat and skips it", "Заметит повтор и пропустит"])],
            answer="second", check=dict(run="outbox", metric="extra", op=">=", value=6),
            explain=["{duplicates} deliveries repeated an event and shipping created {extra} extra shipments.",
                     "Повторных доставок: {duplicates}. Доставка создала лишних отправлений: {extra}."])
        twin = dedup and find(dedup, "dup-consumer")
        if twin:
            item["then"] = dict(run="dedup", t=when(twin, "deliver_again", 0))
        out.append(item)
    if dedup and find(dedup, "dup-consumer"):
        item = dict(
            id="remembered-id", run="dedup", t=when(find(dedup, "dup-consumer"), "deliver_again", 0),
            prompt=["Shipping now stores each event ID with its effect. A repeated delivery arrives. "
                    "What changes?",
                    "Доставка теперь записывает идентификатор события вместе с эффектом. Приходит повторная "
                    "доставка. Что изменилось?"],
            choices=[dict(id="stopped", label=["The broker no longer repeats deliveries",
                                               "Брокер больше не повторяет доставки"]),
                     dict(id="harmless", label=["The delivery still arrives, but changes nothing",
                                                "Доставка всё равно приходит, но ничего не меняет"])],
            answer="harmless", check=dict(run="dedup", metric="skipped", op=">=", value=6),
            explain=["{skipped} repeated deliveries arrived and all were skipped: {extra} extra shipments.",
                     "Повторных доставок пришло {skipped}, все пропущены. Лишних отправлений: {extra}."])
        twin = outbox and find(outbox, "dup-consumer")
        if twin:
            item["then"] = dict(run="outbox", t=when(twin, "deliver_again", 0))
        out.append(item)
    return out


def story(runs, asked=()):
    by = {r["id"]: r for r in runs}
    cues = []

    def cue(step, run, pair):
        request = by.get(run) and find(by[run], pair)
        if not request:
            return
        begin = max(0, request["events"][0]["t"] - 300)
        # Story skips predictions before the step starts, so start at the run's first question.
        begin = min([begin] + [q["t"] for q in asked if q["run"] == run])
        stop = min(by[run]["duration"], request["events"][-1]["t"] + 900)
        cues.append(dict(step=step, run=run, t=begin, select=request["id"], until=max(stop, begin + 1)))

    cue("gap", "db-first", "lost-1")
    cue("replay", "outbox", "dup-relay")
    cue("dedup", "dedup", "dup-relay")
    return cues


def ordered(runs):
    return sorted(runs, key=lambda r: FLOW_PRESETS.index(r["id"]))


def document(runs, source="panel", recorded=None):
    runs = ordered(runs)
    wanted = {r["id"] for r in runs}
    compare = [x for x in COMPARE if x["before"] in wanted and x["after"] in wanted]
    return dict(schema=1, slug=SLUG, recorded=recorded or date.today().isoformat(), source=source,
                topology=topology(), vocab=vocab(), metrics=metrics(), runs=runs, compare=compare,
                questions=(asked := questions(runs)), story=story(runs, asked))


def merged(panel_runs, only=None):
    """Recorded runs, replaced by the runs this panel has made since it started."""
    recording = json.loads(RECORDING.read_text()) if RECORDING.exists() else None
    runs = {}
    for run in (recording or {}).get("runs", []):
        runs[run["id"]] = dict(run, source="recording")
    for run in panel_runs:
        runs[run["id"]] = dict(run, source="panel")
    if only:
        runs = {k: v for k, v in runs.items() if k == only}
    return document(list(runs.values()), recorded=(recording or {}).get("recorded"))


def recording_document(runs):
    return document([dict(run, source="recording") for run in runs], source="record_flow.py")
