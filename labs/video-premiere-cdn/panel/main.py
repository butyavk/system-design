"""Run the model in lockstep and expose live measurements over HTTP."""
import asyncio
from collections import Counter, defaultdict, deque
from contextlib import asynccontextmanager
import logging
import math
from pathlib import Path
import time

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from lab import config as c
from lab.flow import RECORDING, FlowRun, TICK_MS, panel_document
from lab.player import Player
from lab.services import DIRECTORY
from lab.wire import call


def percentile(values, p):
    if values:
        return round(sorted(values)[math.ceil(len(values) * p) - 1] * c.TICK, 1)
    return None


class Panel:
    def __init__(self):
        self.epoch = 0
        self.task = None
        self.lock = asyncio.Lock()
        self.flow = None
        self.flow_runs = {}

    async def rpc(self, name, op, **fields):
        response = await call(DIRECTORY, name, op, timeout=20, epoch=self.epoch, **fields)
        if response.get("epoch") != self.epoch or "error" in response:
            raise RuntimeError(f"{name}: {response}")
        return response

    async def reset(self, settings, preset):
        self.epoch += 1
        self.settings, self.preset = settings, preset
        self.edges = c.EDGES[:int(settings["edges"])]
        self.services = (*self.edges, "shield", "origin", "dns")
        self.history = []
        self.summary = {}
        self.lag = 0
        self.error = None
        results = await asyncio.gather(*(self.rpc(name, "reset", settings=settings)
                                         for name in self.services), return_exceptions=True)
        failures = [f"{name}: {result or type(result).__name__}"
                    for name, result in zip(self.services, results) if isinstance(result, Exception)]
        if failures:
            self.error = "Reset failed: " + ", ".join(failures)
            raise RuntimeError(self.error)

    async def run(self, pace):
        players = [Player(i, self.settings) for i in range(c.VIEWERS)]
        inbox = defaultdict(list)
        window = deque(maxlen=10)
        totals = Counter()
        peak = Counter()
        previous_stalls = 0
        last_stale = None
        pre_event_played = pre_event_stalled = 0
        start = time.monotonic()
        flow = self.flow
        try:
            for tick in range(c.END):
                target = start + tick * pace
                if pace:
                    await asyncio.sleep(max(0, target - time.monotonic()))
                    self.lag = max(self.lag, time.monotonic() - target)

                replies = {msg["id"]: msg for msg in inbox["panel"]}
                new = defaultdict(list)
                t = tick * TICK_MS
                for player in players:
                    response = replies.get(player.number)
                    old_segment, was_stalling = player.segment, player.stalling
                    request = player.advance(tick, response)
                    flow.player_step(t, player, response, request, old_segment, was_stalling)
                    if request:
                        flow.packet(t, "panel", request)
                        new[request["to"]].append(request)

                # Preserve service order when routing simultaneous arrivals. The
                # host scheduler cannot reorder model events or change outcomes.
                results = await asyncio.gather(*(self.rpc(name, "tick", tick=tick, inbox=inbox[name])
                                                 for name in self.services), return_exceptions=True)
                stats = {}
                for name, result in zip(self.services, results):
                    if isinstance(result, Exception):
                        raise RuntimeError(f"{name} stopped at tick {tick}: {type(result).__name__} {result}")
                    stats[name] = result["metrics"]
                    flow.decisions(t, name, stats[name])
                    for message in result["messages"]:
                        flow.packet(t, name, message)
                        new[message["to"]].append(message)
                inbox = new

                origin = stats["origin"]
                edges = [stats[name] for name in self.edges]
                hits = sum(edge["hits"] for edge in edges)
                requests = sum(edge["requests"] for edge in edges)
                dead = sum(edge["dead"] for edge in edges)
                queries = stats["dns"]["queries"]
                first = [player.first for player in players if player.first is not None]
                played = Counter()
                for player in players:
                    played.update(player.played)
                stalls = sum(player.stalls for player in players)
                stalled = sum(player.stall_ticks for player in players)
                playback = played.total()
                if tick < c.EVENT:
                    pre_event_played, pre_event_stalled = playback, stalled
                post_event_stalled = stalled - pre_event_stalled
                post_event_time = playback - pre_event_played + post_event_stalled
                stall_share = 100 * stalled / (playback + stalled) if playback + stalled else None
                window.append((origin["requests"], origin["errors"], hits, requests,
                               stalls - previous_stalls, queries, dead))
                previous_stalls = stalls
                rate, errors, hit_count, edge_count, stall_rate, dns, dead_rate = map(sum, zip(*window))
                peak["oldest"] = max(peak["oldest"], round(origin["oldest"] * c.TICK, 1))
                peak["queue"] = max(peak["queue"], origin["queue"])
                peak["shield_wait"] = max(peak["shield_wait"], stats["shield"]["waiting"])
                totals["origin"] += origin["requests"]
                totals["errors"] += origin["errors"]
                totals["dead"] += dead
                if dead:
                    last_stale = round((tick - c.EVENT) * c.TICK, 1)
                if c.PREMIERE <= tick < c.PREMIERE + 10:
                    totals["launch"] += origin["requests"]
                if c.PREMIERE <= tick < c.EVENT:
                    totals["normal_dns"] += queries
                p50, p99 = percentile(first, .5), percentile(first, .99)
                warm = sum(edge["warm"] for edge in edges)
                unused = sum(edge["unused"] for edge in edges)
                quality = {name: round(100 * played[name] / playback, 1) if playback else None
                           for name in c.SIZES}
                self.history.append(dict(t=round(tick * c.TICK, 1), rate=rate, errors=errors,
                                         queue=origin["queue"], oldest=round(origin["oldest"] * c.TICK, 1),
                                         active=origin["active"], hit=round(100 * hit_count / edge_count, 1)
                                         if edge_count else None, p50=p50, p99=p99,
                                         stalls=stall_rate, stall_share=stall_share, dns=dns, dead=dead_rate,
                                         warm=warm / 1e6, shield_wait=stats["shield"]["waiting"], **quality))
                example = max((p for p in players if p.first is not None),
                              key=lambda p: p.first, default=None)
                self.summary = dict(dict.fromkeys(("launch", "errors", "dead", "queue", "shield_wait", "oldest"), 0)
                                    | totals | peak, p50=p50, p99=p99, started=len(first),
                                    completed=sum(p.played.total() == c.SEGMENTS * c.SEGMENT_TICKS
                                                  for p in players),
                                    stalls=round(stalls / c.VIEWERS, 2),
                                    stall_share=round(stall_share, 1) if stall_share is not None else None,
                                    post_event_stall=round(100 * post_event_stalled / post_event_time, 1)
                                    if post_event_time else None,
                                    last_stale=last_stale, warm=warm, unused=unused, quality=quality, keys=origin["by_key"],
                                    normal_dns=round(totals["normal_dns"] / ((c.EVENT - c.PREMIERE) * c.TICK), 1),
                                    example=dict(viewer=example.number + 1, first=round(example.first * c.TICK, 1),
                                                 hit=example.first_hit, errors=example.errors) if example else None)
                flow.observe(t, stats, players, edges, self.history[-1], self.summary)
        except Exception as exc:
            logging.exception("Experiment stopped")
            self.error = str(exc) or type(exc).__name__
        finally:
            if self.error is None and len(flow.samples) == c.END:
                self.flow_runs[flow.id] = flow.document()
            self.flow = None

    def state(self):
        return dict(epoch=self.epoch, settings=self.settings, preset=self.preset, error=self.error,
                    running=bool(self.task and not self.task.done()), history=self.history, summary=self.summary,
                    lag=round(self.lag, 3), premiere=c.PREMIERE * c.TICK, event=c.EVENT * c.TICK,
                    duration=c.END * c.TICK, capacity=c.SLOTS, queue_limit=c.QUEUE, viewers=c.VIEWERS)


panel = Panel()


@asynccontextmanager
async def lifespan(app):
    async with asyncio.timeout(30):
        for name in c.SERVICES:
            while True:
                try:
                    await call(DIRECTORY, name, "ping")
                    break
                except OSError:
                    await asyncio.sleep(.05)
        await panel.reset(c.DEFAULTS, None)
    yield
    if panel.task:
        panel.task.cancel()
        await asyncio.gather(panel.task, return_exceptions=True)


app = FastAPI(lifespan=lifespan)
GUIDE = Path(__file__).resolve().parents[2] / "guide"
app.mount("/guide", StaticFiles(directory=GUIDE), name="guide")


@app.get("/")
async def index():
    return FileResponse(Path(__file__).with_name("index.html"))


@app.get("/api/state")
async def state():
    return panel.state()


@app.get("/trace")
def trace_page():
    return FileResponse(GUIDE / "flow" / "trace.html")


@app.get("/flow/recording.json")
def flow_recording():
    return FileResponse(RECORDING, media_type="application/json")


@app.get("/api/flow")
async def flow(run: str | None = None):
    runs = panel.flow_runs.copy()
    if panel.flow is not None:
        runs[panel.flow.id] = panel.flow.document(live=True)
    return panel_document(runs, run)


@app.post("/api/run")
async def run(body: dict):
    async with panel.lock:
        if type(body.get("epoch")) is not int or body["epoch"] != panel.epoch:
            raise HTTPException(409, "Stale controls. Refresh and try again.")
        if panel.task and not panel.task.done():
            raise HTTPException(409, "An experiment is already running.")
        preset = body.get("preset")
        action = body.get("action", "run")
        fast = body.get("fast", False)
        try:
            if body.keys() - {"epoch", "preset", "settings", "action", "fast"}:
                raise ValueError("Unknown control")
            if action not in ("run", "reset") or type(fast) is not bool:
                raise ValueError("Invalid action or clock mode")
            if preset is not None:
                if not isinstance(preset, str) or preset not in c.PRESETS or "settings" in body:
                    raise ValueError("Invalid preset")
                selected = c.settings(c.PRESETS[preset])
            else:
                selected = c.settings(body.get("settings", {}))
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        try:
            await panel.reset(selected, preset)
        except RuntimeError as exc:
            raise HTTPException(503, str(exc)) from exc
        if action == "run":
            panel.flow = FlowRun(preset, selected)
            panel.task = asyncio.create_task(panel.run(0 if fast else c.PACE))
        return panel.state()


@app.get("/panel.js")
async def javascript():
    return FileResponse(Path(__file__).with_name("panel.js"), media_type="text/javascript")
