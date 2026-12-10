# The lab's shared database. A SQLite file instead of Postgres: every process can see it.
import os
import sqlite3
from contextlib import closing, contextmanager

from lab import billing_db

DB = os.environ.get("LAB_DB", os.path.join(os.path.dirname(__file__), "..", "lab.db"))

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, verification_level INT NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS idem (key TEXT PRIMARY KEY, user_id TEXT NOT NULL, level INT NOT NULL);
CREATE TABLE IF NOT EXISTS writes (ts REAL, user_id TEXT, level INT, key TEXT, process TEXT, via TEXT);
CREATE INDEX IF NOT EXISTS writes_ts ON writes (ts);
CREATE TABLE IF NOT EXISTS events (ts REAL, source TEXT, outcome TEXT, ms REAL, retried INT);
CREATE INDEX IF NOT EXISTS events_ts ON events (ts);
CREATE TABLE IF NOT EXISTS flags (name TEXT PRIMARY KEY, value REAL);
"""

DEFAULT_FLAGS = {
    "client_http_pct": 0,      # switch 1: the verification service writes by SQL or by HTTP to users-api
    "facade_http_pct": 0,      # switch 2: the monolith facade calls in-process or HTTP to user-service
    "ingress_service_pct": 0,  # switch 3: Ingress sends to the monolith or to user-service
    "us_down": 0,              # user-service answers 503
    "us_delay": 0,             # user-service answers after 2 s
    "cleanup_sql": 0,          # step 2 cleanup: the verification service's SQL path and its flag are deleted
    "revoke_sql": 0,           # step 2 cleanup: the verification service's role loses write access to users
    "cleanup_flag": 0,         # step 3 cleanup: the facade loses its flag and in-process branch
    "cleanup_mono_api": 0,        # step 3 cleanup: the users API leaves the monolith, weights leave Ingress
    "cleanup_addr": 0,         # step 3 cleanup: the monolith calls users-api, USERS_SERVICE_URL is deleted
    "bug_mono_api_via_facade": 0, # deliberate bug: the monolith's users API goes through the facade
    "traffic_on": 0,           # traffic: off by default, started from the panel header
    **billing_db.FLAGS,
}


def conn() -> sqlite3.Connection:
    c = sqlite3.connect(DB, timeout=10, isolation_level=None)
    c.execute("PRAGMA journal_mode=WAL")
    c.execute("PRAGMA busy_timeout=10000")
    return c


@contextmanager
def transaction():
    with closing(conn()) as c:
        with c:
            c.execute("BEGIN IMMEDIATE")
            yield c


def init(reset: bool = False) -> None:
    with closing(conn()) as c:
        c.executescript(SCHEMA + billing_db.SCHEMA)
        if reset:
            defaults = "".join(f"UPDATE flags SET value = {v} WHERE name = '{k}';"
                               for k, v in DEFAULT_FLAGS.items())
            c.executescript("BEGIN IMMEDIATE;" + defaults + RESET + "COMMIT;")
        c.executemany("INSERT OR IGNORE INTO flags VALUES (?, ?)", DEFAULT_FLAGS.items())


RESET = "DELETE FROM users; DELETE FROM idem; DELETE FROM writes; DELETE FROM events;" + billing_db.RESET


def reset_counters() -> None:
    with closing(conn()) as c:
        c.executescript("BEGIN IMMEDIATE;" + RESET + "COMMIT;")


def flag(name: str) -> float:
    c = conn()
    row = c.execute("SELECT value FROM flags WHERE name = ?", (name,)).fetchone()
    c.close()
    return row[0] if row else 0


def set_flag(name: str, value: float) -> None:
    c = conn()
    c.execute("INSERT INTO flags VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", (name, value))
    c.close()
