#!/usr/bin/env python3
"""Run the retry storm experiments against a running lab, then reset it."""
import argparse
import math
import time

import httpx

PANEL = "http://127.0.0.1:8190"
WINDOW = 5
RECOVERED = 10
BASELINE_TRIES = 3
EXPERIMENTS = {
    "naive": ({}, 30),
    "exp": ({"backoff": "exp"}, 30),
    "jitter": ({"backoff": "jitter"}, 30),
    "budget": ({"budget": 1, "client_retries": 0}, 45),
    "breaker": ({"breaker": 1}, 20),
    "deadline+shed": ({"deadline": 1, "shed": 1}, 15),
    "all": ({
        "backoff": "jitter", "budget": 1, "client_retries": 0, "breaker": 1,
        "deadline": 1, "shed": 1,
    }, 20),
    "down": ({}, 15),
}
STAYS_DOWN = {"naive", "exp", "jitter"}


def configure(client, settings):
    for name, value in settings.items():
        client.post("/api/config", json={"name": name, "value": value}).raise_for_status()


def reset(client):
    client.post("/api/reset").raise_for_status()


def wait_for_idle(client):
    # Reset invalidates previous requests, but their connections and queue
    # entries can outlive the reset response. Wait for two quiet seconds.
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        rows = client.get("/api/state").raise_for_status().json()["seconds"][-2:]
        if len(rows) == 2 and all(
            row.get("back.queue") == 0
            and not any(row.get(key, 0) for key in ("client.users", "front.attempts", "back.arrived", "back.done"))
            for row in rows
        ):
            return
        time.sleep(0.5)
    raise AssertionError("previous traffic or a missing backend sample prevented a clean baseline after reset")


def sample(client, label, end, width=WINDOW):
    # A virtual machine can set its clock back while the check sleeps, so wait
    # until the panel itself has finished the last second of the window.
    deadline = time.monotonic() + 10
    while True:
        state = client.get("/api/state").raise_for_status().json()
        if state["now"] >= end or time.monotonic() > deadline:
            break
        time.sleep(0.2)
    rows = state["seconds"]
    stop = len(rows) - (state["now"] - end)
    if not width <= stop <= len(rows):
        raise ValueError(f"No complete {width}-second window ending at {end}")
    rows = rows[stop - width:stop]

    def total(key):
        return sum(row.get(key, 0) for row in rows)

    def peak(key):
        return max(row.get(key, 0) for row in rows)

    ok = total("client.user_ok") / width
    arrivals = total("back.arrived")
    amplification = arrivals / max(total("client.users"), 1)
    print(
        f"{label:10} ok/s {ok:5.1f} | back arr/s {arrivals / width:5.0f} "
        f"amp {amplification:5.1f} | done/s {total('back.done') / width:4.0f} "
        f"wasted/s {total('back.wasted') / width:4.0f} | queue max {peak('back.queue'):5.0f} "
        f"shed/s {total('back.shed') / width:4.0f} expired/s {total('back.expired') / width:4.0f} "
        f"overflow/s {total('back.overflow') / width:4.0f} breaker {peak('front.breaker_open'):.0f}",
        flush=True,
    )
    return ok, amplification


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def run(client, name):
    settings, limit = EXPERIMENTS[name]
    trigger = "backend_down" if name == "down" else "backend_stall"
    print(f"=== {name} {settings} trigger={trigger}", flush=True)
    # Without protection a short hiccup of a busy machine, or a chance burst of
    # requests, can start a storm before the trigger. Then begin again.
    for attempt in range(BASELINE_TRIES):
        if attempt:
            print("the baseline was not healthy, starting again", flush=True)
        reset(client)
        wait_for_idle(client)
        configure(client, settings)
        configure(client, {"traffic_on": 1})
        time.sleep(10)
        baseline, _ = sample(client, "baseline", math.floor(time.time()), width=8)
        if baseline >= RECOVERED:
            break
    require(baseline >= RECOVERED,
            f"no healthy baseline in {BASELINE_TRIES} tries: {baseline:.1f} user_ok/s, need ≥ {RECOVERED}")

    # Start on a whole second: otherwise up to a second of normal traffic
    # falls into the trigger window and hides part of the amplification.
    trigger_start = math.floor(time.time()) + 1
    while time.time() < trigger_start:
        time.sleep(0.01)
    configure(client, {trigger: 1})
    time.sleep(WINDOW)
    configure(client, {trigger: 0})
    trigger_end = trigger_start + WINDOW
    poll_start = time.monotonic()
    _, storm_amp = sample(client, "trigger", trigger_end)

    for elapsed in range(WINDOW, limit + 1, WINDOW):
        time.sleep(max(0, poll_start + elapsed - time.monotonic()))
        ok, _ = sample(client, f"+{elapsed}s", trigger_end + elapsed)
        if name not in STAYS_DOWN and ok >= RECOVERED:
            return f"recovered by +{elapsed}s ({ok:.1f} user_ok/s)"

    if name in STAYS_DOWN:
        require(ok < 2, f"expected < 2 user_ok/s at +{limit}s, observed {ok:.1f}")
        if name == "naive":
            require(storm_amp >= 6, f"expected storm amplification ≥ 6×, observed {storm_amp:.1f}×")
        return f"still stalled at +{limit}s ({ok:.1f} user_ok/s, trigger amplification {storm_amp:.1f}×)"
    raise AssertionError(f"did not recover within {limit}s (last window {ok:.1f} user_ok/s)")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("experiments", nargs="*", metavar="EXPERIMENT",
                        help="choose from " + ", ".join(EXPERIMENTS) + " (default: all experiments)")
    args = parser.parse_args()
    names = args.experiments or EXPERIMENTS
    for name in names:
        if name not in EXPERIMENTS:
            parser.error(f"unknown experiment {name!r}")

    failed = False
    # The polling interval matches Uvicorn's keep-alive timeout. Open a fresh
    # connection so a poll cannot race the server closing the idle connection.
    limits = httpx.Limits(max_keepalive_connections=0)
    with httpx.Client(base_url=PANEL, timeout=15, trust_env=False, limits=limits) as client:
        try:
            for name in names:
                try:
                    result = run(client, name)
                except (AssertionError, httpx.HTTPError, KeyError, ValueError) as exc:
                    print(f"FAIL {name}: {exc}", flush=True)
                    failed = True
                else:
                    print(f"PASS {name}: {result}", flush=True)
        finally:
            try:
                reset(client)  # The reset API also switches traffic off.
            except httpx.HTTPError as exc:
                print(f"FAIL final reset: {exc}", flush=True)
                failed = True
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
