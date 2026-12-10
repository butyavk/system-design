# Monolith flags. The percentage is taken from a hash of the user: one user always lands in the same branch.
import zlib

from lab import db

PCT = {"users.set_verification_level": "facade_http_pct"}


def is_on(op: str, user_id: str) -> bool:
    if db.flag("cleanup_flag"):
        return True                                  # after cleanup the in-process branch is gone
    return zlib.crc32(f"{op}:{user_id}".encode()) % 100 < db.flag(PCT[op])
