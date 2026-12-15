"""Model constants and presets shared by the services, the panel and the checks.

Times are in milliseconds from the start of traffic unless the name says otherwise.
"""
BACKENDS = 5              # backend processes in the pool: backend-1 … backend-5
START = 3                 # backends in service when a run starts
SLOW = 2                  # backend-2 shares its host with a noisy neighbour
SLOTS = 2                 # requests one backend works on at the same time
SERVICE_MS = 40           # work per request on a normal backend
SLOW_SERVICE_MS = 80      # work per request on backend-2 once the neighbour is busy
NEIGHBOUR_AT_MS = 2000    # the neighbour starts its own work
TIMEOUT_MS = 1000         # the balancer gives up on a backend reply after this long
RATE = 90                 # steady requests per second
PEAK_RATE = 160           # requests per second during the traffic spike
RAMP_AT_MS = 4000         # the spike starts
RAMP_UNTIL_MS = 12000     # the spike ends
HEALTH_EVERY_MS = 250     # the balancer checks every backend this often
WARMUP_MS = 4000          # a new backend loads code and caches before it passes a health check
SCALE_EVERY_MS = 250      # the autoscaler reads the backends this often
SCALE_OUT_QUEUE = 4       # waiting requests per ready backend that add a backend
SCALE_OUT_FOR_MS = 500    # how long the queue must stay that long
SCALE_OUT_STEP_MS = 1000  # at most one new backend per second
SCALE_IN_BUSY = 50        # percent of busy slots, averaged over the cooldown, below which a backend can go
COOLDOWN_MS = 5000        # the line must stay short this long, and the pool unchanged, before removing a backend
SEED = 11
SAMPLE_MS = 100
# A run whose clock slipped this much is not a fair measurement: the load generator sent late,
# or readings and autoscaler decisions were missed. The panel reports it; recordings reject it.
LAG_LIMIT_MS = 50         # how late the load generator, a reading or an autoscaler tick may come
BROKEN_GAP_MS = 1000      # a gap this long makes the panel fail the run

ALGORITHMS = ("round_robin", "least_outstanding", "p2c", "random")
NAMES = tuple(f"backend{i}" for i in range(1, BACKENDS + 1))
SERVICES = ("balancer", *NAMES)

DEFAULTS = dict(algorithm="round_robin", autoscale=False, spike=False)
PRESETS = {
    "round-robin": dict(algorithm="round_robin"),
    "least-outstanding": dict(algorithm="least_outstanding"),
    "autoscale": dict(algorithm="least_outstanding", autoscale=True, spike=True),
    "p2c": dict(algorithm="p2c"),
    "random": dict(algorithm="random"),
    "no-autoscale": dict(algorithm="least_outstanding", spike=True),
}
RECORDED = ("round-robin", "least-outstanding", "autoscale")


def settings(values):
    if not isinstance(values, dict) or values.keys() - DEFAULTS.keys():
        raise ValueError("Unknown setting")
    result = DEFAULTS | values
    if result["algorithm"] not in ALGORITHMS:
        raise ValueError("Unknown algorithm")
    if type(result["autoscale"]) is not bool or type(result["spike"]) is not bool:
        raise ValueError("autoscale and spike are true or false")
    return result


def duration_ms(cfg):
    # Every run is as long as the spike run, so the shared player timeline fits all of them.
    return 20000


def rate_at(cfg, t_ms):
    return PEAK_RATE if cfg["spike"] and RAMP_AT_MS <= t_ms < RAMP_UNTIL_MS else RATE


def service_ms(index, t_ms):
    return SLOW_SERVICE_MS if index == SLOW and t_ms >= NEIGHBOUR_AT_MS else SERVICE_MS
