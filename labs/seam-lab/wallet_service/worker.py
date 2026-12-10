import logging
import os
import threading
import time

import httpx

from lab import db, trace
from wallet import storage

logger = logging.getLogger(__name__)
URL = os.environ.get("PROVIDER_URL", "http://127.0.0.1:8003") + "/payout"


def claim():
    now = time.time()
    with db.transaction() as c:
        row = c.execute("SELECT w.id, w.amount, w.status, m.epoch FROM wallet_withdrawals w JOIN wallet_meta m "
                        "WHERE w.status IN ('HELD', 'SENDING') AND w.next_check <= ? "
                        "ORDER BY w.updated LIMIT 1", (now,)).fetchone()
        if row is None:
            return None
        key, _, status, _ = row
        if status == "HELD":
            changed = c.execute("UPDATE wallet_withdrawals SET status='SENDING', updated=? "
                                "WHERE id=? AND status='HELD'", (now, key)).rowcount
            if not changed:
                return None
            storage.record(c, "SENDING", key)
        c.execute("UPDATE wallet_withdrawals SET next_check=? WHERE id=?", (now + 1, key))
        return row


def finish(key, epoch, paid):
    with db.transaction() as c:
        if c.execute("SELECT epoch FROM wallet_meta").fetchone()[0] != epoch:
            return
        hold = c.execute("SELECT user_id, amount FROM wallet_holds WHERE withdrawal_id=?", (key,)).fetchone()
        if hold is None:
            return
        status = "CONFIRMED" if paid else "FAILED"
        changed = c.execute("UPDATE wallet_withdrawals SET status=?, updated=? "
                            "WHERE id=? AND status='SENDING'", (status, time.time(), key)).rowcount
        if not changed:
            return
        user_id, amount = hold
        if paid:
            storage.ledger(c, "withdraw", key, user_id, -amount)
        else:
            storage.add_balance(c, user_id, amount)
        c.execute("DELETE FROM wallet_holds WHERE withdrawal_id=?", (key,))
        storage.record(c, status, key)


def process(client, row):
    key, amount, status, epoch = row
    headers = {"Idempotency-Key": key, "X-Via": trace.via.get()}
    params = {"epoch": epoch}
    if status == "SENDING":
        response = client.get(URL + "/status", params=params, headers=headers)
        response.raise_for_status()
        result = response.json()["status"]
    else:
        result = "MISSING"

    # With an unknown outcome, sending again is allowed only after the provider says MISSING.
    if result == "MISSING":
        response = client.post(URL, params={**params, "amount": amount}, headers=headers)
        response.raise_for_status()
        result = response.json()["status"]
    if result in ("PAID", "REFUSED"):
        trace.push("status" if status == "SENDING" else "reply")
        finish(key, epoch, result == "PAID")


def loop(stop):
    with httpx.Client(timeout=0.55) as client:
        while not stop.wait(0.1):
            if db.flag("wallet_down"):
                continue
            trace.via.set("worker>wallet-service")
            try:
                row = claim()
                if row:
                    process(client, row)
            except (httpx.TransportError, httpx.HTTPStatusError):
                # After a timeout or a 503 the row stays SENDING until its status is checked.
                pass
            except Exception:
                logger.exception("Payout processing failed")


def start():
    stop = threading.Event()
    thread = threading.Thread(target=loop, args=(stop,), daemon=True)
    thread.start()
    return stop, thread
