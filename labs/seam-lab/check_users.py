#!/usr/bin/env python3
"""End-to-end check of the users seam on a running lab. Resets the lab data and restores the default switches."""
import os
import time

import httpx

PANEL = os.environ.get("PANEL_URL", "http://127.0.0.1:8090")
client = httpx.Client(timeout=6)


def flag(name, value):
    assert client.post(PANEL + "/api/flags", json={"name": name, "value": value}).raise_for_status().json()["ok"]


def state():
    return client.get(PANEL + "/api/state").raise_for_status().json()


def wait(predicate, timeout=20):
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        s = state()
        if predicate(s):
            return s
        time.sleep(0.1)
    raise AssertionError(f"Condition not met: {state()['paths']} {state()['sources']}")


def path(s, via):
    return any(p["via"] == via for p in s["paths"])


def report(label, s):
    k, a = s["sources"]["verifier"], s["sources"]["app"]
    print(f"{label} · verifier ok={k['ok']} denied={k['denied']} unavailable={k['unavailable']} · "
          f"app ok={a['ok']} unavailable={a['unavailable']} · double_hop={s['totals']['double_hop']} "
          f"dup={s['totals']['dup_keys']}", flush=True)
    print("  " + " | ".join(sorted(f"{p['via']} [{p['process']}]" for p in s["paths"])), flush=True)


def run():
    client.post(PANEL + "/api/reset?what=all").raise_for_status()
    flag("traffic_on", 1)
    report("Start · verification writes by SQL", wait(lambda s: path(s, "verifier>SQL") and path(s, "app>monolith>facade:local")))

    flag("revoke_sql", 1)          # the wrong order: access revoked while the verification service still writes by SQL
    report("Mistake · access revoked too early", wait(lambda s: s["sources"]["verifier"]["denied"] > 0))
    flag("revoke_sql", 0)

    flag("client_http_pct", 100)
    report("Step 2 · client flag 100%", wait(lambda s: not path(s, "verifier>SQL") and path(s, "verifier>ingress>monolith")))

    flag("facade_http_pct", 100)
    flag("bug_mono_api_via_facade", 1)
    s = wait(lambda s: s["totals"]["double_hop"] > 0)
    report("Mistake · monolith API through the facade", s)
    flag("bug_mono_api_via_facade", 0)

    flag("ingress_service_pct", 100)
    s = wait(lambda s: not any("ingress>monolith" in p["via"] for p in s["paths"])
             and not path(s, "app>monolith>facade:local") and s["sources"]["verifier"]["unavailable"] == 0)
    report("Step 3 · facade and weights 100%", s)

    client.post(PANEL + "/api/reset?what=counters").raise_for_status()
    wait(lambda s: path(s, "verifier>ingress>user-service"))
    for name in ("cleanup_sql", "revoke_sql", "cleanup_flag", "cleanup_mono_api", "cleanup_addr"):
        flag(name, 1)
    time.sleep(11)                 # let the 10-second window hold only post-cleanup traffic
    s = state()
    assert s["sources"]["verifier"]["ok"] > 0 and s["sources"]["app"]["ok"] > 0, s["sources"]
    for src in ("verifier", "app"):
        v = s["sources"][src]
        assert v["unavailable"] == v["denied"] == v["no_route"] == v["other"] == 0, (src, v)
    assert not any(p["process"] == "monolith" for p in s["paths"]), s["paths"]
    assert path(s, "app>monolith>facade:http>ingress>user-service"), s["paths"]
    assert s["totals"]["dup_keys"] == 0
    report("Cleanup · five steps in order, nothing broke", s)


if __name__ == "__main__":
    try:
        run()
        print("OK · all checks passed")
    finally:
        client.post(PANEL + "/api/reset?what=all")
        print("Reset all · done")
        client.close()
