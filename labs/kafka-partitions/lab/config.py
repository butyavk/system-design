"""Shared scale and experiment settings. All durations are model ticks."""
TICK = .05
TRIGGER = 120
LEAVE = 220
INPUT_END = 320
END = 400
HANDOFF = 14
HOT_STORE = 3
WORKERS = tuple(f"consumer-{i}" for i in range(1, 17))
SERVICES = ("broker", "sink", *WORKERS)

DEFAULTS = dict(partitions=4, consumers=4, rate=24, hot=0, salt=1,
                protocol="cooperative", batch=12, work=2, poll=60, session=20,
                commit="after", idempotent=False, trigger="none")
LIMITS = dict(partitions=(1, 8), consumers=(1, 16), rate=(10, 240), hot=(0, 100),
              salt=(1, 8), batch=(1, 32), work=(1, 8), poll=(4, 160), session=(4, 100))
CHOICES = dict(protocol=("eager", "cooperative"), commit=("before", "after"),
               trigger=("none", "hot", "join", "crash", "slow"))

PRESETS = {
    "hot": dict(hot=75, trigger="hot"),
    "capacity": dict(rate=52),
    "extra": dict(rate=52, consumers=8),
    "partitions": dict(rate=52, partitions=8, consumers=8),
    "salt": dict(hot=75, salt=4, trigger="hot"),
    "eager": dict(rate=22, consumers=3, protocol="eager", trigger="join"),
    "cooperative": dict(rate=22, consumers=3, trigger="join"),
    "before": dict(rate=18, consumers=4, batch=16, trigger="crash", commit="before"),
    "after": dict(rate=18, consumers=4, batch=16, trigger="crash"),
    "idempotent": dict(rate=18, consumers=4, batch=16, trigger="crash", idempotent=True),
    "storm": dict(rate=15, partitions=3, consumers=3, batch=12, work=1, poll=26, trigger="slow"),
    "smaller": dict(rate=15, partitions=3, consumers=3, batch=4, work=1, poll=26, trigger="slow"),
    "longer": dict(rate=15, partitions=3, consumers=3, batch=12, work=1, poll=76, trigger="slow"),
}

# The experiment on the web page (record_lab.py): orders with three events each.
HOT_ORDERS, COLD_ORDERS = 60, 20
SALE_END = 230                     # the last order is placed before this tick
STEP_GAP = (4, 12)                 # ticks between created, paid and shipped
QUICK, SLOW, SLOW_EVERY = 2, 8, 10  # most events take QUICK ticks, about one in SLOW_EVERY takes SLOW


def validate(settings):
    if settings.keys() - DEFAULTS.keys():
        raise ValueError("Unknown switch")
    settings = DEFAULTS | settings
    for name, (low, high) in LIMITS.items():
        if type(settings[name]) is not int or not low <= settings[name] <= high:
            raise ValueError(f"{name}: expected an integer from {low} to {high}")
    for name, choices in CHOICES.items():
        if settings[name] not in choices:
            raise ValueError(f"{name}: expected one of {', '.join(choices)}")
    if type(settings["idempotent"]) is not bool:
        raise ValueError("idempotent: expected a boolean")
    if settings["salt"] > settings["partitions"]:
        raise ValueError("Salt lanes must fit in the partition count")
    if settings["trigger"] == "join" and settings["consumers"] == len(WORKERS):
        raise ValueError("A member must be available to join")
    return settings
