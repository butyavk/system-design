# Lab only: one consistent read for both reconciliations and the path history.
import time

from lab.wallet_db import CLEANUP, PERCENT_FLAGS


def cleanup_options(flags, paths, errors):
    # "Done" is measured on live writes: an empty window proves nothing, so each step also needs
    # fresh successful writes on the route that replaces the one being removed.
    active = {p["via"] for p in paths}
    live = lambda part: any(part in v for v in active)
    checks = [
        (flags[PERCENT_FLAGS[0]] == 100 and live("deposit>ingress") and "deposit>SQL" not in active,
         "need_client"),
        (True, ""),
        (flags[PERCENT_FLAGS[1]] == 100 and live("facade:http") and not live("facade:local")
         and not errors.get("shop", 0), "need_facade"),
        (flags[PERCENT_FLAGS[2]] == 100 and live("ingress>wallet-service") and not live("ingress>monolith")
         and not errors.get("deposit", 0) and not errors.get("app", 0),
         "need_weights"),
        (True, ""),
    ]
    if not active:
        checks = [(ok, "need_traffic" if reason else reason) for ok, reason in checks]
    options = {}
    for i, (flag, (ok, reason)) in enumerate(zip(CLEANUP, checks)):
        previous_done = i == 0 or flags[CLEANUP[i - 1]]
        following_done = i + 1 < len(CLEANUP) and flags[CLEANUP[i + 1]]
        if flags[flag]:
            options[flag] = {"ok": not following_done,
                             "reason": "undo_next" if following_done else "done"}
        else:
            options[flag] = {"ok": bool(previous_done and ok),
                             "reason": reason if previous_done else "do_previous"}
    return options


def snapshot(c, flags, since, window):
    def scalar(sql, params=()):
        return c.execute(sql, params).fetchone()[0]

    paths = [{"via": via, "process": process, "operation": op, "rps": round(n / window, 1)}
             for via, process, op, n in c.execute(
                 "SELECT via, process, operation, count(*) FROM wallet_writes WHERE ts > ? "
                 "GROUP BY via, process, operation ORDER BY count(*) DESC, via, operation", (since,))]
    status = dict.fromkeys(("HELD", "SENDING", "CONFIRMED", "FAILED"), 0)
    status.update(c.execute("SELECT status, count(*) FROM wallet_withdrawals GROUP BY status"))
    balances, negative, deficit = c.execute(
        "SELECT coalesce(sum(balance),0), count(CASE WHEN balance<0 THEN 1 END), "
        "-coalesce(sum(min(balance,0)),0) FROM wallet_balances").fetchone()
    holds = scalar("SELECT coalesce(sum(amount),0) FROM wallet_holds")
    ledger = scalar("SELECT coalesce(sum(delta),0) FROM wallet_ledger")
    shop = scalar("SELECT -coalesce(sum(delta),0) FROM wallet_ledger WHERE kind='debit'")
    in_flight = scalar("SELECT coalesce(sum(p.amount),0) FROM provider_payments p "
                       "JOIN wallet_withdrawals w ON p.id=w.id WHERE w.status='SENDING'")
    provider = scalar("SELECT provider_balance FROM wallet_meta")
    errors = dict(c.execute("SELECT substr(source,8), count(*) FROM events "
                            "WHERE ts>? AND source LIKE 'wallet:%' AND outcome NOT IN ('ok','business') "
                            "GROUP BY source", (since,)))
    return {
        "paths": paths, "errors": errors, "cleanup": cleanup_options(flags, paths, errors),
        "status": status, "stuck": scalar("SELECT count(*) FROM wallet_withdrawals "
                                          "WHERE updated<? AND status IN ('HELD','SENDING')", (time.time()-3,)),
        "negative": negative, "deficit": deficit,
        "duplicates": scalar("SELECT count(*) FROM (SELECT key, operation FROM wallet_writes "
                             "GROUP BY key, operation HAVING count(*)>1)"),
        "double_paid": scalar("SELECT count(*) FROM (SELECT id FROM provider_payments GROUP BY id HAVING count(*)>1)"),
        "balances": balances, "holds": holds, "ledger": ledger, "ledger_diff": balances + holds - ledger,
        "shop": shop, "in_flight": in_flight, "provider": provider,
        "provider_diff": balances + holds + shop - in_flight - provider,
    }
