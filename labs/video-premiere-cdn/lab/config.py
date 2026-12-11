"""Times in ticks of 100 ms. Sizes are modeled decimal bytes."""
import math

TICK = .1
PACE = .025
PREMIERE = 40
EVENT = 95
END = 300
VIEWERS = 60
SEGMENTS = 8
SEGMENT_TICKS = 20
BUFFER = 40
SIZES = {"low": 125_000, "medium": 350_000, "high": 750_000}
MANIFEST_BYTES = 10_000
EDGE_COUNTS = ("3", "4", "8", "12", "16")
EDGES = tuple(f"edge{i}" for i in range(int(EDGE_COUNTS[-1])))
SERVICES = (*EDGES, "shield", "origin", "dns")
SLOTS = 4
QUEUE = 40
EGRESS_PER_SLOT = 1_000_000
EDGE_NORMAL = 10_000_000
EDGE_SLOW = 220_000

CHOICES = {
    "edges": EDGE_COUNTS,
    "collapse": ("off", "on"),
    "shield": ("off", "on"),
    "warm": ("off", "on"),
    "abr": ("off", "on"),
    "event": ("premiere", "slow", "down"),
    "ttl": ("long", "short"),
}
DEFAULTS = {name: choices[0] for name, choices in CHOICES.items()}
TTL = {"short": 12, "long": 90}
COLLAPSED = {"collapse": "on"}
SHIELDED = COLLAPSED | {"shield": "on"}
WARMED = SHIELDED | {"warm": "on"}
PRESETS = {
    "cold": {},
    "collapse": COLLAPSED,
    "shield": SHIELDED,
    "many-collapse": COLLAPSED | {"edges": "16"},
    "many-shield": SHIELDED | {"edges": "16"},
    "warm": WARMED,
    "fixed": WARMED | {"event": "slow"},
    "adaptive": WARMED | {"event": "slow", "abr": "on"},
    "long": WARMED | {"event": "down"},
    "short": WARMED | {"event": "down", "ttl": "short"},
}


def settings(values):
    if not isinstance(values, dict) or values.keys() - CHOICES.keys():
        raise ValueError("Unknown switch")
    result = DEFAULTS | values
    for name, value in result.items():
        if value not in CHOICES[name]:
            raise ValueError(f"Invalid value for {name}")
    return result


def size(key):
    return MANIFEST_BYTES if key == "manifest" else SIZES[key.split(":")[1]]


def transfer(key, rate):
    return max(1, math.ceil(size(key) / (rate * TICK)))
