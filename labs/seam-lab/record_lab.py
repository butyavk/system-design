#!/usr/bin/env python3
"""Record every combination the web lab offers: two ways to charge, three shares of purchases on the new service.

Eight purchases hit one account at once. Then the new service is frozen with SIGSTOP and eight other people pay,
each from their own account. The monolith and billing-service are the real processes of this lab.
`python3 record_lab.py 10` repeats every combination ten times and prints the spread without saving anything.
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import date
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import time
from uuid import uuid4

LAB = Path(__file__).resolve().parent
BUYERS, OPENING, PRICE = 8, 1000, 700  # cents
RULES, SHARES = ("read", "atomic"), (0, 25, 100)
# The store gives up after 2 s (monolith/billing_http.py), so the service has to sleep longer.
FREEZE = 3


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def on_service(number, share):
    """Which purchases the new service gets: every fourth one, all or none."""
    return share == 100 or share == 25 and number % 4 == 0


def token_for(first, share):
    """The facade picks a branch by a hash of the key, so take keys that send exactly the wanted purchases."""
    from monolith.billing_facade import bucket_of
    while True:
        token = "charge-" + uuid4().hex
        if all((bucket_of(f"{token}-{i}") < share) == on_service(first + i, share) for i in range(BUYERS)):
            return token


class Wave:
    """Eight purchases sent at the same moment, with everything the processes report about them."""

    def __init__(self, first, share, users):
        self.first, self.users, self.token = first, users, token_for(first, share)
        self.trace = charge_trace.path(self.token)
        self.trace.touch()
        for user in dict.fromkeys(users):
            core.credit(user, OPENING, uuid4().hex)

    def pay(self, i):
        sent = time.monotonic_ns()
        status = client.post(f"{MONOLITH}/shop/{self.users[i]}/pay", params={"amount": PRICE},
                             headers={"Idempotency-Key": f"{self.token}-{i}", "X-Via": "shop"}).status_code
        return sent, time.monotonic_ns(), {204: "paid", 409: "refused", 503: "silent"}[status]

    def written(self):
        """Purchases the database has decided, in the order it did so."""
        with closing(db.conn()) as c:
            return [int(key.rsplit("-", 1)[1]) for key, in c.execute(
                "SELECT key FROM billing_idem WHERE key LIKE ? ORDER BY rowid", (self.token + "-%",))]

    def purchases(self, replies, start):
        ms = lambda stamp: round((stamp - start) / 1e6)
        seen = [{} for _ in range(BUYERS)]
        for line in self.trace.read_text().splitlines():
            stamp, i, event, data = json.loads(line)
            seen[i][event] = (ms(stamp), data)
        order, result = self.written(), []
        for i, (sent, answered, reply) in enumerate(replies):
            read = seen[i].get("balance-read")
            done = seen[i].get("ledger-booked") or seen[i].get("ledger-refused")
            result.append(dict(n=self.first + i, reply=reply, sent=ms(sent), answered=ms(answered),
                               read=read and read[0], saw=read and read[1]["read_balance"] // 100,
                               done=done and done[0], charged="ledger-booked" in seen[i],
                               order=order.index(i) if i in order else None))
        return result


def balance(user):
    with closing(db.conn()) as c:
        return storage.balance(c, user) // 100


def record(rule, share, service):
    db.init(reset=True)
    db.set_flag("billing_bug_select", rule == "read")
    db.set_flag("billing_facade_http_pct", share)
    account = "one-" + uuid4().hex[:8]
    together = Wave(1, share, [account] * BUYERS)
    with ThreadPoolExecutor(BUYERS) as pool:
        start = time.monotonic_ns()
        replies = list(pool.map(together.pay, range(BUYERS)))
        first = together.purchases(replies, start)
        others = Wave(1 + BUYERS, share, [f"other-{i}-{uuid4().hex[:8]}" for i in range(BUYERS)])
        service.send_signal(signal.SIGSTOP)
        frozen = time.monotonic_ns()
        try:
            pending = pool.map(others.pay, range(BUYERS))
            time.sleep(FREEZE)
        finally:
            woken = time.monotonic_ns()
            service.send_signal(signal.SIGCONT)
        replies = list(pending)
        silent = [i for i, reply in enumerate(replies) if reply[2] == "silent"]
        deadline = time.monotonic() + 3
        while len(others.written()) < BUYERS and time.monotonic() < deadline:
            time.sleep(.05)
        time.sleep(.1)
        second = others.purchases(replies, frozen)
        # Asking again with the same key must neither fail nor charge twice.
        again = [others.pay(i)[2] for i in silent]
    left = [balance(user) for user in others.users]
    paid = sum(p["reply"] == "paid" for p in first)
    result = dict(rule=rule, share=share, paid=paid, refused=sum(p["reply"] == "refused" for p in first),
                  balance=balance(account), silent=len(silent), late=sum(second[i]["charged"] for i in silent),
                  woken=round((woken - frozen) / 1e6), first=first, second=second)
    booked = sum(p["charged"] for p in first)
    assert booked == paid and result["balance"] == (OPENING - PRICE * booked) // 100, result
    assert again == ["paid"] * len(silent) and left == [(OPENING - PRICE) // 100] * BUYERS, (again, left)
    assert [p["n"] for p in second if p["reply"] == "silent"] == [n for n in range(9, 17) if on_service(n, share)], result
    if rule == "read":
        assert max(p["read"] for p in first) < min(p["done"] for p in first), first
    together.trace.unlink()
    others.trace.unlink()
    return result


def main(repeats):
    service = processes["billing-service"]
    runs = []
    for rule in RULES:
        for share in SHARES:
            series = [record(rule, share, service) for _ in range(repeats or 1)]
            runs.append(series[0])
            spread = {k: "–".join(map(str, sorted({min(r[k] for r in series), max(r[k] for r in series)})))
                      for k in ("paid", "refused", "balance", "silent", "late", "woken")}
            winners = sorted({min(r["first"], key=lambda p: p["order"])["n"] for r in series})
            print(rule, share, spread, "first to be charged:", winners, flush=True)
    if not repeats:
        path = LAB / "flow" / "lab.json"
        path.write_text(json.dumps(dict(recorded=date.today().isoformat(), opening=OPENING // 100, price=PRICE // 100,
                                        runs=runs), separators=(",", ":")) + "\n")
        print(path, path.stat().st_size)


if __name__ == "__main__":
    if sys.version_info < (3, 11):
        sys.exit("Python 3.11 or newer is required")
    # Its own folder and ports: a running panel is not disturbed.
    with tempfile.TemporaryDirectory() as folder:
        ports = dict(MONOLITH_PORT=free_port(), BILLING_SERVICE_PORT=free_port())
        MONOLITH, SERVICE = (f"http://127.0.0.1:{port}" for port in ports.values())
        env = dict(LAB_DB=str(Path(folder) / "lab.db"), PROCESS="recorder", PYTHONDONTWRITEBYTECODE="1",
                   BILLING_FACADE_BY="key", BILLING_SERVICE_URL=SERVICE, BILLING_API_URL=SERVICE,
                   USERS_SERVICE_URL=SERVICE, USERS_API_URL=SERVICE)
        os.environ.update(env)
        from contextlib import closing
        import httpx
        from billing import core, storage
        from lab import charge_trace, db
        db.init()
        processes = {name: subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "--log-level", "warning", module, "--port", str(port)],
            cwd=LAB, env=dict(os.environ, PROCESS=name))
            for name, module, port in (("monolith", "monolith.main:app", ports["MONOLITH_PORT"]),
                                       ("billing-service", "billing_service.main:app", ports["BILLING_SERVICE_PORT"]))}
        client = httpx.Client(timeout=10)
        try:
            for url in (MONOLITH, SERVICE):
                for _ in range(100):
                    try:
                        client.get(url)
                        break
                    except httpx.TransportError:
                        time.sleep(.1)
            main(int(sys.argv[1]) if len(sys.argv) > 1 else 0)
        finally:
            for process in processes.values():
                process.send_signal(signal.SIGCONT)
                process.terminate()
            for process in processes.values():
                process.wait()
