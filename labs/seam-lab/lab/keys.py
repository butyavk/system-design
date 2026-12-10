# Idempotency keys that both modules accept: 1–128 visible ASCII characters.
# Checked before any write, so a key that cannot travel in an HTTP header never reaches a hold or the provider.
import re

_KEY = re.compile(r"[!-~]{1,128}")


def valid(key) -> bool:
    return isinstance(key, str) and _KEY.fullmatch(key) is not None
