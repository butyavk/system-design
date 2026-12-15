"""Presets and validated overrides shared by the panel and headless check."""
LEAD = 1.2
AFTER = 5
TICK = 0.12
PUBLISH_TIMEOUT = 0.45
SLOW_PUBLISH = 0.23
RESTART_DELAY = 0.09
SERVICES = ("broker", "orders", "relay", "shipping")

DEFAULTS = dict(mode="outbox", order_crash=0, rollback=0, outage=0, slow=False,
                ambiguous=0, relay_crash=0, consumer_crash=0, dedup=True,
                ordering="single", version_check=False, relay_pause=0)
DUPLICATION = dict(ambiguous=11, relay_crash=7, consumer_crash=9, outage=1)
PRESETS = {
    "db-first": dict(mode="db-first", order_crash=5),
    "publish-first": dict(mode="publish-first", rollback=5),
    "inside": dict(mode="inside", rollback=5, slow=True),
    "outbox": dict(**DUPLICATION, rollback=5, dedup=False),
    "dedup": dict(**DUPLICATION, rollback=5),
    "parallel": dict(ordering="parallel"),
    "partitioned": dict(ordering="partitioned"),
    "version": dict(ordering="parallel", version_check=True),
    "lag": dict(relay_pause=3),
}
RANGES = dict(order_crash=(0, 30), rollback=(0, 30), outage=(0, 5),
              ambiguous=(0, 30), relay_crash=(0, 30), consumer_crash=(0, 30),
              relay_pause=(0, 5))
CHOICES = dict(mode=("db-first", "publish-first", "inside", "outbox"),
               ordering=("single", "parallel", "partitioned"))


def settings(preset, overrides):
    if preset not in PRESETS or not isinstance(overrides, dict):
        raise ValueError("Unknown preset or invalid overrides")
    result = DEFAULTS | PRESETS[preset]
    for key, value in overrides.items():
        if key not in DEFAULTS or type(value) is not type(DEFAULTS[key]):
            raise ValueError(f"Invalid switch: {key}")
        if key in RANGES and not RANGES[key][0] <= value <= RANGES[key][1]:
            raise ValueError(f"Outside allowed range: {key}")
        if key in CHOICES and value not in CHOICES[key]:
            raise ValueError(f"Unknown option: {key}")
        result[key] = value
    return result


def every(number, frequency):
    return frequency > 0 and number % frequency == 0


# "Order crash every N" counts from this order. The db-first and outbox presets use the same N, and
# with no offset the orders that crash after their commit in one are the orders that roll back in the
# other. Counting from order 1 leaves them different orders, so an order that is lost in one run is
# saved in the other. The number of crashes among orders 9-44 stays the same.
ORDER_CRASH_FROM = 1


def crashes(number, frequency):
    return every(number - ORDER_CRASH_FROM, frequency)
