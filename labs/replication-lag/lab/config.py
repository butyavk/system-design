"""Settings shared by the panel, workload and services."""

STORES = ("primary", "replica-a", "replica-b")
APPS = ("app-a", "app-b")
ROUTES = ("round-robin", "window", "write-lsn", "sticky", "seen-lsn", "primary", "bounded")
FAULTS = ("none", "spike", "heavy", "crash")
COMMITS = ("async", "semi-sync")
CAPACITY = 4
ACK_TIMEOUT = 0.95
LEAD = 3.0
DEFAULTS = dict(route="round-robin", fault="spike", commit="async",
                base_ms=260, jitter_ms=100, spike_ms=2800, window_ms=650, wait_ms=400)
PRESETS = {
    "any": {},
    "window": dict(route="window"),
    "write-lsn": dict(route="write-lsn"),
    "sticky": dict(route="sticky"),
    "seen-lsn": dict(route="seen-lsn"),
    "all-primary": dict(route="primary", fault="heavy"),
    "bounded": dict(route="bounded", fault="heavy", wait_ms=850),
    "async-crash": dict(fault="crash"),
    "semi-crash": dict(fault="crash", commit="semi-sync"),
    "no-ack": dict(fault="heavy", commit="semi-sync"),
}


def settings(fields):
    choices = dict(route=ROUTES, fault=FAULTS, commit=COMMITS)
    limits = dict(base_ms=(20, 800), jitter_ms=(0, 400), spike_ms=(1200, 5000),
                  window_ms=(0, 3000), wait_ms=(0, 1500))
    result = DEFAULTS | fields
    for key, value in result.items():
        if key in choices and value in choices[key]:
            continue
        if key in limits and type(value) is int and limits[key][0] <= value <= limits[key][1]:
            continue
        raise ValueError(f"Invalid setting: {key}")
    return result
