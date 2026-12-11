"""The fixed demonstration workload and the public panel switches."""
TRIGGER = 2
DURATION = 6
LIMIT = 12
BURST = 20
GATEWAYS = 4
SLOTS = 4
SERVICE_TIME = .05
QUEUE = 20
STORE_DELAY = .004
SLOW_DELAY = .25
TIMEOUT = .060
KINDS = ("ordinary", "app", "bot")
SERVICES = ("store", "backend", *(f"gateway{i}" for i in range(GATEWAYS)))

CHOICES = {
    "algorithm": ("off", "fixed", "sliding", "token"),
    "scope": ("shared", "local"),
    "write": ("atomic", "split"),
    "event": ("flood", "boundary", "batch", "slow", "down"),
    "fallback": ("open", "closed", "local"),
}
DEFAULTS = {name: values[0] for name, values in CHOICES.items()}


def settings(values):
    if not isinstance(values, dict) or values.keys() - CHOICES.keys():
        raise ValueError("Unknown switch")
    result = DEFAULTS | values
    for name, selected in result.items():
        if selected not in CHOICES[name]:
            raise ValueError(f"Invalid value for {name}")
    if result["write"] == "split" and (result["scope"], result["algorithm"]) != ("shared", "fixed"):
        raise ValueError("GET + SET requires a shared fixed window")
    return result


PRESETS = {
    "unlimited": {},
    "protected": {"algorithm": "fixed"},
    "fixed": {"algorithm": "fixed", "event": "boundary"},
    "sliding": {"algorithm": "sliding", "event": "boundary"},
    "token": {"algorithm": "token", "event": "boundary"},
    "token-steady": {"algorithm": "token"},
    "local": {"algorithm": "fixed", "scope": "local"},
    "split": {"algorithm": "fixed", "event": "batch", "write": "split"},
    "atomic": {"algorithm": "fixed", "event": "batch"},
    "slow-open": {"algorithm": "fixed", "event": "slow"},
    "down-open": {"algorithm": "fixed", "event": "down"},
    "down-closed": {"algorithm": "fixed", "event": "down", "fallback": "closed"},
    "down-local": {"algorithm": "fixed", "event": "down", "fallback": "local"},
}
