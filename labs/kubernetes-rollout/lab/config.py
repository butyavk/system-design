"""The fixed workload, the model's timing constants and the run presets.

The model runs ten times faster than the Kubernetes objects it stands for:
one model second equals TIME_SCALE real seconds in the generated YAML.
"""
TIME_SCALE = 10

REPLICAS = 3
MAX_SURGE = 1
MAX_UNAVAILABLE = 0

RATE = 60                   # requests per second through the Service, open loop
SERVICE_MS = 100            # time a warm pod spends on one request
SLOW_EVERY = 11             # every 11th request is a slow report (11 is prime to 3 and 4 endpoints)…
SLOW_MS = 1500              # …that takes this long, so some are in flight when SIGTERM comes
CLIENT_TIMEOUT_MS = 2000
TRIGGER_MS = 2000           # the new version is applied at this moment
MAX_MS = 14000              # every run lasts this long, so runs share one clock
SAMPLE_MS = 100

WARMUP_MS = 1500            # a new pod loads its data before it can answer
ENDPOINT_DELAY_MS = 300     # time for an endpoint change to reach every Service proxy
PROBE_PERIOD_MS = 200       # readiness probe period
LIVENESS_PERIOD_MS = 500
PROBE_TIMEOUT_MS = 100
LIVENESS_FAILURES = 3
MIN_READY_MS = 1000         # a pod must stay ready this long to count as available
PRESTOP_MS = 1000           # preStop sleep before SIGTERM
GRACE_MS = 3000             # terminationGracePeriodSeconds, then SIGKILL
# The first crash restarts at once; repeated crashes wait 10 s, 20 s, 40 s… in real time.
BACKOFF_MS = (0, 1000, 2000, 4000, 8000)
PROGRESS_DEADLINE_MS = 10000
MEMORY_POLL_MS = 50

# Memory each version reports: a base plus a share per request in flight (MiB).
MEMORY = {"v1": (80, 4), "v2": (134, 4)}
MEMORY_REQUEST_MIB = 128
LIMITS_MIB = (256, 140)
CPU_REQUEST_M = 250
CPU_LIMIT_M = 500

PODS = tuple(f"pod-{i}" for i in range(1, 2 * REPLICAS + 1))   # pod-1..3 old, pod-4..6 new

SWITCHES = {
    "readiness": (False, True),
    "liveness": (False, True),
    "prestop": (False, True),
    "drain": (False, True),
    "min_ready": (False, True),
    "limit": LIMITS_MIB,
}
DEFAULTS = {"readiness": False, "liveness": False, "prestop": False, "drain": False,
            "min_ready": False, "limit": 256}

SAFE = {"readiness": True, "liveness": True, "prestop": True, "drain": True, "min_ready": True}
PRESETS = {
    "no-probes": {},
    "graceful": SAFE,
    "low-limit": SAFE | {"limit": 140},
}


def settings(values):
    if not isinstance(values, dict) or values.keys() - SWITCHES.keys():
        raise ValueError("Unknown switch")
    result = DEFAULTS | values
    for name, selected in result.items():
        if selected not in SWITCHES[name] or type(selected) is not type(SWITCHES[name][0]):
            raise ValueError(f"Invalid value for {name}")
    return result
