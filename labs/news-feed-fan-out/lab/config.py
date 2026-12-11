USERS = 2400
BIG = 24
ORDINARY = 240
TOP = 8
CACHE_LIMIT = 16
INSERT_RATE = 480
READ_SLOTS = 4
READ_SECONDS = .006
READ_RATE = READ_SLOTS / READ_SECONDS
OPENS = 42
LOSS_OPENS = 24
LOST_SHARD = 0
REBUILD_SLOTS = 2
REBUILD_WAIT = .55
TRIGGER = 2
DURATION = 10
TARGET = 1

DEFAULTS = dict(mode="write", event="post", threshold=500, active=False,
                recovery="naive", deletion="none")
CHOICES = dict(mode=("write", "read", "hybrid"), event=("post", "return", "loss", "delete"),
               recovery=("naive", "limit", "replica"), deletion=("none", "filter", "retract"))

PRESETS = {
    "write": {},
    "read": dict(mode="read"),
    "hybrid": dict(mode="hybrid"),
    "all": dict(event="return"),
    "active": dict(event="return", active=True),
    "loss": dict(mode="hybrid", event="loss"),
    "limit": dict(mode="hybrid", event="loss", recovery="limit"),
    "replica": dict(mode="hybrid", event="loss", recovery="replica"),
    "copies": dict(event="delete"),
    "filter": dict(event="delete", deletion="filter"),
    "retract": dict(event="delete", deletion="retract"),
}


def settings(values):
    if set(values) - set(DEFAULTS):
        raise ValueError("Unknown switch")
    result = DEFAULTS | values
    for key, choices in CHOICES.items():
        if result[key] not in choices:
            raise ValueError(f"Invalid {key}")
    if type(result["active"]) is not bool:
        raise ValueError("Active must be a boolean")
    if type(result["threshold"]) is not int or not 30 <= result["threshold"] <= USERS:
        raise ValueError("Threshold must be an integer from 30 to 2400")
    if result["mode"] == "read" and result["event"] in ("loss", "return"):
        raise ValueError("Cache experiments require write or hybrid mode")
    if result["event"] == "delete" and result["mode"] != "write":
        raise ValueError("The deletion experiment requires write mode")
    return result


def followees(user):
    # Half the users follow 24 big accounts, half follow just one.
    big = list(range(BIG)) if user % 4 < 2 else [0]
    return big + [BIG + ((user // 4 + user % 4 * 13 + i * 11) % ORDINARY) for i in range(8)]


def active(user):
    return user % 6 in (0, 1)
