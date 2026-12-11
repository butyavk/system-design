"""Model parameters and the presets shared by the panel and the headless check."""
APPS = tuple(f"app{i}" for i in range(4))
KEYS = 1000
WORKERS = 4
QUERY = 0.100
HOT_QUERY = 0.900
COLD_READ_EVERY = 20
QUEUE = 12
DB_TIMEOUT = 0.250
HOT_DB_TIMEOUT = 1.250
REQUEST_TIMEOUT = 1.500
CAPACITY = round(WORKERS / QUERY)
LEAD = 10
AFTER = 8
TTL = 30
STALE_FOR = 3
LEASE_FOR = 1.5
DEFAULTS = dict(rate=300, single=False, lease=False, swr=False, xfetch=False,
                beta=1, jitter=0, limit=0)
RANGES = dict(rate=(50, 500), beta=(0.1, 5), jitter=(0, 50), limit=(0, 4))
PRESETS = {
    "naive": ("hot", {}),
    "single": ("hot", dict(single=True)),
    "lease": ("hot", dict(lease=True)),
    "swr": ("hot", dict(lease=True, swr=True)),
    "xfetch": ("hot", dict(lease=True, xfetch=True, beta=2)),
    "wave": ("wave", {}),
    "jitter": ("wave", dict(jitter=50)),
    "cold": ("cold", dict(single=True, lease=True)),
    "limit": ("cold", dict(single=True, lease=True, limit=1)),
    "all": ("cold", dict(single=True, lease=True, swr=True, xfetch=True, jitter=50, limit=1)),
}


def query_time(key):
    return HOT_QUERY if key == 0 else QUERY


def load_timeout(key):
    return HOT_DB_TIMEOUT if key == 0 else DB_TIMEOUT
