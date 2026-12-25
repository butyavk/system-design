"""Drive every preset through the same API as the UI and check the measured effects."""
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request

from lab import config as c

URL = os.environ.get("PANEL_URL", "http://127.0.0.1:8191")
ERRORS = ("timeout", "db_reject", "shed", "unavailable")


def api(path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(URL + "/api/" + path, data, {"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=4) as response:
        return json.load(response)


def summarize(stats):
    users, db = ({int(k): v for k, v in stats[name].items()} for name in ("users", "db"))
    seconds = range(-c.LEAD, c.AFTER)
    warm = [users[k] for k in (-9, -8, -7, -6)]
    samples = [users.get(k, {}) for k in seconds]
    queries = [db.get(k, {}) for k in seconds]
    errors = [sum(row.get(error, 0) for error in ERRORS) for row in samples]
    hot_errors = sum(row.get("hot_" + error, 0) for row in samples for error in ERRORS)
    return dict(
        herd=stats["hot"].get("attempts", 0),
        hot_admitted=stats["hot"].get("admitted", 0),
        warm_hot_rate=round(sum(v for row in warm for k, v in row.items()
                                if k.startswith("hot_")) / len(warm)),
        warm_p99=round(max(row["p99"] for row in warm)),
        p99=round(max(row.get("p99", 0) for row in samples)),
        max_ms=round(max(row.get("max_ms", 0) for row in samples)),
        attempts=max(row.get("attempts", 0) for row in queries),
        queue=max(row.get("queue", 0) for row in queries),
        stale=sum(row.get("stale", 0) for row in samples),
        stale_ms=round(max(row.get("stale_ms", 0) for row in samples)),
        early=sum(row.get("early", 0) for row in queries),
        early_seconds=[k for k in seconds if db.get(k, {}).get("early")],
        errors=sum(errors),
        other_errors=sum(errors) - hot_errors,
        timeouts=sum(row.get("timeout", 0) for row in samples),
        db_reject=sum(row.get("rejected", 0) for row in queries),
        shed=sum(row.get("shed", 0) for row in samples),
        impact_s=sum(bool(failed or row.get("stale") or row.get("p99", 0) > 150)
                     for row, failed in zip(samples, errors)),
        received=sum(row.get("sent", 0) for row in samples),
        lag_ms=round(stats["run"]["max_lag"] * 1000),
    )


def clean_sample(row):
    # Warm traffic includes ordinary 100 ms misses to new keys.
    return row["warm_p99"] < 150 and row["lag_ms"] < 75


def finish_preset():
    deadline = time.monotonic() + c.LEAD + c.AFTER + 4
    while True:
        stats = api("stats")
        run = stats["run"]
        if run["error"] or time.monotonic() >= deadline:
            raise AssertionError(run)
        if not run["active"]:
            return summarize(stats)
        time.sleep(.25)


def check(results):
    for name, r in results.items():
        assert 5000 <= r["received"] <= 5800, (name, r)
        if name == "naive":
            assert r["herd"] >= 25 and r["hot_admitted"] > len(c.APPS), r
            assert r["queue"] == c.QUEUE and r["other_errors"] >= 15 and r["impact_s"] >= 2, r
        elif name == "single":
            assert r["herd"] == len(c.APPS) and r["p99"] >= 750 and r["other_errors"] > 0, r
        elif name == "lease":
            assert r["herd"] == 1 and r["p99"] >= 750 and r["errors"] == 0, r
        elif name == "swr":
            assert r["herd"] == 1 and r["stale"] > 20 and r["p99"] < 150 and r["errors"] == 0, r
        elif name == "xfetch":
            assert r["herd"] == r["early"] == 1 and max(r["early_seconds"]) < -1, r
            # One slow miss to another key is enough to lift p99 of a single second a little over 150 ms.
            assert r["p99"] < 200 and r["max_ms"] >= 750 and r["stale"] == r["errors"] == 0, r
        elif name == "wave":
            assert r["queue"] == c.QUEUE and r["attempts"] > c.CAPACITY, r
        elif name == "jitter":
            assert r["errors"] > 0, r
        elif name == "cold":
            assert r["queue"] == c.QUEUE and r["db_reject"] > 0, r
        else:
            assert r["queue"] == r["db_reject"] == r["timeouts"] == 0 and r["shed"] > 0, r


    for baseline, defence in (("wave", "jitter"), ("cold", "limit")):
        if baseline in results and defence in results:
            assert results[defence]["attempts"] < results[baseline]["attempts"]
    if "wave" in results and "jitter" in results:
        assert results["jitter"]["errors"] < results["wave"]["errors"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("names", nargs="*", metavar="PRESET", help=", ".join(c.PRESETS))
    args = parser.parse_args()
    names = args.names or c.PRESETS
    for name in names:
        if name not in c.PRESETS:
            parser.error(f"unknown preset: {name}")
    results = {}
    started = False
    try:
        for name in names:
            for attempt in range(3):
                api("run", {"name": name})
                started = True
                if attempt == 0:
                    try:
                        api("run", {"name": name})
                    except urllib.error.HTTPError as error:
                        if error.code != 409:
                            raise
                    else:
                        raise AssertionError("Duplicate Run accepted")
                result = finish_preset()
                if clean_sample(result):
                    results[name] = result
                    print(name, json.dumps(result), flush=True)
                    break
                print(f"Discarded {name} sample: warm p99={result['warm_p99']} ms, "
                      f"generator lag={result['lag_ms']} ms", file=sys.stderr, flush=True)
            else:
                raise AssertionError(f"{name}: three samples exceeded the host timing thresholds")
        check(results)
    finally:
        if started:
            api("reset", {})
    print("Checks passed")


if __name__ == "__main__":
    main()
