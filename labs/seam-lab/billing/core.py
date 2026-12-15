# The available balance, the ledger entry or hold, and the result for the key are committed together.
import time
from contextlib import closing

from lab import charge_trace, db, keys
from billing import storage
from billing.errors import BillingError

MAX_AMOUNT = 10**12  # cents


def execute(operation, user_id, amount, key):
    if not keys.valid(key) or not 0 < amount <= MAX_AMOUNT:
        raise BillingError("an Idempotency-Key of 1-128 visible ASCII characters and a positive amount in cents are required")

    # Lab only: release the lock between the read and the debit.
    stale = None
    charge = operation == "debit"
    separate_check = charge and db.flag("billing_bug_select")
    if charge:
        charge_trace.emit(key, "ledger-call" if separate_check else "ledger-atomic", charge_amount=amount)
    if separate_check:
        with closing(db.conn()) as c:
            stale = storage.balance(c, user_id)
            epoch = c.execute("SELECT epoch FROM billing_meta").fetchone()[0]
        charge_trace.emit(key, "balance-read", read_balance=stale)
        time.sleep(0.5)

    with db.transaction() as c:
        if stale is not None and c.execute("SELECT epoch FROM billing_meta").fetchone()[0] != epoch:
            raise BillingError("data was reset")
        previous = c.execute("SELECT operation, user_id, amount, error FROM billing_idem WHERE key=?",
                             (key,)).fetchone()
        if previous:
            if previous[:3] != (operation, user_id, amount):
                raise BillingError("the key is already used by another operation")
            error = previous[3]
        else:
            error = apply(c, operation, user_id, amount, key, stale)
            c.execute("INSERT INTO billing_idem VALUES (?, ?, ?, ?, ?)",
                      (key, operation, user_id, amount, error))
            if not error:
                storage.record(c, operation, key)
    if charge:
        event = "ledger-reused" if previous else "ledger-refused" if error else "ledger-booked"
        charge_trace.emit(key, event)
    if error:
        raise BillingError(error)
    return key if operation == "payout" else None


def apply(c, operation, user_id, amount, key, stale):
    if operation == "credit":
        storage.credit(c, user_id, amount, key)
        return None

    if stale is None:
        updated = c.execute("UPDATE billing_balances SET balance=balance-? "
                            "WHERE user_id=? AND balance>=?",
                            (amount, user_id, amount)).rowcount
    else:
        updated = stale >= amount
        if updated:
            storage.add_balance(c, user_id, -amount)
    if not updated:
        return "insufficient funds"

    if operation == "debit":
        storage.ledger(c, "debit", key, user_id, -amount)
    else:
        c.execute("INSERT INTO billing_payouts VALUES (?, ?, ?, 'HELD', ?, 0)",
                  (key, user_id, amount, time.time()))
        c.execute("INSERT INTO billing_holds VALUES (?, ?, ?)",
                  (key, user_id, amount))
    return None


def credit(user_id, amount, key):
    execute("credit", user_id, amount, key)


def debit_if_enough(user_id, amount, key):
    execute("debit", user_id, amount, key)


def start_payout(user_id, amount, key):
    return execute("payout", user_id, amount, key)
