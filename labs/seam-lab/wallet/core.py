# The available balance, the ledger entry or hold, and the result for the key are committed together.
import time
from contextlib import closing

from lab import db, keys
from wallet import storage
from wallet.errors import WalletError

MAX_AMOUNT = 10**12  # cents


def execute(operation, user_id, amount, key):
    if not keys.valid(key) or not 0 < amount <= MAX_AMOUNT:
        raise WalletError("an Idempotency-Key of 1-128 visible ASCII characters and a positive amount in cents are required")

    # Lab only: release the lock between the read and the debit.
    stale = None
    if operation == "debit" and db.flag("wallet_bug_select"):
        with closing(db.conn()) as c:
            stale = storage.balance(c, user_id)
            epoch = c.execute("SELECT epoch FROM wallet_meta").fetchone()[0]
        time.sleep(0.5)

    with db.transaction() as c:
        if stale is not None and c.execute("SELECT epoch FROM wallet_meta").fetchone()[0] != epoch:
            raise WalletError("data was reset")
        previous = c.execute("SELECT operation, user_id, amount, error FROM wallet_idem WHERE key=?",
                             (key,)).fetchone()
        if previous:
            if previous[:3] != (operation, user_id, amount):
                raise WalletError("the key is already used by another operation")
            error = previous[3]
        else:
            error = apply(c, operation, user_id, amount, key, stale)
            c.execute("INSERT INTO wallet_idem VALUES (?, ?, ?, ?, ?)",
                      (key, operation, user_id, amount, error))
            if not error:
                storage.record(c, operation, key)
    if error:
        raise WalletError(error)
    return key if operation == "withdraw" else None


def apply(c, operation, user_id, amount, key, stale):
    if operation == "credit":
        storage.credit(c, user_id, amount, key)
        return None

    if stale is None:
        updated = c.execute("UPDATE wallet_balances SET balance=balance-? "
                            "WHERE user_id=? AND asset=? AND balance>=?",
                            (amount, user_id, storage.ASSET, amount)).rowcount
    else:
        updated = stale >= amount
        if updated:
            storage.add_balance(c, user_id, -amount)
    if not updated:
        return "insufficient funds"

    if operation == "debit":
        storage.ledger(c, "debit", key, user_id, -amount)
    else:
        c.execute("INSERT INTO wallet_withdrawals VALUES (?, ?, ?, ?, 'HELD', ?, 0)",
                  (key, user_id, storage.ASSET, amount, time.time()))
        c.execute("INSERT INTO wallet_holds VALUES (?, ?, ?, ?)",
                  (key, user_id, storage.ASSET, amount))
    return None


def credit(user_id, amount, key):
    execute("credit", user_id, amount, key)


def debit_if_enough(user_id, amount, key):
    execute("debit", user_id, amount, key)


def start_withdrawal(user_id, amount, key):
    return execute("withdraw", user_id, amount, key)
