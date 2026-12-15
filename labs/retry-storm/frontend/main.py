# The frontend: takes a call from the client and calls the backend, retrying by the current policy.
import asyncio
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response

from lab import config, wire
from lab.policy import Breaker, Budget, backoff
from lab.stats import Series
from lab.trace import HEADER, TraceLog

TIMEOUT = 0.5                 # per call to the backend

stats = Series()
traces = TraceLog()
budget = Budget()
breaker = Breaker()


@asynccontextmanager
async def lifespan(_app):
    task = asyncio.create_task(config.follow())
    yield
    task.cancel()


app = FastAPI(lifespan=lifespan)


@app.post("/work")
async def work(request: Request) -> Response:
    if config.stale(request):
        return Response(status_code=503)
    cfg = config.current
    trace = request.headers.get(HEADER)
    caller_deadline = float(request.headers.get("x-deadline") or 0)
    stats.add("calls")
    budget.on_request()
    for attempt in range(1 + int(cfg["front_retries"])):
        if attempt:
            if config.stale(request):                # lab only: "reset" stops calls already in flight
                return Response(status_code=503)
            if cfg["budget"] and not budget.take():
                traces.add(trace, "front_budget")
                stats.add("budget_spent")
                break
            await asyncio.sleep(backoff(cfg["backoff"], attempt))
        if config.stale(request):                    # lab only: "reset" stops calls already in flight
            return Response(status_code=503)
        now = time.time()
        if cfg["deadline"] and caller_deadline and now >= caller_deadline:
            traces.add(trace, "front_deadline")
            stats.add("caller_gone")                 # the client has given up: stop here
            break
        consulted = bool(cfg["breaker"])             # the breaker decided, so it must hear the outcome
        kind = breaker.allow() if consulted else "call"
        stats.peak("breaker_open", 0 if not cfg["breaker"] or breaker.state == "closed" else 1)
        if not kind:
            traces.add(trace, "front_breaker")
            stats.add("breaker_refused")             # fail fast, no retry, no call
            return Response(status_code=503)
        # The time after which nobody waits for this answer: our own timeout or the client's deadline.
        gives_up = now + TIMEOUT
        if caller_deadline:
            gives_up = min(gives_up, caller_deadline)
        timeout = max(0.01, gives_up - now) if cfg["deadline"] else TIMEOUT
        stats.add("attempts")
        if attempt:
            stats.add("retries")
        headers = {"X-Deadline": repr(gives_up), "X-Sent": repr(now)}
        if trace:
            headers[HEADER] = trace
            traces.add(trace, "front_retry" if attempt else "front_send", attempt=attempt + 1)
        ok = False
        try:
            status = await wire.post("backend", "/work", headers, timeout)
            stats.totals["backend_replies"] += 1
            ok = status == 200
            traces.add(trace, "back_answer" if ok else "back_error", status=status)
        except TimeoutError:
            traces.add(trace, "front_timeout")
            stats.add("timeouts")
        except OSError:
            traces.add(trace, "front_unreachable")
        finally:
            # Runs on cancellation too, so a trial call can never leave the breaker waiting forever.
            if consulted and not config.stale(request):
                breaker.record(ok, kind)
        if config.stale(request):                    # lab only: a "reset" came while it waited
            return Response(status_code=503)
        if ok:
            stats.add("ok")
            return Response(status_code=200)
    stats.add("failed")
    return Response(status_code=503)


@app.post("/reset")
def reset() -> dict:
    stats.clear()
    budget.__init__()
    breaker.reset()
    return {"ok": True}


@app.get("/stats")
def get_stats(since: int = 0) -> dict:
    return stats.since(since)


@app.get("/flow-snapshot")
async def flow_snapshot(after: int | None = None) -> dict:
    return {"counts": stats.totals, **traces.read(traces.cursor if after is None else after)}
