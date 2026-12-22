"""Measure a simulator preset in the running panel, including hot reads sent after expiry."""
import argparse
import json

from check_stampede import ERRORS, api, finish_preset


def sample(name):
    api("run", {"name": name})
    summary = finish_preset()
    stats = api("stats")
    hot_errors = sum(row.get("hot_" + status, 0)
                     for row in stats["users"].values() for status in ERRORS)
    return dict(mode=name, rate=stats["run"]["cfg"]["rate"], attempts=summary["herd"],
                errors=summary["other_errors"], timeouts=sum(
                    row.get("timeout", 0) - row.get("hot_timeout", 0)
                    for row in stats["users"].values()),
                rejected=summary["db_reject"], hot_done=stats["hot"].get("done", 0),
                queue=summary["queue"], reuse=sum(row.get("phone_reuse", 0)
                                                   for row in stats["users"].values()),
                hot_errors=hot_errors, hot_p99=stats["hot_p99"], stale=summary["stale"],
                sent=summary["received"], lag_ms=summary["lag_ms"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("name", choices=["naive", "single", "lease", "swr"])
    print(json.dumps(sample(parser.parse_args().name)))
