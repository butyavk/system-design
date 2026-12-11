"""Run against a live local or Docker panel. Print measurements as JSON lines."""
import argparse
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import json
import time

from lab.config import BIG, PRESETS


def request(base, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    with urlopen(Request(base + path, data, {"Content-Type": "application/json"}), timeout=5) as reply:
        return json.load(reply)


def reject(base, body, status):
    try:
        request(base, "/api/control", body)
    except HTTPError as exc:
        assert exc.code == status, (exc.code, status)
    else:
        raise AssertionError(f"Expected HTTP {status}")


def run(base, preset):
    started = request(base, "/api/control", {"action": "run", "preset": preset})
    assert started["running"] and not started["history"]
    reject(base, {"action": "run", "preset": preset}, 409)
    deadline = time.monotonic() + 25
    while time.monotonic() < deadline:
        state = request(base, "/api/state")
        assert state["epoch"] == started["epoch"] and not state["error"], state["error"]
        if not state["running"]:
            break
        time.sleep(.2)
    else:
        raise AssertionError(f"{preset} did not finish")
    rows = state["history"]
    last = rows[-1]
    result = state["result"]
    for key in ("peak", "reads", "rebuild_reads", "status_reads", "copies", "inserts", "removals",
                "store_errors", "replica_hits", "shared"):
        result[key] = last[key]
    result.update(entries=rows[0]["entries"], big_p99=max((r["big"][1] or 0) for r in rows),
                  example=last["example"], peak_reads=max(r["read_rate"] for r in rows),
                  deleted_views=sum(r["deleted_views"] for r in rows))
    result["peak_oldest_ordinary"] = max(row["oldest_ordinary"] for row in rows)
    opened = result.pop("open_example")
    if result["partial"]:
        assert opened["partial"] and opened["posts"] and not opened["error"]
        assert all(post[1] < BIG for post in opened["posts"])
    print(json.dumps(dict(preset=preset, **result)), flush=True)
    return result


def verify(r):
    w, rd, hy = (r[k] for k in ("write", "read", "hybrid"))
    assert w["celebrity_size"] == 2400 and w["peak"] >= 2400
    assert w["example"]["lag"] > 3500 and w["burst"][1] > 4 * w["baseline"][1]
    assert w["big_p99"] > 3500 and w["peak_oldest_ordinary"] > 3500
    assert rd["post_p99"] < 100 and rd["inserts"] == 0
    assert rd["p99"] > 3 * w["p99"] and rd["store_errors"] > 0
    assert hy["celebrity_size"] == 0 and hy["burst"][1] < w["burst"][1] / 3
    assert hy["cohort_many"] > 4 * hy["cohort_one"]
    all_users, active = r["all"], r["active"]
    assert active["inserts"] < all_users["inserts"] / 2
    assert active["entries"] < all_users["entries"] / 2
    assert active["return_p99"] > all_users["return_p99"] + 50 and active["rebuild_reads"] > 0
    assert active["errors"] == 0
    verify_loss(r)
    copies, filtered, retract = (r[k] for k in ("copies", "filter", "retract"))
    assert filtered["deleted_users"] == 0 and filtered["status_reads"] > 300
    assert 0 < retract["deleted_users"] < copies["deleted_users"]
    assert retract["removals"] == 2400 and retract["last_deleted"] < copies["last_deleted"]


def verify_loss(r):
    loss, limit, replica = (r[k] for k in ("loss", "limit", "replica"))
    assert loss["store_errors"] > 0
    # The healthy shard slows down reliably; its errors are occasional (0-3 per run).
    assert loss["shards"]["lost"]["errors"] > 0
    assert loss["shards"]["healthy"]["p99"] >= 1.25 * loss["shards"]["healthy"]["baseline_p99"]
    assert loss["shards"]["healthy"]["p99"] > r["limit"]["shards"]["healthy"]["p99"]
    assert limit["store_errors"] == 0 and limit["errors"] == 0
    assert 0 < limit["partial"] <= loss["errors"] and limit["shared"] > 0
    healthy = limit["shards"]["healthy"]
    assert healthy["p99"] <= healthy["baseline_p99"] + 60
    assert limit["shards"]["lost"]["p99"] > replica["shards"]["lost"]["p99"]
    assert replica["errors"] == replica["partial"] == 0
    assert loss["empty"] == limit["empty"] == replica["empty"] == 0
    assert replica["replica_hits"] > 0 and replica["rebuild_reads"] == 0
    assert replica["entries"] == 2 * loss["entries"] and replica["copies"] == replica["inserts"]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:8195")
    selection = parser.add_mutually_exclusive_group()
    selection.add_argument("--preset", choices=PRESETS)
    selection.add_argument("--cache-loss", action="store_true", help="Run and compare the three cache-loss presets")
    args = parser.parse_args()
    reject(args.url, {"action": "run", "settings": {"threshold": True}}, 422)
    reject(args.url, {"action": "run", "settings": {"mode": "invalid"}}, 422)
    if args.preset:
        result = run(args.url, args.preset)
        if args.preset == "write":
            assert result["example"]["lag"] > 3500
    elif args.cache_loss:
        verify_loss({preset: run(args.url, preset) for preset in ("loss", "limit", "replica")})
    else:
        verify({preset: run(args.url, preset) for preset in PRESETS})
    reset = request(args.url, "/api/control", {"action": "reset"})
    assert not reset["history"] and not reset["running"] and not reset["error"]
    print("PASS", flush=True)


if __name__ == "__main__":
    main()
