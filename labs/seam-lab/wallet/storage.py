# Operation SQL. The old deposit client writes here, around core.
import os
import time

from lab import trace

ASSET = "USD"


def balance(c, user_id):
    row = c.execute("SELECT balance FROM wallet_balances WHERE user_id=? AND asset=?",
                    (user_id, ASSET)).fetchone()
    return row[0] if row else 0


def add_balance(c, user_id, delta):
    c.execute("INSERT INTO wallet_balances VALUES (?, ?, ?) "
              "ON CONFLICT(user_id, asset) DO UPDATE SET balance=balance+excluded.balance",
              (user_id, ASSET, delta))


def ledger(c, operation, key, user_id, delta):
    c.execute("INSERT INTO wallet_ledger VALUES (?, ?, ?, ?, ?)",
              (operation, key, user_id, ASSET, delta))


def record(c, operation, key, process=None):
    # Lab only: X-Via and the process of every write.
    c.execute("INSERT INTO wallet_writes VALUES (?, ?, ?, ?, ?)",
              (time.time(), operation, key, process or os.environ["PROCESS"], trace.via.get()))


def credit(c, user_id, amount, key):
    add_balance(c, user_id, amount)
    ledger(c, "credit", key, user_id, amount)
    # Lab only: the deposit has already arrived at the payment provider.
    c.execute("UPDATE wallet_meta SET provider_balance=provider_balance+?", (amount,))
