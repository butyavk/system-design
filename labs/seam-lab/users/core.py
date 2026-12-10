# users logic: validation, the write and the idempotency key in one transaction.
import os
import time

from lab import db, keys, trace
from users.errors import UsersError


def set_verification_level(user_id: str, level: int, key: str) -> None:
    if not keys.valid(key):
        raise UsersError("an Idempotency-Key of 1-128 visible ASCII characters is required")
    if level <= 0:
        raise UsersError("the verification level must be above 0")
    c = db.conn()
    try:
        c.execute("BEGIN IMMEDIATE")
        previous = c.execute("SELECT user_id, level FROM idem WHERE key = ?", (key,)).fetchone()
        if not previous:
            c.execute("INSERT INTO users VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET verification_level = excluded.verification_level",
                      (user_id, level))
            c.execute("INSERT INTO idem VALUES (?, ?, ?)", (key, user_id, level))
            c.execute("INSERT INTO writes VALUES (?, ?, ?, ?, ?, ?)",      # lab only: who wrote it and by which path
                      (time.time(), user_id, level, key, os.environ["PROCESS"], trace.via.get()))
        c.execute("COMMIT")
    except Exception:
        if c.in_transaction:
            c.execute("ROLLBACK")
        raise
    finally:
        c.close()
    if previous and tuple(previous) != (user_id, level):  # the same key for a different write is a client bug
        raise UsersError("the key is already used by another operation")
    # a repeat with the same key and the same write does nothing
