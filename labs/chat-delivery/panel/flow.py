"""Collect flow state as the chat experiment executes on its model clock."""
from panel.experiment import PRIMARY_DEVICE, TRACE_DEVICES
from panel.flow_text import DEVICES, PRESET_LABELS


SAMPLE_MS = 100
STEP_TICKS = 3
TAIL_TICKS = 5


class DeliveryPath:
    def __init__(self, device, message, retry):
        self.device = device
        self.message = message
        self.retry = retry
        self.seq = None
        self.events = []
        self.acked = False
        self.missed = False
        self.duplicate = False
        self.reused = False
        self.delivered = False
        self.outcome = None

    def event(self, t, event_type, at, to=None, **data):
        event = {"t": t, "type": event_type, "at": at, "data": {"message": self.message, **data}}
        if to is not None:
            event["to"] = to
        if self.seq is not None:
            event["data"]["seq"] = self.seq
        self.events.append(event)

    def end(self, t, event_type, outcome, at=None, to=None):
        self.event(t, event_type, at or self.device, to)
        self.events[-1]["end"] = True
        self.outcome = outcome

    def finish_delivery(self, t):
        if self.duplicate:
            self.end(t, "duplicate", "duplicate")
        else:
            self.end(t, "device-has-row", "ok")

    def as_request(self):
        en, ru = DEVICES[self.device]
        action = ["Retry of", "Повтор"] if self.retry else ["Message", "Сообщение"]
        label = [f"{word} {self.message} · {device}" for word, device in zip(action, (en, ru))]
        summaries = {
            "ok": ["The device received the message.", "Устройство получило сообщение."],
            "duplicate": ["The retry put an extra copy on the device.", "Из-за повтора на устройстве появился дубль."],
            "late": ["The device caught up from the log.", "Устройство дочитало сообщение из журнала."],
            "dropped": ["The device missed the live notification.", "Устройство пропустило уведомление."],
        }
        summary = summaries[self.outcome]
        if self.reused:
            summary = ["The retry reused the original row.", "Повтор вернул исходную запись."]
        path_id = f"{self.message.lower()}{'-retry' if self.retry else ''}-{self.device}"
        rank = (0 if self.retry or self.message == "B" else 1 if self.message == "D" else 2)
        return {"id": path_id, "pair": path_id, "label": label, "outcome": self.outcome,
                "summary": summary, "rank": 3 * TRACE_DEVICES.index(self.device) + rank, "events": self.events}


class FlowTrace:
    def __init__(self, preset):
        self.preset = preset
        self.active = True
        self.t = 0
        self.samples = []
        self.paths = []
        self.current = {}
        self.by_seq = {}
        self.received_ids = {device: [] for device in TRACE_DEVICES}
        self.edges = {edge: {"out": 0, "back": 0} for edge in ("send", "storage", *TRACE_DEVICES)}
        self.online = True
        self.pending = 0
        self.totals = dict.fromkeys(("attempts", "stored", "delivered", "duplicates", "missing", "lost_acks",
                                    "reused", "replayed", "missed_signals"), 0)
        self.trigger = None

    def observe(self, frame, observations):
        kind = frame["event"]
        seq = frame.get("seq")
        self.online = frame["online"]
        self.pending = sum(value is None for value in frame["sender"].values())
        self.totals.update(attempts=frame["attempts"], stored=len(frame["stored"]), delivered=len(frame["delivered"]),
                           duplicates=frame["duplicates"], missing=len(frame["missing"]))
        if kind in ("send", "retry"):
            self.start_attempt(frame["id"], retry=kind == "retry")
        elif kind in ("commit", "reuse"):
            self.store_attempt(seq, reused=kind == "reuse")
        elif kind in ("ack", "ack-lost"):
            self.ack(lost=kind == "ack-lost")
        elif observations is not None and kind == "read-history":
            self.history(frame["cursor"], observations)
        elif observations is not None:
            self.signal(seq, observations)
        elif kind == "reconnect":
            self.trigger = {"t": self.t, "label": ["Devices reconnect after the preset disconnects them",
                                                  "Устройства снова в сети после отключения по сценарию"]}

    def start_attempt(self, message, retry):
        self.current = {device: DeliveryPath(device, message, retry) for device in TRACE_DEVICES}
        self.paths.extend(self.current.values())
        self.edges["send"]["out"] += 1
        self.edges["storage"]["out"] += 1
        for path in self.current.values():
            path.event(self.t, "retry" if retry else "send", "sender", "gateway")
            path.event(self.t, "write", "gateway", "log")

    def store_attempt(self, seq, reused):
        self.edges["storage"]["back"] += 1
        if reused:
            self.totals["reused"] += 1
        else:
            self.by_seq[seq] = self.current
        for path in self.current.values():
            path.seq = seq
            path.reused = reused
            path.event(self.t, "reuse" if reused else "commit", "log", "gateway")

    def ack(self, lost):
        if lost:
            self.totals["lost_acks"] += 1
            self.trigger = {"t": self.t, "label": ["The preset drops the ACK", "Сценарий имитирует потерю подтверждения"]}
        else:
            self.edges["send"]["back"] += 1
        for path in self.current.values():
            path.acked = True
            if path.reused:
                path.end(self.t, "dedup-ack", "ok", "gateway", "sender")
            else:
                path.event(self.t, "ack-lost" if lost else "ack", "gateway", None if lost else "sender")
                if path.delivered:
                    path.finish_delivery(self.t)

    def signal(self, seq, outcomes):
        for device, result in outcomes.items():
            path = self.by_seq[seq][device]
            self.edges[device]["out"] += 1
            path.event(self.t, "notify", "gateway", device)
            if result == "missed-signal":
                path.missed = True
                if device == PRIMARY_DEVICE:
                    self.totals["missed_signals"] += 1
                path.event(self.t, "missed", device)
            elif result == "deliver":
                path.duplicate = path.message in self.received_ids[device]
                self.received_ids[device].append(path.message)
                path.delivered = True
                path.event(self.t, "receive", device)
                if path.acked:
                    path.finish_delivery(self.t)
            else:
                path.end(self.t, "ignored", "ok")

    def history(self, cursor, replayed):
        self.totals["replayed"] = len(replayed[PRIMARY_DEVICE])
        for device, rows in replayed.items():
            self.edges[device]["back"] += 1
            self.edges["storage"]["out"] += 1
            self.edges["storage"]["back"] += len(rows)
            self.edges[device]["out"] += len(rows)
            for seq in rows:
                path = self.by_seq[seq][device]
                path.event(self.t, "read", device, "gateway", cursor=cursor)
                path.event(self.t, "history-query", "gateway", "log", cursor=cursor)
                path.event(self.t, "history-row", "log", "gateway")
                path.event(self.t, "history-delivery", "gateway", device)
                self.received_ids[device].append(path.message)
                path.delivered = True
                if path.missed:
                    path.end(self.t, "recovered", "late")

    def sample(self):
        totals = self.totals
        nodes = {
            "sender": {"pending": self.pending, "state": "warn" if self.pending else "ok"},
            "gateway": {"lost_acks": totals["lost_acks"],
                        "state": "warn" if totals["lost_acks"] and self.pending else "ok"},
            "log": {"stored": totals["stored"], "missing": totals["missing"],
                    "state": "warn" if totals["missing"] else "ok"},
        }
        for device, received in self.received_ids.items():
            if totals["duplicates"] or not self.online:
                state = "bad"
            elif totals["missing"]:
                state = "warn"
            else:
                state = "ok"
            nodes[device] = {"online": int(self.online), "received": len(received), "state": state}
        self.samples.append({
            "t": self.t, "nodes": nodes, "edges": {edge: dict(counts) for edge, counts in self.edges.items()},
            "series": {key: totals[key] for key in ("attempts", "duplicates", "missing", "reused",
                                                   "replayed", "missed_signals")},
        })

    def causes(self):
        rules = {
            "duplicate": ("duplicates", PRIMARY_DEVICE, "bad",
                          ["Duplicate on the device", "Дубль на устройстве"],
                          ["The retry left {duplicates} extra {duplicates|copy|copies} on the phone.",
                           "После повтора на телефоне {duplicates|появилась|появились|появилось} {duplicates} {duplicates|лишняя копия|лишние копии|лишних копий}."]),
            "dedup": ("reused", "log", "good",
                      ["The unique key matches", "Уникальный ключ совпал"],
                      ["SQLite reused {reused} {reused|row|rows} when the send was retried.",
                       "При повторе SQLite вернула {reused} {reused|готовую запись|готовые записи|готовых записей}."]),
            "live-only": ("missed_signals", PRIMARY_DEVICE, "bad",
                          ["The preset disconnects the phone", "Сценарий отключает телефон"],
                          ["The phone missed the live signal while {missing} saved {missing|row was|rows were} still waiting.",
                           "Телефон пропустил уведомление: {missing} {missing|сохранённой записи|сохранённых записей|сохранённых записей} на нём нет."]),
            "catch-up": ("replayed", PRIMARY_DEVICE, "good",
                         ["History fills the gap after the scripted disconnect", "После отключения по сценарию помогает история"],
                         ["The phone read {replayed} {replayed|row|rows} in order from history.",
                          "Телефон по порядку дочитал из истории {replayed} {replayed|запись|записи|записей}."]),
        }
        metric, node, tone, title, caption = rules[self.preset]
        causes = []
        first = next((sample for sample in self.samples if sample["series"][metric] > 0), None)
        if first and first["t"] < self.t:
            causes.append({"id": metric, "from": first["t"], "to": self.t, "node": node, "tone": tone,
                           "title": title, "text": caption,
                           "evidence": {"series": metric, "at": first["t"]}})
        lost = next((sample for sample in self.samples if sample["nodes"]["gateway"]["lost_acks"] > 0), None)
        if lost and lost["t"] < self.t:
            confirmed = next((sample["t"] for sample in self.samples
                              if sample["t"] > lost["t"] and sample["nodes"]["sender"]["pending"] == 0), self.t)
            causes.append({"id": "lost-ack", "from": lost["t"], "to": confirmed, "edge": "send", "tone": "warn",
                           "title": ["The preset drops the ACK after commit", "Сценарий убирает подтверждение после записи"],
                           "text": ["The row is stored while the sender waits for an ACK.",
                                    "Запись уже сохранена, а отправитель ещё ждёт подтверждения."]})
        return sorted(causes, key=lambda cause: cause["from"])

    def finish(self):
        for path in self.paths:
            if path.missed and path.outcome is None:
                path.end(self.t, "missing", "dropped")
        self.active = False

    def as_run(self, source):
        run = {
            "id": self.preset, "label": PRESET_LABELS[self.preset],
            "role": "before" if self.preset in ("duplicate", "live-only") else "after",
            "config": {"injected": True, "idempotencyKey": self.preset != "duplicate", "historySync": self.preset == "catch-up",
                       "devices": len(TRACE_DEVICES), "sampleMs": SAMPLE_MS},
            "duration": self.t, "samples": self.samples, "totals": self.totals, "source": source,
            "requests": [path.as_request() for path in self.paths if path.outcome is not None],
            "causes": self.causes(),
        }
        if self.trigger:
            run["trigger"] = self.trigger
        if self.active:
            run["live"] = True
            run["now"] = self.t
        return run
