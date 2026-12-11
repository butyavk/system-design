"""Ranges, defaults and the panel's reproducible workloads."""

CAPACITY = 3
SERVICE_TIME = .12
SETTINGS = {
    "workers": (3, 1, 12),
    "limit": (0, 0, 200),
    "deadline": (0, 0, 5000),
    "lease": (1000, 150, 3000),
    "cap": (0, 0, 20),
    "fifo": (0, 0, 1),
    "classify": (0, 0, 1),
    "idempotent": (0, 0, 1),
}
PRESETS = {
    "unbounded": ("load", {}),
    "bounded": ("load", {"limit": 10}),
    "deadline": ("load", {"limit": 10, "deadline": 250}),
    "three": ("saturation", {}),
    "nine": ("saturation", {"workers": 9}),
    "poison": ("poison", {"fifo": 1}),
    "dlq": ("poison", {"fifo": 1, "cap": 3}),
    "blind": ("mixed", {"cap": 8}),
    "classified": ("mixed", {"cap": 8, "classify": 1}),
    "short": ("slow", {"lease": 380}),
    "idempotent": ("slow", {"lease": 380, "idempotent": 1}),
    "crash": ("crash", {"lease": 650}),
    "long": ("crash", {"lease": 2200}),
}
SCENARIOS = ("load", "saturation", "poison", "mixed", "slow", "crash")


def configure(preset, overrides):
    scenario, preset_settings = PRESETS.get(preset, ("load", {}))
    values = {key: spec[0] for key, spec in SETTINGS.items()} | preset_settings | overrides
    for key, value in values.items():
        if key == "scenario" and isinstance(value, str) and value in SCENARIOS:
            scenario = value
            continue
        if key not in SETTINGS or type(value) is not int:
            raise ValueError(f"Unknown or invalid switch: {key}")
        _, low, high = SETTINGS[key]
        if not low <= value <= high:
            raise ValueError(f"{key} must be between {low} and {high}")
    return values | {"scenario": scenario}
