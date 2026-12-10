#!/usr/bin/env python3
"""End-to-end check of the wallet seam. Resets the lab data and restores the default switches."""
import time
from uuid import uuid4

import httpx

from lab.wallet_db import CLEANUP, PERCENT_FLAGS

PANEL = "http://127.0.0.1:8090"
INGRESS = "http://127.0.0.1:8080"
MONOLITH = "http://127.0.0.1:8000"
client = httpx.Client(timeout=6)
DEPOSIT, FACADE, WEIGHT = PERCENT_FLAGS


def post(path, **kwargs):
    return client.post(PANEL + path, **kwargs).raise_for_status().json()


def flag(name, value):
    assert post("/api/flags", json={"name": name, "value": value})["ok"]


def state():
    return client.get(PANEL + "/api/state").raise_for_status().json()


def wait(predicate, timeout=15):
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        s = state()
        if predicate(s):
            return s
        time.sleep(0.08)
    raise AssertionError(f"Condition not met: {state()['wallet']}")


def path(s, via):
    return any(p["via"] == via for p in s["wallet"]["paths"])


def clean_invariants(w):
    assert w["duplicates"] == w["double_paid"] == w["ledger_diff"] == w["provider_diff"] == 0, w


def report(label, s, unsafe=False):
    w = s["wallet"]
    clean_invariants(w)
    if unsafe:
        assert w["negative"] > 0 and w["deficit"] > 0, w
    else:
        assert w["negative"] == w["deficit"] == 0, w
    paths = sorted({f"{p['via']} [{p['process']}]" for p in w["paths"]})
    counts = "/".join(str(w["status"][k]) for k in ("HELD", "SENDING", "CONFIRMED", "FAILED"))
    print(f"{label} · negative={w['negative']} overspent={w['deficit']} dup={w['duplicates']} "
          f"double_paid={w['double_paid']} Δledger={w['ledger_diff']} Δprovider={w['provider_diff']} "
          f"payouts={counts} stuck={w['stuck']} in_flight={w['in_flight']}")
    print("  " + " | ".join(paths), flush=True)


def write(user, operation, amount, key, status=200):
    r = client.post(f"{INGRESS}/wallet/{user}/{operation}", params={"amount": amount},
                    headers={"Idempotency-Key": key, "X-Via": "check"})
    assert r.status_code == status, r.text
    return r


def fixture():
    user = uuid4().hex
    key = "credit-" + user
    write(user, "credit", 1000, key)
    write(user, "credit", 1000, key)
    write(user, "credit", 999, key, 409)
    return user


def withdrawal(user, key):
    for _ in range(2):
        r = write(user, "withdraw", 700, key)
        assert r.json()["withdrawal_id"] == key


def run():
    post("/api/reset?what=all")
    flag("traffic_on", 1)
    early = client.post(PANEL + "/api/flags", json={"name": CLEANUP[0], "value": 1})
    assert early.status_code == 409
    start = wait(lambda s: path(s, "deposit>SQL") and path(s, "shop>monolith>facade:local")
                 and s["wallet"]["status"]["CONFIRMED"] > 0 and s["sources"]["app"]["ok"] > 0)
    assert start["totals"]["dup_keys"] == 0
    assert any(p["via"] == "kyc>SQL" for p in start["paths"])
    report("Start · users traffic runs too", start)

    flag(DEPOSIT, 100)
    report("Client 100%", wait(lambda s: path(s, "deposit>ingress>monolith")))
    flag(FACADE, 25)
    report("Facade 25%", wait(lambda s: path(s, "shop>monolith>facade:http>wallet-service")
                           and path(s, "shop>monolith>facade:local")))
    flag(FACADE, 100)
    report("Facade 100%", wait(lambda s: not path(s, "shop>monolith>facade:local")))
    flag(WEIGHT, 100)
    report("Weights 100%", wait(lambda s: path(s, "deposit>ingress>wallet-service")
                            and not path(s, "deposit>ingress>monolith")))

    flag("wallet_down", 1)
    write("outage", "credit", 100, "down", 503)
    report("wallet-service down", wait(lambda s: s["wallet"]["errors"].get("shop", 0) > 0))
    flag("wallet_down", 0)
    flag("traffic_on", 0)
    # Requests already queued or in flight finish first; only then is the wallet really quiet.
    quiet = wait(lambda s: s["pending"] == 0 and not any(s["wallet"]["status"][k] for k in ("HELD", "SENDING")))

    flag("provider_down", 1)
    user = fixture()
    withdrawal(user, "offline-" + user)
    report("Provider down", wait(lambda s: s["wallet"]["status"]["SENDING"] == 1
                                  and s["wallet"]["stuck"] == 1))
    flag("provider_down", 0)
    confirmed = quiet["wallet"]["status"]["CONFIRMED"] + 1
    report("Provider back", wait(lambda s: s["wallet"]["status"]["CONFIRMED"] == confirmed))

    flag("provider_delay", 1)
    user = fixture()
    withdrawal(user, "slow-" + user)
    report("Slow reply · money in flight", wait(lambda s: s["wallet"]["in_flight"] == 700))
    report("Status fetched by key", wait(lambda s: s["wallet"]["status"]["CONFIRMED"] == confirmed + 1
                                         and path(s, "worker>wallet-service>status")))
    flag("provider_delay", 0)

    flag("provider_reject", 1)
    user = fixture()
    withdrawal(user, "refused-" + user)
    report("Refusal · hold returned", wait(lambda s: s["wallet"]["status"]["FAILED"] == 1
                                         and s["wallet"]["holds"] == 0))
    # The returned balance is enough to spend the full amount again.
    write(user, "debit", 1000, "spend-" + user)
    flag("provider_reject", 0)

    safe = post("/api/wallet/burst")
    assert (safe["ok"], safe["business"], safe["balance"]) == (1, 7, 300), safe
    report("Race with an atomic UPDATE · 1/8, balance 300", state())
    flag("wallet_bug_select", 1)
    unsafe = post("/api/wallet/burst")
    assert unsafe["ok"] > 1 and unsafe["balance"] < 0, unsafe
    report(f"Race with SELECT → UPDATE · {unsafe['ok']}/8, balance {unsafe['balance']}", state(), unsafe=True)
    flag("wallet_bug_select", 0)

    post("/api/reset?what=counters")
    s = state()
    assert all(s["flags"][p] == 100 for p in PERCENT_FLAGS)
    assert not s["wallet"]["paths"] and s["wallet"]["balances"] == 0
    report("Counters reset · switches stay at 100%", s)
    flag("traffic_on", 1)
    wait(lambda s: path(s, "deposit>ingress>wallet-service"))
    cleanup_labels = ("SQL path deleted", "write access revoked", "facade in-process branch deleted",
                      "monolith API and weights deleted", "facade on wallet-api")
    for name, label in zip(CLEANUP, cleanup_labels):
        wait(lambda s: s["wallet"]["cleanup"][name]["ok"])
        flag(name, 1)
        s = wait(lambda s: path(s, "shop>monolith>facade:http>ingress>wallet-service")
                 if name == CLEANUP[-1] else s["flags"][name] == 1)
        report("Cleanup · " + label, s)
    gone = client.post(f"{MONOLITH}/wallet/probe/credit", params={"amount": 1},
                       headers={"Idempotency-Key": "gone"})
    assert gone.status_code == 404


if __name__ == "__main__":
    try:
        run()
        print("OK · all checks passed")
    finally:
        post("/api/reset?what=all")
        print("Reset all · done")
        client.close()
