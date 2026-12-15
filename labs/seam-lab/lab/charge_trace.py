"""Bounded, lab-only events shared across the local processes without a database write."""
import json
import os
from pathlib import Path
import re
import time

from lab import db

KEY = re.compile(r"(charge-[0-9a-f]{32})-([0-7])")
DIRECTORY = Path(db.DB).resolve().parent


def path(token):
    return DIRECTORY / f".{token}.trace"


def emit(key, event, **data):
    match = KEY.fullmatch(key)
    if match is None:
        return
    token, number = match.groups()
    row = json.dumps([time.monotonic_ns(), int(number), event, data], separators=(",", ":"))
    try:
        # Only the panel creates the file; a single append keeps concurrent records intact.
        fd = os.open(path(token), os.O_WRONLY | os.O_APPEND | os.O_NOFOLLOW)
        try:
            os.write(fd, (row + "\n").encode())
        finally:
            os.close(fd)
    except OSError:
        pass  # Recording must never change the result of a charge.
