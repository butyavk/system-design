# Traffic generator: an external verification service and the app, which calls profile in the monolith.
import itertools
import logging
import random
import threading
import time
import zlib
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager

import httpx

from lab import db, ports

INGRESS, MONOLITH = ports.url("INGRESS", 8080), ports.url("MONOLITH", 8000)
RATE = 8                      # requests per second for each source
_n = itertools.count()
_pool = ThreadPoolExecutor(32)
_pending, _pending_lock = 0, threading.Lock()


def _add(n: int) -> None:
    global _pending
    with _pending_lock:
        _pending += n


def submit(pool, fn, *args) -> None:
    """Queues one generated request. It starts only if traffic is still on, so "Stop traffic" stops the
    queue too. It counts as pending until its future is done, cancelled or not accepted at all."""
    def run():
        if db.flag("traffic_on"):
            fn(*args)

    _add(1)
    try:
        pool.submit(run).add_done_callback(lambda _: _add(-1))
    except BaseException:
        _add(-1)
        raise


@contextmanager
def tracked():
    """Counts work started by hand (the purchase race) as pending while it runs."""
    _add(1)
    try:
        yield
    finally:
        _add(-1)


def pending() -> int:
    """Generated requests queued or in flight."""
    return _pending


def drain(timeout: float = 15.0) -> bool:
    """Waits until no generated request is queued or in flight."""
    until = time.monotonic() + timeout
    while _pending and time.monotonic() < until:
        time.sleep(0.05)
    return _pending == 0


def _event(source: str, outcome: str, ms: float, retried: int) -> None:
    c = db.conn()
    c.execute("INSERT INTO events VALUES (?, ?, ?, ?, ?)", (time.time(), source, outcome, ms, retried))
    c.close()


def _outcome(status: int) -> str:
    return {200: "ok", 204: "ok", 409: "business", 404: "no_route"}.get(status, "unavailable" if status >= 500 else "other")


def _call(source: str, url: str, params: dict, headers: dict) -> str:
    t0, retried, outcome = time.time(), 0, "unavailable"
    for attempt in range(2):                          # one retry, with the same key
        try:
            outcome = _outcome(httpx.post(url, params=params, headers=headers, timeout=3.0).status_code)
        except httpx.TransportError:
            outcome = "unavailable"
        if outcome != "unavailable":
            break
        retried = 1
        time.sleep(0.2)
    _event(source, outcome, (time.time() - t0) * 1000, retried)
    return outcome


def verifier_tick() -> None:
    """The verification service writes a verification level. The client flag picks the old SQL path or HTTP to users-api."""
    n, uid = next(_n), str(random.randint(1, 500))
    level = 0 if random.random() < 0.03 else random.randint(1, 3)
    via_api = db.flag("cleanup_sql") or zlib.crc32(f"client:{uid}".encode()) % 100 < db.flag("client_http_pct")
    if not via_api:
        t0 = time.time()                              # old path: SQL straight into the table, around the module
        if db.flag("revoke_sql"):                     # access revoked: the database refuses
            _event("verifier", "denied", (time.time() - t0) * 1000, 0)
            return
        c = db.conn()
        c.execute("INSERT INTO users VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET verification_level = excluded.verification_level",
                  (uid, level))
        c.execute("INSERT INTO writes VALUES (?, ?, ?, ?, ?, ?)", (time.time(), uid, level, f"verifier:{n}", "verifier", "verifier>SQL"))
        c.close()
        _event("verifier", "ok", (time.time() - t0) * 1000, 0)
        return
    _call("verifier", f"{INGRESS}/users/{uid}/verification-level", {"level": level},
          {"Idempotency-Key": f"verifier:{n}", "X-Via": "verifier"})


def app_tick() -> None:
    """The app calls profile in the monolith; profile writes to users through the facade."""
    n, uid = next(_n), str(random.randint(1, 500))
    level = 0 if random.random() < 0.03 else random.randint(1, 3)
    _call("app", f"{MONOLITH}/profile/{uid}/verify", {"level": level, "op": n}, {"X-Via": "app"})


def _loop() -> None:
    from panel import billing_traffic

    for tick in itertools.count():
        try:
            if db.flag("traffic_on"):
                submit(_pool, verifier_tick)
                submit(_pool, app_tick)
                billing_traffic.schedule(tick)
        except Exception:
            # One error (say, the database is busy with a reset) must not stop traffic for good.
            logging.getLogger("traffic").exception("Traffic tick skipped")
        time.sleep(1 / RATE)


def start() -> None:
    threading.Thread(target=_loop, daemon=True).start()
