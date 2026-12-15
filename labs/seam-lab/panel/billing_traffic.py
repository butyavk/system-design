# Lab only: three traffic sources and a controlled shop race.
import random
import time
import zlib
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from lab import charge_trace, db, trace
from panel import charge_flow, traffic
from billing import core, storage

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


def burst(route="shop", guided=False):
    with traffic.tracked():
        return _burst(route, guided)


def _burst(route, guided):
    user_id = "burst-" + uuid4().hex[:8]
    key = uuid4().hex
    if route == "service":
        # Seed the same balance even when the service being probed is unavailable.
        core.credit(user_id, charge_flow.OPENING_BALANCE, key)
    elif topup(user_id, charge_flow.OPENING_BALANCE, key) != "ok":
        return {"error": "burst_topup_failed"}
    unsafe = bool(db.flag("billing_bug_select"))
    if route == "service":
        preset = charge_flow.UNAVAILABLE if db.flag("billing_down") else charge_flow.RESTORED
        source, base, path = "app", traffic.INGRESS, f"/billing/{user_id}/debit"
    else:
        preset = charge_flow.RACE if unsafe else charge_flow.ATOMIC
        source, base, path = "shop", traffic.MONOLITH, f"/shop/{user_id}/pay"

    def charge(index):
        charge_key = recording.key(index) if recording else f"{key}-{index}"
        direct = route == "shop"
        charge_trace.emit(charge_key, "charge-direct" if direct else "charge-send")
        if route == "service":
            result = traffic._call("billing:" + source, base + path, {"amount": charge_flow.CHARGE_AMOUNT},
                                   {"X-Via": "charge", "Idempotency-Key": charge_key})
        else:
            result = call(source, base, path, charge_flow.CHARGE_AMOUNT, charge_key)
        status = {"ok": "accepted", "business": "refused"}.get(result, "failed")
        charge_trace.emit(charge_key, f"charge-direct-{status}" if direct else f"charge-{status}")
        return result

    with charge_flow.capture(preset, route, manual=route == "shop" and not guided) as recording:
        with ThreadPoolExecutor(charge_flow.COUNT) as pool:
            results = list(pool.map(charge, range(charge_flow.COUNT)))
        with db.transaction() as c:
            balance = storage.balance(c, user_id)
        if recording:
            recording.completed = True
    return {"user": user_id, "ok": results.count("ok"), "business": results.count("business"),
            "balance": balance}
