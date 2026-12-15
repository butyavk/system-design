# Switches live in the panel. The other processes read them every 0.3 s, so a change takes effect at once.
from __future__ import annotations

import asyncio
import os
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    import httpx

PANEL = os.environ.get("PANEL_URL", "http://127.0.0.1:8190")
# The frontend and the backend listen on Unix sockets, not TCP ports. In a retry storm every timeout
# closes a connection, and hundreds of closed TCP connections a second would use up the machine's
# local ports (TIME_WAIT); a Unix socket has no ports, so the lab measures retries, not the OS.
RUN = os.environ.get("LAB_RUN", os.path.join(os.path.dirname(__file__), "..", ".run"))


def stale(request) -> bool:
    """Lab only: a request sent before the last "reset" is dropped without a trace, so a storm from one
    experiment cannot leak into the next one (requests can wait in the socket's queue for seconds)."""
    return float(request.headers.get("x-sent") or 0) < current["reset_at"]


def socket(name: str) -> str:
    return os.path.join(RUN, name + ".sock")


def client(name: str) -> httpx.AsyncClient:
    """An HTTP client for the panel's own calls (counters, reset) to the frontend or the backend."""
    import httpx

    return httpx.AsyncClient(transport=httpx.AsyncHTTPTransport(uds=socket(name)), base_url=f"http://{name}")

WORKERS, WORK = 2, 0.1
QUEUE_LIMIT = 10              # load shedding: half a second of work
QUEUE_CAP = 400               # the server's own queue limit: 20 s of work

DEFAULTS = {
    "traffic_on": 0,       # the load generator is off at start
    "rate": 14,            # user requests per second (the backend handles 20)
    "client_retries": 3,   # retries in the client (the app), per user request
    "front_retries": 3,    # retries in the frontend, per call from the client
    "backoff": "none",     # none: retry at once; exp: exponential; jitter: exponential with full jitter
    "budget": 0,           # retry budget: retries may add at most 10% to the requests
    "breaker": 0,          # circuit breaker in the frontend
    "deadline": 0,         # deadline propagation: nobody works on a request whose caller has given up
    "shed": 0,             # load shedding: the backend refuses at once when its queue is full
    "backend_down": 0,     # the backend answers 503 to everything at once
    "backend_stall": 0,    # the backend accepts requests but does no work
    "reset_at": 0,         # set by "reset": requests sent before it are dropped everywhere
}

current: dict = dict(DEFAULTS)


async def follow() -> None:
    """Copies the panel's switches into `current`, forever. Keeps the last values while the panel is away."""
    import httpx

    async with httpx.AsyncClient(timeout=1.0) as client:
        while True:
            try:
                current.update((await client.get(PANEL + "/api/config")).json())
            except (httpx.HTTPError, ValueError):
                pass
            await asyncio.sleep(0.3)
