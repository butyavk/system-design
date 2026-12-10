# Lab only: the shared SQLite, including the payment provider emulator's own books.
SCHEMA = """
CREATE TABLE IF NOT EXISTS wallet_balances (
    user_id TEXT, asset TEXT, balance INTEGER NOT NULL, PRIMARY KEY (user_id, asset)
);
CREATE TABLE IF NOT EXISTS wallet_idem (
    key TEXT PRIMARY KEY, operation TEXT, user_id TEXT, amount INTEGER, error TEXT
);
CREATE TABLE IF NOT EXISTS wallet_ledger (
    kind TEXT, key TEXT, user_id TEXT, asset TEXT, delta INTEGER, PRIMARY KEY (kind, key)
);
CREATE TABLE IF NOT EXISTS wallet_withdrawals (
    id TEXT PRIMARY KEY, user_id TEXT, asset TEXT, amount INTEGER,
    status TEXT, updated REAL, next_check REAL
);
CREATE TABLE IF NOT EXISTS wallet_holds (
    withdrawal_id TEXT PRIMARY KEY, user_id TEXT, asset TEXT, amount INTEGER
);
CREATE TABLE IF NOT EXISTS wallet_writes (
    ts REAL, operation TEXT, key TEXT, process TEXT, via TEXT
);
CREATE INDEX IF NOT EXISTS wallet_writes_ts ON wallet_writes(ts);
CREATE TABLE IF NOT EXISTS wallet_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1), epoch INTEGER, provider_balance INTEGER
);
INSERT OR IGNORE INTO wallet_meta VALUES (1, 0, 0);
CREATE TABLE IF NOT EXISTS provider_results (id TEXT PRIMARY KEY, amount INTEGER, status TEXT);
CREATE TABLE IF NOT EXISTS provider_payments (id TEXT, amount INTEGER);
"""

PERCENT_FLAGS = ("wallet_client_http_pct", "wallet_facade_http_pct", "wallet_ingress_service_pct")
CLEANUP = ("wallet_cleanup_sql", "wallet_revoke_sql", "wallet_cleanup_flag",
           "wallet_cleanup_mono_api", "wallet_cleanup_addr")
FLAGS = dict.fromkeys((*PERCENT_FLAGS, *CLEANUP, "wallet_down", "provider_down",
                       "provider_delay", "provider_reject", "wallet_bug_select"), 0)

RESET = """
DELETE FROM wallet_balances;
DELETE FROM wallet_idem;
DELETE FROM wallet_ledger;
DELETE FROM wallet_withdrawals;
DELETE FROM wallet_holds;
DELETE FROM wallet_writes;
DELETE FROM provider_results;
DELETE FROM provider_payments;
UPDATE wallet_meta SET epoch = epoch + 1, provider_balance = 0;
"""
