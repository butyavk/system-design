# Lab only: three traffic sources and a controlled shop race.
import random
import time
import zlib
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from lab import db, trace
from panel import traffic
from billing import storage

_pool = ThreadPoolExecutor(12)


def topup(user_id, amount, key):
    http = db.flag("billing_cleanup_sql") or zlib.crc32(user_id.encode()) % 100 < db.flag("billing_client_http_pct")
    if http:
        return call("topup", traffic.INGRESS, f"/billing/{user_id}/credit", amount, key)

    trace.via.set("topup>SQL")
    with db.transaction() as c:
        if c.execute("SELECT value FROM flags WHERE name='billing_revoke_sql'").fetchone()[0]:
            c.execute("INSERT INTO events VALUES (?, 'billing:topup', 'denied', 0, 0)", (time.time(),))
            return "denied"
        if not c.execute("SELECT 1 FROM billing_idem WHERE key=?", (key,)).fetchone():
            storage.credit(c, user_id, amount, key)
            c.execute("INSERT INTO billing_idem VALUES (?, 'credit', ?, ?, NULL)", (key, user_id, amount))
            storage.record(c, "credit", key, "topup")
    return "ok"


def call(source, base, path, amount, key):
    return traffic._call("billing:" + source, base + path, {"amount": amount},
                         {"X-Via": source, "Idempotency-Key": key})


def schedule(tick):
    user_id = f"w{random.randint(1, 40)}"
    key = uuid4().hex
    if tick % 2 == 0:
        traffic.submit(_pool, topup, user_id, 1200, key)
        traffic.submit(_pool, call, "shop", traffic.MONOLITH, f"/shop/{user_id}/pay", 250, key + "-shop")
    if tick % 8 == 0:
        traffic.submit(_pool, call, "app", traffic.INGRESS, f"/billing/{user_id}/payout", 180, key + "-payout")


def burst():
    with traffic.tracked():
        return _burst()


def _burst():
    user_id = "burst-" + uuid4().hex[:8]
    key = uuid4().hex
    if topup(user_id, 1000, key) != "ok":
        return {"error": "burst_topup_failed"}
    path = f"/shop/{user_id}/pay"
    with ThreadPoolExecutor(8) as pool:
        jobs = [pool.submit(call, "shop", traffic.MONOLITH, path, 700, f"{key}-{i}") for i in range(8)]
        results = [job.result() for job in jobs]
    with db.transaction() as c:
        balance = storage.balance(c, user_id)
    return {"user": user_id, "ok": results.count("ok"), "business": results.count("business"),
            "balance": balance}
