# Lab only: a payment provider emulator that accepts one payout per key.
import asyncio
from contextlib import closing

from fastapi import FastAPI, Header, HTTPException

from lab import db, trace

app = FastAPI()
trace.install(app, "provider")


@app.post("/payout")
async def payout(amount: int, epoch: int, idempotency_key: str = Header()):
    if db.flag("provider_down"):
        raise HTTPException(503, "the provider is unavailable")
    if amount <= 0 or not idempotency_key:
        raise HTTPException(422, "a positive amount and a key are required")
    reject = db.flag("provider_reject")
    with db.transaction() as c:
        current, balance = c.execute("SELECT epoch, provider_balance FROM billing_meta").fetchone()
        if epoch != current:
            raise HTTPException(409, "data was reset")
        row = c.execute("SELECT amount, status FROM provider_results WHERE id=?",
                        (idempotency_key,)).fetchone()
        if row:
            if row[0] != amount:
                raise HTTPException(409, "this key holds a different amount")
            return {"status": row[1]}
        status = "REFUSED" if reject or balance < amount else "PAID"
        if status == "PAID":
            c.execute("UPDATE billing_meta SET provider_balance=provider_balance-?", (amount,))
            c.execute("INSERT INTO provider_payments VALUES (?, ?)", (idempotency_key, amount))
        c.execute("INSERT INTO provider_results VALUES (?, ?, ?)", (idempotency_key, amount, status))
    # Lab only: the money is gone, the reply is still on the wire.
    if db.flag("provider_delay"):
        await asyncio.sleep(2)
    return {"status": status}


@app.get("/payout/status")
def status(epoch: int, idempotency_key: str = Header()):
    if db.flag("provider_down"):
        raise HTTPException(503, "the provider is unavailable")
    with closing(db.conn()) as c:
        row = c.execute("SELECT status FROM provider_results, billing_meta WHERE epoch=? AND provider_results.id=?",
                        (epoch, idempotency_key)).fetchone()
    return {"status": row[0] if row else "MISSING"}
