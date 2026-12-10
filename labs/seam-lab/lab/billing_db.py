# Lab only: the shared SQLite, including the payment provider emulator's own books.
SCHEMA = """
CREATE TABLE IF NOT EXISTS billing_balances (
    user_id TEXT PRIMARY KEY, balance INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS billing_idem (
    key TEXT PRIMARY KEY, operation TEXT, user_id TEXT, amount INTEGER, error TEXT
);
CREATE TABLE IF NOT EXISTS billing_ledger (
    kind TEXT, key TEXT, user_id TEXT, delta INTEGER, PRIMARY KEY (kind, key)
);
CREATE TABLE IF NOT EXISTS billing_payouts (
    id TEXT PRIMARY KEY, user_id TEXT, amount INTEGER,
    status TEXT, updated REAL, next_check REAL
);
CREATE TABLE IF NOT EXISTS billing_holds (
    payout_id TEXT PRIMARY KEY, user_id TEXT, amount INTEGER
);
CREATE TABLE IF NOT EXISTS billing_writes (
    ts REAL, operation TEXT, key TEXT, process TEXT, via TEXT
);
CREATE INDEX IF NOT EXISTS billing_writes_ts ON billing_writes(ts);
CREATE TABLE IF NOT EXISTS billing_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1), epoch INTEGER, provider_balance INTEGER
);
INSERT OR IGNORE INTO billing_meta VALUES (1, 0, 0);
CREATE TABLE IF NOT EXISTS provider_results (id TEXT PRIMARY KEY, amount INTEGER, status TEXT);
CREATE TABLE IF NOT EXISTS provider_payments (id TEXT, amount INTEGER);
"""

PERCENT_FLAGS = ("billing_client_http_pct", "billing_facade_http_pct", "billing_ingress_service_pct")
CLEANUP = ("billing_cleanup_sql", "billing_revoke_sql", "billing_cleanup_flag",
           "billing_cleanup_mono_api", "billing_cleanup_addr")
FLAGS = dict.fromkeys((*PERCENT_FLAGS, *CLEANUP, "billing_down", "provider_down",
                       "provider_delay", "provider_reject", "billing_bug_select"), 0)

RESET = """
DELETE FROM billing_balances;
DELETE FROM billing_idem;
DELETE FROM billing_ledger;
DELETE FROM billing_payouts;
DELETE FROM billing_holds;
DELETE FROM billing_writes;
DELETE FROM provider_results;
DELETE FROM provider_payments;
UPDATE billing_meta SET epoch = epoch + 1, provider_balance = 0;
"""
