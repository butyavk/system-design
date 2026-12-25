"""Flow schema data and measurements for the Kubernetes rollout panel."""

from datetime import date

from . import config as c

COMPARE = [
    {"before": "no-probes", "after": "graceful", "metrics": ["failed", "min_ready", "rollout_s"]},
    {"before": "graceful", "after": "low-limit", "metrics": ["failed", "restarts", "updated"]},
]
PRESET_IDS = ("no-probes", "graceful", "low-limit")
ROLES = {"no-probes": "before", "graceful": "after", "low-limit": "other"}
LABELS = {
    "no-probes": ["No probes, instant exit", "Без проверок, мгновенный выход"],
    "graceful": ["Readiness + preStop + graceful drain", "Readiness, preStop и плавное завершение"],
    "low-limit": ["Memory limit too low", "Слишком низкий лимит памяти"],
    "custom": ["Custom settings", "Свои настройки"],
}
POD_BOX = "pods"
# Requests sent at these times are traced in every run, so each has a twin.
TRACED_MS = (1500, 2400, 2700, 3000, 3300, 3700, 4300, 5200, 6500, 8000, 10000)


def node(node_id, kind, en, ru, col, row=0, **fields):
    return dict(id=node_id, kind=kind, label=[en, ru], col=col, row=row, **fields)


def gauge(key, en, ru, *, style="number", **fields):
    return dict(key=key, label=[en, ru], style=style, **fields)


def edge(edge_id, start, end, en, ru):
    return {"id": edge_id, "from": start, "to": end, "label": [en, ru]}


def pod_label(name):
    number = name.split("-")[1]
    version = "v1" if int(number) <= c.REPLICAS else "v2"
    return [f"Pod {number} · {version}", f"Копия {number} · {version}"]


TOPOLOGY = {
    "groups": {POD_BOX: [f"Pods: {c.REPLICAS} replicas, v1 → v2", f"Копии сервиса (pod): {c.REPLICAS}, v1 → v2"]},
    "nodes": [
        node("clients", "clients", "Clients", "Клиенты", 0),
        node("service", "gateway", "Service", "Сервис (Service)", 1,
             gauges=[gauge("endpoints", "Endpoints listed", "Адресов в списке"),
                     gauge("ready", "Can answer", "Могут ответить")]),
        node(POD_BOX, "service", "Pods", "Копии", 2),
        *(node(name, "service", *pod_label(name), 2, group=POD_BOX,
               gauges=[gauge("inflight", "In flight", "В работе"),
                       gauge("mem", "Memory, MiB", "Память, МиБ")])
          for name in c.PODS),
        node("controller", "worker", "Controller: kubelet + Deployment", "Контроллер: kubelet и Deployment", 1, 1,
             gauges=[gauge("updated", "New pods available", "Новых копий доступно",
                           style="slots", max=c.REPLICAS),
                     gauge("restarts", "Restarts", "Перезапуски")]),
    ],
    "edges": [
        edge("ingress", "clients", "service", "Requests", "Запросы"),
        edge("route", "service", POD_BOX, "Routed requests", "Запросы к копиям"),
        edge("probes", "controller", POD_BOX, "Probes and signals", "Проверки и сигналы"),
        edge("endpoints", "controller", "service", "Endpoint updates", "Изменения списка адресов"),
    ],
}


def vocab(en, ru, **fields):
    return dict(text=[en, ru], **fields)


VOCAB = {
    # User requests
    "send": vocab("A client sends a request to the Service.", "Клиент отправляет запрос в Service."),
    "route": vocab("The Service picks pod {pod} from its endpoint list.",
                   "Service выбирает pod {pod} из списка адресов."),
    "no-endpoints": vocab("The Service has no endpoints and answers 503.",
                          "В списке Service нет адресов, он отвечает 503.", tone="bad"),
    "served": vocab("The pod answers in {ms} ms.", "Pod отвечает за {ms} мс."),
    "cold": vocab("The pod is still warming up and answers 503.",
                  "Pod ещё прогревается и отвечает 503.", tone="bad"),
    "refused": vocab("Nobody listens on this pod any more: connection refused.",
                     "Этот pod уже не слушает: соединение отклонено.", tone="bad"),
    "dropped": vocab("The pod process exits with the request still in flight. The connection breaks.",
                     "Процесс pod завершается, не ответив. Соединение обрывается.", tone="bad"),
    "oom": vocab("The pod is OOMKilled with the request in flight. The connection breaks.",
                 "Pod убит за превышение памяти (OOMKilled), не ответив. Соединение обрывается.", tone="bad"),
    "timeout": vocab("No answer within the client timeout.", "Ответа нет за время ожидания клиента.", tone="bad"),
    "ok": vocab("The client gets 200 OK.", "Клиент получает 200 OK.", tone="good"),
    "failed": vocab("The client gets an error.", "Клиент получает ошибку.", tone="bad"),
    # Pod lifecycle, written by the controller
    "create": vocab("The Deployment creates the pod with the new version.",
                    "Deployment создаёт pod с новой версией."),
    "started": vocab("The container process is up and listening.", "Процесс контейнера запущен и слушает порт."),
    "ready-running": vocab("No readiness probe: a running container counts as ready at once.",
                           "Readiness-проверки нет: запущенный контейнер сразу считается готовым."),
    "probe-fail": vocab("Readiness probe failed: the pod is not ready.",
                        "Readiness-проверка не прошла: pod не готов.", tone="warn"),
    "ready-probe": vocab("Readiness probe passed after {fails} failed checks.",
                         "Readiness-проверка прошла после {fails} неудачных.", tone="good"),
    "endpoint-add": vocab("The Service proxies now send traffic here ({endpoints} endpoints).",
                          "Прокси Service теперь шлют сюда трафик (адресов: {endpoints})."),
    "endpoint-remove": vocab("The Service proxies stop sending traffic here ({endpoints} endpoints).",
                             "Прокси Service больше не шлют сюда трафик (адресов: {endpoints})."),
    "terminate": vocab("The Deployment deletes the old pod. Removal from the endpoints starts now.",
                       "Deployment удаляет старый pod. Удаление из списка адресов начинается сейчас."),
    "prestop": vocab("preStop hook: wait {wait} ms before SIGTERM.",
                     "Хук preStop: ждать {wait} мс до SIGTERM."),
    "sigterm": vocab("SIGTERM with {inflight} {inflight|request|requests} in flight.",
                     "SIGTERM: в работе {inflight} {inflight|запрос|запроса|запросов}."),
    "sigkill": vocab("Grace period of {grace} ms is over: SIGKILL.", "Отведённые {grace} мс истекли: SIGKILL.",
                     tone="bad"),
    "exit-clean": vocab("The process exits. No request was cut off.", "Процесс завершился. Ни один запрос не оборван.",
                        tone="good"),
    "exit-dropped": vocab("The process exits. {dropped} {dropped|request was|requests were} cut off.",
                          "Процесс завершился. {dropped|Оборван|Оборвано|Оборвано} {dropped} "
                          "{dropped|запрос|запроса|запросов}.", tone="bad"),
    "oomkilled": vocab("Memory {mem} MiB is over the {limit} MiB limit: the container is OOMKilled at once, "
                       "without SIGTERM.",
                       "Память {mem} МиБ выше лимита {limit} МиБ: контейнер сразу убит (OOMKilled), без SIGTERM.",
                       tone="bad"),
    "liveness-fail": vocab("Liveness probe failed {fails} {fails|time|times}: the kubelet stops the container "
                           "and will start it again.",
                           "Liveness-проверка не прошла {fails} {fails|раз|раза|раз}: kubelet останавливает контейнер "
                           "и запустит его снова.", tone="bad"),
    "backoff": vocab("CrashLoopBackOff: the container crashed again, the kubelet waits {delay} ms before the next start.",
                     "CrashLoopBackOff: контейнер снова упал, kubelet ждёт {delay} мс до следующего запуска.",
                     tone="warn"),
    "restart": vocab("The kubelet starts the container again: restart {restarts}.",
                     "kubelet снова запускает контейнер: перезапуск № {restarts}."),
    "available-now": vocab("No minReadySeconds: the pod counts as available at once.",
                           "minReadySeconds не задан: pod сразу считается доступным."),
    "available": vocab("Ready for {hold} ms: the pod counts as available.",
                       "Готов уже {hold} мс: pod считается доступным.", tone="good"),
    "stalled": vocab("The run ends with the pod still not available.", "Опыт закончился, а pod так и не стал доступным.",
                     tone="bad"),
}


def metric(key, en, ru, better, **fields):
    return dict(key=key, label=[en, ru], better=better, **fields)


METRICS = [
    metric("ready", "Endpoints that can answer", "Адреса, способные ответить", "higher", chart=True,
           max=c.REPLICAS + c.MAX_SURGE),
    metric("failed", "Failed requests", "Неудачные запросы", "lower", chart=True),
    metric("min_ready", "Fewest endpoints that could answer", "Минимум адресов, способных ответить", "higher"),
    metric("rollout_s", "Rollout time, s", "Время выкатки, с", "lower"),
    metric("restarts", "Container restarts", "Перезапуски контейнеров", "lower"),
    metric("updated", "New-version pods available", "Доступных копий новой версии", "higher"),
]


def question(question_id, run_id, prompt, yes, no, answer, check, explain, then=None):
    data = dict(id=question_id, run=run_id, t=c.TRIGGER_MS, prompt=prompt,
                choices=[dict(id="yes", label=yes), dict(id="no", label=no)], answer=answer,
                check=dict(run=run_id, **check), explain=explain)
    if then:
        data["then"] = dict(run=then, t=c.TRIGGER_MS)
    return data


def questions(by_id):
    result = [
        question("errors-no-probes", "no-probes",
                 ["The new version is applied now. Will users see errors during the update?",
                  "Новая версия применяется сейчас. Увидят ли пользователи ошибки во время обновления?"],
                 ["Yes, some requests fail", "Да, часть запросов упадёт"],
                 ["No, Kubernetes swaps pods safely by default", "Нет, Kubernetes по умолчанию меняет копии безопасно"],
                 "yes", dict(metric="failed", op=">", value=0),
                 ["{failed} requests failed: {cold} hit pods that were still warming up, "
                  "{refused} reached pods that had already exited, {dropped} were cut off in flight.",
                  "Неудачных запросов: {failed}. {cold} попали на копии, которые ещё прогревались, "
                  "{refused} пришли на уже завершившиеся, {dropped} оборвались на середине."],
                 then="graceful"),
        question("errors-graceful", "graceful",
                 ["Same update with readiness probes, a preStop wait and a graceful drain. Will users see errors?",
                  "То же обновление с readiness-проверкой, ожиданием в preStop и плавным завершением. Будут ли ошибки?"],
                 ["Yes, a pod swap always loses something", "Да, замена копий всегда что-то теряет"],
                 ["No, no request should fail", "Нет, ни один запрос не должен упасть"],
                 "no", dict(metric="failed", op="==", value=0),
                 ["{failed} failed requests out of {sent}. New pods joined only when ready; old pods left the "
                  "Service before SIGTERM.",
                  "Неудачных запросов: {failed} из {sent}. Новые копии вошли в Service только готовыми, "
                  "старые покинули его до SIGTERM."]),
        question("oom-finish", "low-limit",
                 ["The new version needs more memory than its limit under load. Will it finish rolling out?",
                  "Новой версии под нагрузкой нужно больше памяти, чем её лимит. Завершится ли выкатка?"],
                 ["Yes, after a few restarts", "Да, после нескольких перезапусков"],
                 ["No, it stalls with the old pods serving", "Нет, она застрянет, а работать будут старые копии"],
                 "no", dict(metric="updated", op="==", value=0),
                 ["{updated} new pods became available. The new pod was OOMKilled {crashes} {crashes|time|times} "
                  "and restarted {restarts} {restarts|time|times}: the first time at once, then after a growing "
                  "back-off. The old pods kept serving, so only {failed} of {sent} requests failed.",
                  "Доступных новых копий: {updated}. Новый pod убивали за память {crashes} {crashes|раз|раза|раз}, "
                  "перезапускали {restarts} {restarts|раз|раза|раз}: первый раз сразу, потом со всё более долгой "
                  "паузой. Старые копии продолжали работать, поэтому неудачных запросов всего {failed} из {sent}."]),
    ]
    before, after = by_id.get("no-probes"), by_id.get("graceful")
    if before and after and "rollout_s" in before["totals"]:
        result.insert(2, question(
            "slower-graceful", "graceful",
            ["Will the rollout take longer with the safe settings than without probes in run A?",
             "Будет ли выкатка с безопасными настройками дольше, чем без проверок в опыте A?"],
            ["Yes, each new pod must warm up and stay ready first", "Да, каждый новый pod должен прогреться и побыть готовым"],
            ["No, the probes run in parallel and cost nothing", "Нет, проверки идут параллельно и ничего не стоят"],
            "yes", dict(metric="rollout_s", op=">", value=before["totals"]["rollout_s"]),
            ["{rollout_s} s instead of {before.rollout_s} s: the update waits for every new pod.",
             "{rollout_s} с вместо {before.rollout_s} с: обновление ждёт каждый новый pod."]))
    return [q for q in result if q["run"] in by_id]


def document(runs, *, source, recorded=None, active=None):
    by_id = {run["id"]: run for run in runs}
    qs = []
    for q in questions(by_id):
        if q["run"] == active:
            continue
        if "then" in q and q["then"]["run"] not in by_id:
            q = {k: v for k, v in q.items() if k != "then"}
        qs.append(q)
    return dict(schema=1, slug="kubernetes-rollout", recorded=recorded or date.today().isoformat(),
                source=source, topology=TOPOLOGY, vocab=VOCAB, metrics=METRICS, runs=runs,
                compare=[p for p in COMPARE if p["before"] in by_id and p["after"] in by_id],
                questions=qs, story=story(runs))


def story(runs):
    """One walkthrough cue per run, opening on its most instructive request."""
    return [dict(step=run["id"], run=run["id"], t=0, until=run["duration"],
                 select=min(run["requests"], key=lambda r: r.get("rank", 99))["id"])
            for run in runs if run.get("requests")]


class FlowRun:
    """Collects one run's samples and replies; `export` turns them into a flow run."""

    def __init__(self, preset, settings):
        self.id = preset or "custom"
        self.settings = settings
        self.rows = {}           # serial -> (sent, pod, done, result)
        self.samples = []
        self.cluster = None
        self.min_ready = None
        self.sent = self.replied = self.routed = self.answered = 0
        self.failed = 0
        self.reasons = {}
        self.pod_counts = {}

    def started(self, cluster):
        self.cluster = cluster

    def reply(self, serial, sent, pod, done, result):
        self.rows[serial] = (sent, pod, done, result)
        self.replied += 1
        if pod:
            self.answered += 1
        if result != "ok":
            self.failed += 1
            self.reasons[result] = self.reasons.get(result, 0) + 1

    def sample(self, cluster, t):
        pods = cluster.pods
        self.sent = cluster.sent
        ready = sum(pods[name].can_serve() for name in cluster.view if name in pods)
        if cluster.rolled:
            self.min_ready = ready if self.min_ready is None else min(self.min_ready, ready)
        nodes = {
            "clients": {"state": "ok"},
            "service": {"endpoints": len(cluster.view), "ready": ready,
                        "state": "bad" if ready == 0 else "warn" if ready < len(cluster.view) else "ok"},
            "controller": {"updated": sum(p.available() for p in cluster.new_pods()),
                           "restarts": cluster.restarts,
                           "state": "bad" if cluster.deadline_at is not None else
                           "ok" if cluster.complete_at is not None else "warn" if cluster.rolled else "idle"},
        }
        for name in c.PODS:
            pod = pods.get(name)
            if pod is None:
                nodes[name] = {"state": "idle"}
                continue
            listed = name in cluster.view
            if pod.phase in ("pending", "gone"):
                state = "bad" if listed else "idle"
            elif pod.phase == "backoff" or (listed and not pod.can_serve()):
                state = "bad"
            elif pod.terminating or not pod.can_serve():
                state = "warn"
            else:
                state = "ok"
            reading = {"state": state, "inflight": pod.inflight, "mem": pod.mem if pod.alive() else 0}
            # Counters appear once they matter, which keeps the recording small.
            extra = {"cold": pod.counts["cold"], "refused": pod.counts["refused"],
                     "dropped": pod.counts["dropped"] + pod.counts["oom"], "probe_fails": pod.probe_fails,
                     "crashes": pod.crashes, "restarts": pod.restarts, "oom_mem": pod.oom_mem}
            reading.update((key, value) for key, value in extra.items() if value)
            if pod.sigterm_sent:
                reading.update(at_term=pod.at_term, dropped=extra["dropped"], refused=extra["refused"])
            nodes[name] = reading
        routed = sum(1 for row in self.rows.values() if row[1])
        self.samples.append(dict(
            t=t, nodes=nodes,
            edges={"ingress": {"out": self.sent, "back": self.replied},
                   "route": {"out": routed + sum(p.inflight for p in pods.values()), "back": routed},
                   "probes": {"out": cluster.probes + cluster.signals},
                   "endpoints": {"out": cluster.endpoint_updates}},
            series={"ready": ready, "failed": self.failed}))

    # ---- export ----

    def totals(self):
        cluster = self.cluster
        totals = dict(sent=len(self.rows), failed=self.failed, restarts=cluster.restarts if cluster else 0,
                      crashes=sum(p.crashes for p in cluster.pods.values()) if cluster else 0,
                      updated=sum(p.available() for p in cluster.new_pods()) if cluster else 0,
                      min_ready=self.min_ready if self.min_ready is not None else 0,
                      limit=self.settings["limit"], replicas=c.REPLICAS, warmup=c.WARMUP_MS,
                      endpoint_delay=c.ENDPOINT_DELAY_MS, prestop=c.PRESTOP_MS,
                      cold=self.reasons.get("cold", 0), refused=self.reasons.get("refused", 0),
                      dropped=self.reasons.get("dropped", 0), oom=self.reasons.get("oom", 0),
                      deadline_s=c.PROGRESS_DEADLINE_MS * c.TIME_SCALE // 1000)
        if cluster and cluster.complete_at is not None:
            totals["rollout_s"] = round((cluster.complete_at - c.TRIGGER_MS) / 1000, 1)
        return totals

    def notable(self):
        """Serials worth tracing: the first two failures of every kind and, for every pod that
        got SIGTERM, the first request it still had in flight then."""
        picked = {}
        for serial in sorted(self.rows):
            result = self.rows[serial][3]
            if result != "ok" and len(picked.setdefault(result, [])) < 2:
                picked[result].append(serial)
        for pod in self.cluster.pods.values() if self.cluster else ():
            term = next((t for t, kind, _ in pod.events if kind == "sigterm"), None)
            if term is not None:
                picked.setdefault("at-sigterm", []).extend(
                    [s for s in sorted(self.rows) if self.rows[s][1] == pod.name
                     and self.rows[s][0] <= term < self.rows[s][2]][:1])
        return {s for serials in picked.values() for s in serials}

    def user_request(self, serial, own_failures, elsewhere):
        sent, pod, done, result = self.rows[serial]
        number = pod.split("-")[1] if pod else None
        events = [dict(t=sent, type="send", at="clients", to="service")]
        if pod:
            events.append(dict(t=sent, type="route", at="service", to=POD_BOX, via=pod, data={"pod": int(number)}))
            if result == "ok":
                events.append(dict(t=done, type="served", at=POD_BOX, to="service", via=pod,
                                   data={"ms": done - sent}))
            else:
                events.append(dict(t=done, type=result, at=POD_BOX, to="service", via=pod))
        else:
            events.append(dict(t=done, type="no-endpoints", at="service"))
        ok = result == "ok"
        events.append(dict(t=done, type="ok" if ok else "failed", at="service", to="clients", end=True))
        summaries = {
            "ok": [f"Answered by pod {number} in {done - sent} ms", f"Ответил pod {number} за {done - sent} мс"],
            "cold": [f"503 from pod {number}: still warming up", f"503 от pod {number}: ещё прогревается"],
            "refused": [f"Pod {number} had exited: connection refused", f"Pod {number} уже завершился: соединение отклонено"],
            "dropped": [f"Cut off when pod {number} exited", f"Оборван при завершении pod {number}"],
            "oom": [f"Cut off when pod {number} was OOMKilled", f"Оборван, когда pod {number} убили за память"],
            "timeout": [f"No answer from pod {number}", f"Pod {number} не ответил"],
            "no-endpoints": ["No endpoints in the Service", "В Service нет адресов"],
        }
        return dict(id=str(serial), pair=f"req-{serial}", label=[f"Request {serial}", f"Запрос {serial}"],
                    outcome="ok" if ok else "timeout" if result == "timeout" else "error",
                    summary=summaries[result], rank=0 if serial in own_failures else 2 if serial in elsewhere else 3,
                    events=events)

    def lifecycle(self, pod, end_t, live=False):
        """A pod's life as one trace item: controller → pods events."""
        number = pod.name.split("-")[1]
        hold = c.MIN_READY_MS if self.settings["min_ready"] else 0
        events = []
        last = 0
        for t, kind, data in pod.events:
            entry = dict(t=max(t, last), at="controller", to=POD_BOX, via=pod.name)
            if kind == "ready":
                entry["type"] = "ready-probe" if data["probe"] else "ready-running"
                if data["probe"]:
                    entry["data"] = {"fails": data["fails"]}
            elif kind in ("endpoint-add", "endpoint-remove"):
                entry.update(type=kind, to="service", data=data)
                del entry["via"]
            elif kind == "exit":
                entry["type"] = "exit-dropped" if pod.counts["dropped"] else "exit-clean"
                entry["data"] = {"dropped": pod.counts["dropped"]}
            elif kind == "probe-fail":
                entry.update(type=kind, data=data)
            else:
                entry.update(type=kind, **({"data": data} if data else {}))
            events.append(entry)
            last = entry["t"]
        if pod.version == "v2" and pod.ready_since is not None and pod.available() and not pod.terminating:
            kind = "available" if hold else "available-now"
            events.append(dict(t=pod.ready_since + hold, type=kind, at="controller", to=POD_BOX, via=pod.name,
                               **({"data": {"hold": hold}} if hold else {})))
        events.sort(key=lambda e: e["t"])
        if pod.version == "v2" and not pod.available() and not live:
            events.append(dict(t=max(end_t, events[-1]["t"] if events else 0), type="stalled", at="controller",
                               to=POD_BOX, via=pod.name, end=True))
        elif events:
            events[-1]["end"] = True
        if pod.version == "v1":
            bad = pod.counts["dropped"] + pod.counts["refused"]
            label = [f"Pod {number} (v1) shuts down", f"Pod {number} (v1) завершается"]
            outcome = "dropped" if bad else "ok"
            summary = ([f"{pod.counts['dropped']} cut off, {pod.counts['refused']} refused after exit",
                        f"Оборвано: {pod.counts['dropped']}, отклонено после выхода: {pod.counts['refused']}"] if bad
                       else [f"Left the Service, finished {pod.at_term} in flight after SIGTERM, exited cleanly",
                             f"Вышел из Service, после SIGTERM доработал запросов: {pod.at_term}, завершился чисто"])
        else:
            label = [f"Pod {number} (v2) starts", f"Pod {number} (v2) запускается"]
            if pod.crashes:
                outcome = "error"
                why = (["OOMKilled", "Убит за память"] if pod.last_crash == "oom"
                       else ["Killed by its liveness probe", "Убит liveness-проверкой"])
                summary = [f"{why[0]}: {pod.crashes} {'crash' if pod.crashes == 1 else 'crashes'}, "
                           f"{pod.restarts} {'restart' if pod.restarts == 1 else 'restarts'}",
                           f"{why[1]}: падений {pod.crashes}, перезапусков {pod.restarts}"]
                if not pod.available():
                    summary = [summary[0] + ", not available", summary[1] + ", не доступен"]
            elif pod.counts["cold"]:
                outcome = "error"
                summary = [f"In the Service while cold: {pod.counts['cold']} answers were 503",
                           f"В Service ещё холодным: ответов 503 — {pod.counts['cold']}"]
            else:
                outcome = "ok"
                summary = ["Joined the Service only after its readiness probe passed",
                           "Вошёл в Service только после успешной readiness-проверки"]
        return dict(id=f"{pod.name}-life", pair=f"{pod.name}-life", label=label, outcome=outcome,
                    summary=summary, rank=1, events=events)

    def causes(self):
        cluster = self.cluster
        if cluster is None:
            return []
        rows = sorted(self.rows.values())
        found = []
        end = self.samples[-1]["t"] if self.samples else 0

        def failures(pod, kinds):
            return [done for sent, name, done, result in rows if name == pod and result in kinds]

        def after(t):
            """The first sample strictly after t: it already counts an event at t."""
            return next((s["t"] for s in self.samples if s["t"] > t), end)

        def add(cause_id, node, tone, start, stop, title, text, at=None):
            stop = min(max(stop, start + c.SAMPLE_MS), end)
            if stop <= start:
                return
            found.append({"id": cause_id, "from": start, "to": stop, "node": node, "tone": tone,
                          "title": title, "text": text, "evidence": {"series": "failed", "at": at or stop}})

        for pod in cluster.pods.values():
            name, number = pod.name, pod.name.split("-")[1]
            events = {kind: t for t, kind, _ in reversed(pod.events)}
            cold = failures(name, {"cold"})
            if cold:
                add(f"cold-{name}", name, "bad", cold[0], after(cold[-1]),
                    ["Not ready, but receiving traffic", "Не готов, но получает трафик"],
                    [f"Pod {number} is in the Service while it warms up: {{{name}.cold}} "
                     f"{{{name}.cold|request|requests}} got 503.",
                     f"Pod {number} уже в Service, хотя ещё прогревается: {{{name}.cold}} "
                     f"{{{name}.cold|запрос получил|запроса получили|запросов получили}} 503."],
                    at=after(cold[-1]))
            lost = failures(name, {"dropped", "refused"})
            if pod.version == "v1" and lost and "sigterm" in events:
                add(f"killed-{name}", name, "bad", events["sigterm"], after(lost[-1]),
                    ["Killed with requests in flight", "Убит с запросами в работе"],
                    [f"SIGTERM came before the Service let go of pod {number}. "
                     f"{{{name}.dropped}} {{{name}.dropped|request was|requests were}} cut off and "
                     f"{{{name}.refused}} refused.",
                     f"SIGTERM пришёл раньше, чем Service отпустил pod {number}. "
                     f"{{{name}.dropped|Оборван|Оборвано|Оборвано}} {{{name}.dropped}} "
                     f"{{{name}.dropped|запрос|запроса|запросов}}, отклонено ещё {{{name}.refused}}."],
                    at=after(lost[-1]))
            if pod.version == "v1" and not lost and "exit" in events and "terminate" in events:
                add(f"drained-{name}", name, "good", events["terminate"], events["exit"],
                    ["Out of the Service before SIGTERM", "Вне Service до SIGTERM"],
                    [f"Pod {number} left the endpoints first. SIGTERM found {{{name}.at_term}} "
                     f"{{{name}.at_term|request|requests}} in flight; the app finished {{{name}.at_term|it|them}}, and none failed.",
                     f"Pod {number} сначала вышел из списка адресов. При SIGTERM в работе было "
                     f"{{{name}.at_term}} {{{name}.at_term|запрос|запроса|запросов}}; приложение "
                     f"{{{name}.at_term|его|их|их}} доделало, ни один не упал."], at=after(events["exit"]))
            if (pod.version == "v2" and not cold and not pod.restarts and "endpoint-add" in events
                    and "create" in events):
                add(f"gated-{name}", name, "good", events["create"], events["endpoint-add"],
                    ["Joins only when ready", "Входит только готовым"],
                    [f"Pod {number} warmed up outside the Service: {{{name}.probe_fails}} readiness "
                     f"{{{name}.probe_fails|probe|probes}} failed before it got traffic.",
                     f"Pod {number} прогрелся вне Service: до первого запроса не "
                     f"{{{name}.probe_fails|прошла|прошли|прошли}} {{{name}.probe_fails}} "
                     f"{{{name}.probe_fails|readiness-проверка|readiness-проверки|readiness-проверок}}."])
            for index, (t, kind, data) in enumerate(e for e in pod.events if e[1] == "oomkilled"):
                add(f"oom-{name}-{index + 1}", name, "bad", max(0, t - c.SAMPLE_MS), t + c.SAMPLE_MS * 3,
                    ["OOMKilled", "Убит за память (OOMKilled)"],
                    [f"Pod {number} reached {{{name}.oom_mem}} MiB against a {{limit}} MiB limit and was "
                     f"killed at once. Crashes so far: {{{name}.crashes}}.",
                     f"Pod {number} дошёл до {{{name}.oom_mem}} МиБ при лимите {{limit}} МиБ и сразу убит. "
                     f"Падений пока: {{{name}.crashes}}."], at=after(t))
        oom = [t for p in cluster.pods.values() for t, kind, _ in p.events if kind == "oomkilled"]
        if oom and cluster.complete_at is None:
            add("old-serve", "service", "good", min(oom), end,
                ["Old pods keep serving", "Старые копии продолжают работать"],
                ["maxUnavailable is 0, so no old pod leaves until a new one is available. "
                 "{ready} endpoints still answer.",
                 "maxUnavailable равен 0: старый pod не уйдёт, пока новый не станет доступным. "
                 "Отвечают адресов: {ready}."], at=end)
        if cluster.deadline_at is not None:
            add("deadline", "controller", "bad", cluster.deadline_at, end,
                ["Rollout stalled", "Выкатка застряла"],
                ["No progress for the progress deadline ({deadline_s} s in real time): "
                 "the Deployment reports ProgressDeadlineExceeded and keeps the old pods.",
                 "Прогресса нет дольше крайнего срока ({deadline_s} с в реальном времени): "
                 "Deployment сообщает ProgressDeadlineExceeded и оставляет старые копии."], at=end)
        return sorted(found, key=lambda cause: (cause["from"], cause["id"]))

    def export(self, serials=(), live=False):
        cluster = self.cluster
        duration = max(1, self.samples[-1]["t"] if self.samples else 1)
        own = self.notable()
        wanted = sorted(({s for s in serials if s in self.rows} | own |
                         {t * c.RATE // 1000 for t in TRACED_MS if t * c.RATE // 1000 in self.rows}))
        requests = []
        if cluster:
            for pod in cluster.pods.values():
                if pod.version == "v2" or pod.events:
                    requests.append(self.lifecycle(pod, duration, live))
        user = [self.user_request(s, own, set(serials)) for s in wanted]
        user.sort(key=lambda r: (r["rank"], int(r["id"])))
        requests += user[:40 - len(requests)]
        for request in requests:
            for e in request["events"]:
                e["t"] = min(e["t"], duration)
            duration = max(duration, request["events"][-1]["t"])
        trigger = dict(t=c.TRIGGER_MS, label=["New version applied", "Применена новая версия"])
        config = dict(self.settings, replicas=c.REPLICAS, max_surge=c.MAX_SURGE,
                      max_unavailable=c.MAX_UNAVAILABLE, rate=c.RATE, service_ms=c.SERVICE_MS,
                      warmup_ms=c.WARMUP_MS, endpoint_delay_ms=c.ENDPOINT_DELAY_MS,
                      probe_period_ms=c.PROBE_PERIOD_MS, min_ready_ms=c.MIN_READY_MS,
                      prestop_ms=c.PRESTOP_MS, grace_ms=c.GRACE_MS, memory_mib=c.MEMORY,
                      slow_every=c.SLOW_EVERY, slow_ms=c.SLOW_MS, backoff_ms=c.BACKOFF_MS,
                      progress_deadline_ms=c.PROGRESS_DEADLINE_MS,
                      time_scale=c.TIME_SCALE, trigger_ms=c.TRIGGER_MS, duration_ms=c.MAX_MS)
        run = dict(id=self.id, label=LABELS[self.id], role=ROLES.get(self.id, "other"), source="panel",
                   config=config, duration=duration, trigger=trigger, samples=thin(self.samples),
                   requests=requests, causes=self.causes(), totals=self.totals())
        if live:
            run.update(live=True, now=duration)
        return run


def thin(samples, limit=400):
    if len(samples) <= limit:
        return samples
    step = len(samples) / limit
    return [samples[int(i * step)] for i in range(limit - 1)] + [samples[-1]]
