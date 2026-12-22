"""Control plane and open-loop load generator. All measurements are local to one run."""
import asyncio
import itertools
import math
import random
import time
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

from lab import config as c, wire
from lab.flow import FlowRun, PRESETS as FLOW_PRESETS, dataset
from lab.stats import Series

app = FastAPI()
app.mount("/guide", StaticFiles(directory=Path(__file__).resolve().parents[2] / "guide"), name="guide")
PAGE = Path(__file__).with_name("index.html")
RECORDING = PAGE.parents[1] / "flow" / "flow.json"
gate = asyncio.Lock()
epoch = 0
ready = False
run = None
task = None
series = Series()
traces = {}
flow_runs = {}
flow = None


@app.get("/", response_class=HTMLResponse)
async def index():
    page = PAGE.read_text()
    if c.overrides:
        # Narration and the guided diagram describe the four-app baseline.
        # Keep the manual controls and measured charts for custom deployments.
        page = page.replace('<script type="module" src="/guide/walkthrough.js" data-lab="cache-stampede"></script>',
                            '<p class="hint">' + " · ".join(f"{k}={v}" for k, v in c.overrides.items()) + '</p>')
    return page


async def confirmed(service, message, field, expected):
    try:
        response = await wire.call(service, message)
        if response.get(field) == expected:
            return
    except (OSError, TimeoutError, ValueError):
        pass
    raise HTTPException(502, f"{service} did not confirm {message['op']}")


async def reset(at, observe=False):
    global epoch, ready, task, run, series, flow
    ready = False
    if task:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
    run, task, series = None, None, Series()
    flow = None
    epoch = time.monotonic()
    results = await asyncio.gather(*(
        confirmed(service, dict(op="reset", epoch=epoch, at=at, flow=observe), "epoch", epoch)
        for service in ("cache", "db", *c.APPS)
    ), return_exceptions=True)
    for result in results:
        if isinstance(result, Exception):
            raise result
    ready = True


def validate(patch):
    if not isinstance(patch, dict):
        raise HTTPException(422, "Switches must be an object")
    cfg = dict(c.DEFAULTS)
    for key, value in patch.items():
        if key in c.RANGES and type(value) in (int, float):
            lo, hi = c.RANGES[key]
            if lo <= value <= hi and math.isfinite(value) and (key != "limit" or type(value) is int):
                cfg[key] = value
                continue
        elif key in cfg and key not in c.RANGES and type(value) is bool:
            cfg[key] = value
            continue
        raise HTTPException(422, f"Invalid switch: {key}")
    return cfg


@app.post("/api/reset")
async def stop():
    async with gate:
        await reset(time.monotonic())
    return {"ok": True}


@app.post("/api/run")
async def start(body: dict):
    global run, task, ready, flow
    async with gate:
        if task and not task.done():
            raise HTTPException(409, "An experiment is already running")
        name = body.get("name")
        if isinstance(name, str) and name in c.PRESETS:
            trigger, patch = c.PRESETS[name]
        elif name == "custom" and body.get("trigger") in ("hot", "wave", "cold"):
            trigger, patch = body["trigger"], body.get("cfg", {})
        else:
            raise HTTPException(422, "Unknown experiment")
        cfg = validate(patch)
        at = time.monotonic() + c.LEAD
        await reset(at, name in FLOW_PRESETS)
        try:
            await confirmed("cache", dict(op="seed", epoch=epoch, trigger=trigger, at=at, cfg=cfg),
                            "ok", True)
        except HTTPException:
            ready = False
            raise
        run = dict(name=name, trigger=trigger, cfg=cfg, at=at, error=None, max_lag=0)
        flow = FlowRun(run, epoch, series) if name in FLOW_PRESETS else None
        task = asyncio.create_task(experiment(run, epoch, flow))
        return {"ok": True}


async def experiment(current, generation, capture):
    async def trigger():
        await asyncio.sleep(max(0, current["at"] - time.monotonic()))
        kind, cfg = current["trigger"], current["cfg"]
        if kind == "cold":
            await confirmed("cache", dict(op="flush", epoch=generation), "ok", True)
        elif kind == "hot" and not cfg["xfetch"]:
            await confirmed("cache", dict(op="expire", key=0, swr=cfg["swr"], epoch=generation),
                            "ok", True)
        # Wave and XFetch deadlines were seeded. Neither needs a second expiry.
    sampler = asyncio.create_task(capture.sample()) if capture else None
    try:
        async with asyncio.TaskGroup() as group:
            group.create_task(trigger())
            await generate(current, generation, group, capture)
        if capture:
            await collect_paths(current, generation, capture)
    except* HTTPException as errors:
        current["error"] = errors.exceptions[0].detail
    finally:
        if sampler:
            sampler.cancel()
            await asyncio.gather(sampler, return_exceptions=True)


async def generate(current, generation, group, capture):
    cfg, at = current["cfg"], current["at"]
    rng = random.Random(27)
    keys = range(c.KEYS)
    weights = [1 / (rank ** 1.1) for rank in range(1, c.KEYS + 1)]
    cumulative = list(itertools.accumulate(weights))
    when = at - c.LEAD
    index = 0
    while when < at + c.AFTER:
        when += rng.expovariate(cfg["rate"])
        if when >= at + c.AFTER:
            break
        await asyncio.sleep(max(0, when - time.monotonic()))
        sent = time.monotonic()
        current["max_lag"] = max(current["max_lag"], sent - when)
        key = rng.choices(keys, cum_weights=cumulative)[0]
        target = c.APPS[index % len(c.APPS)]
        # One new long-tail key every 20 reads, preserving the original four-app stream.
        batch, offset = divmod(index, c.COLD_READ_EVERY)
        if offset == batch % 4:
            key = c.KEYS + index
        series.start(math.floor(sent - at), key == 0)
        replica = index % len(c.APPS) + 1
        if capture:
            capture.sent(replica)
        trace = capture and capture.trace(when, key)
        group.create_task(user(target, key, sent, at, cfg, generation, index if trace else None, capture, replica))
        index += 1


async def user(target, key, sent, at, cfg, generation, tid, capture, replica):
    try:
        request = dict(op="read", key=key, sent=sent, epoch=generation, cfg=cfg)
        if tid is not None:
            request["tid"] = tid
        reply = await wire.call(target, request, timeout=c.REQUEST_TIMEOUT)
    except TimeoutError:
        reply = {"status": "timeout"}
    except (OSError, ValueError):
        reply = {"status": "unavailable"}
    if epoch == generation and reply["status"] != "old":
        second = math.floor(sent - at)
        latency = time.monotonic() - sent
        if tid is not None:
            status = reply["status"]
            end = status if status in ("timeout", "unavailable", "db_reject") else "received"
            series.paths[tid] = dict(api=replica, hot=key == 0,
                                     events=[[sent, "send"], *reply.get("steps", []), [sent + latency, end]])
        if capture:
            capture.received(replica, reply["status"], key, reply.get("from_lease", False))
        if second == 0 and key >= c.KEYS:
            series.cold_reads[key] = dict(app=c.APPS.index(target) + 1, status=reply["status"],
                                          ms=round(latency * 1000))
        series.add(second, reply["status"], latency, reply.get("age", 0),
                   key == 0, reply.get("from_lease", False))


@app.get("/api/stats")
async def stats():
    async with gate:
        db = {}
        if ready and run:
            try:
                db = await wire.call("db", dict(op="stats", epoch=epoch))
                if "rows" not in db:
                    raise ValueError("wrong epoch")
            except (OSError, ValueError, TimeoutError):
                raise HTTPException(502, "Database stats unavailable")
        view = dict(run, elapsed=time.monotonic() - run["at"], active=not task.done()) if run else None
        return dict(run=view, users=series.rows(), coldReads=series.cold_reads, db=db.get("rows", {}), hot=db.get("hot", {}),
                    defaults=c.DEFAULTS, capacity=c.CAPACITY, queue_limit=c.QUEUE,
                    hot_p99=series.hot_p99())


async def collect_paths(current, generation, capture):
    # The services share the host monotonic clock. Database work
    # outlives a caller timeout, so join its events after the run drains.
    try:
        paths, stats = await asyncio.gather(*(
            wire.call("db", dict(op=op, epoch=generation)) for op in ("paths", "stats")))
    except (OSError, ValueError, TimeoutError):
        current["error"] = "Could not collect request paths"
        return
    if generation != epoch:
        return
    flow_runs[current["name"]] = capture.view(series.paths, paths, stats)
    owner = None
    legacy_paths = {}
    for tid, trace in series.paths.items():
        start = trace["events"][0][0]
        if not 0 <= start - current["at"] < 1:
            continue
        events = sorted([*trace["events"], *paths.get(str(tid), [])], key=lambda event: event[0])
        legacy_paths[tid] = dict(trace, offset=round(1000 * (start - current["at"])),
                                 events=[[round(1000 * (stamp - start), 2), kind, *values]
                                         for stamp, kind, *values in events])
        for _, kind, *_ in events:
            if trace["hot"] and kind == "lease":
                owner = trace["api"]
    rows = series.rows().values()
    traces[current["name"]] = dict(
        paths=legacy_paths, owner=owner, attempts=stats["hot"].get("attempts", 0),
        queue=max((r["queue"] for r in stats["rows"].values()), default=0),
        reuse=sum(r.get("phone_reuse", 0) for r in rows),
        errors=sum(r.get(k, 0) - r.get("hot_" + k, 0) for r in rows
                   for k in ("timeout", "shed", "unavailable", "db_reject")))


@app.get("/api/traces")
async def latest_traces():
    return traces


@app.get("/trace", response_class=HTMLResponse)
async def replay():
    return PAGE.with_name("trace.html").read_text()


@app.get("/api/flow")
async def latest_flow():
    runs = dict(flow_runs)
    if flow and task and not task.done():
        runs[run["name"]] = flow.view(series.paths, active=True)
    return dataset([runs[name] for name in FLOW_PRESETS if name in runs])


@app.get("/flow/recording.json")
async def flow_recording():
    if not RECORDING.is_file():
        raise HTTPException(404, "Flow recording is unavailable")
    return FileResponse(RECORDING, media_type="application/json")
