# The backend: 2 workers, 100 ms of work per request, so it handles 20 requests per second.
# Requests beyond that wait in a queue. It never looks at whether the caller is still waiting,
# unless deadline propagation is switched on.
import asyncio
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response

from lab import config
from lab.stats import Series

WORKERS, WORK = 2, 0.1
QUEUE_LIMIT = 10              # load shedding: half a second of work
QUEUE_CAP = 400               # the server's own limit (accept queue, thread pool): 20 s of work

stats = Series()
workers = asyncio.Semaphore(WORKERS)
waiting = 0


@asynccontextmanager
async def lifespan(_app):
    task = asyncio.create_task(config.follow())
    yield
    task.cancel()


app = FastAPI(lifespan=lifespan)


@app.post("/work")
async def work(request: Request) -> Response:
    global waiting
    if config.stale(request):
        return Response(status_code=503)
    cfg = config.current
    deadline = float(request.headers.get("x-deadline") or 0)   # when the caller stops waiting
    stats.add("arrived")
    if cfg["backend_down"]:
        stats.add("down")
        return Response(status_code=503)
    if cfg["shed"] and waiting >= QUEUE_LIMIT:
        stats.add("shed")
        return Response(status_code=503)
    if waiting >= QUEUE_CAP:
        stats.add("overflow")
        return Response(status_code=503)
    waiting += 1
    stats.peak("queue", waiting if workers.locked() else waiting - 1)   # count only requests that wait
    started = False
    try:
        async with workers:
            waiting -= 1
            started = True
            while config.current["backend_stall"]:      # a long GC pause or a stuck disk: no work gets done
                await asyncio.sleep(0.05)
            if config.stale(request):                 # lab only: "reset" empties the queue
                return Response(status_code=503)
            if cfg["deadline"] and deadline and time.time() + WORK > deadline:
                stats.add("expired")                  # the answer would come after the caller has gone: skip the work
                return Response(status_code=504)
            await asyncio.sleep(WORK)
            if config.stale(request):                 # lab only: a "reset" came while it worked
                return Response(status_code=503)
    finally:
        if not started:
            waiting -= 1
    stats.add("done")
    if deadline and time.time() > deadline:
        stats.add("wasted")                           # finished, but nobody waits for the answer
    return Response(status_code=200)


@app.post("/reset")
def reset() -> dict:
    stats.clear()
    return {"ok": True}


@app.get("/stats")
def get_stats(since: int = 0) -> dict:
    stats.peak("queue", waiting)
    return stats.since(since)
