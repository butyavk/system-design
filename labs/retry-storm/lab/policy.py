# Retry policy pieces shared by the client and the frontend: backoff, a retry budget and a circuit breaker.
import random
import time

BASE, CAP = 0.1, 1.0      # backoff: 0.1 s, 0.2 s, 0.4 s, ... up to 1 s


def backoff(kind: str, attempt: int) -> float:
    """Seconds to wait before retry number `attempt` (1, 2, 3, ...)."""
    if kind == "none":
        return 0.0
    delay = min(CAP, BASE * 2 ** (attempt - 1))
    if kind == "jitter":
        return random.uniform(0, delay)      # "full jitter" (Brooker, AWS Architecture Blog, 2015)
    return delay


class Budget:
    """A token bucket: every request earns 0.1 token, every retry spends 1. Retries add at most 10% load."""

    RATIO, MAX = 0.1, 10.0

    def __init__(self) -> None:
        self.tokens = self.MAX

    def on_request(self) -> None:
        self.tokens = min(self.MAX, self.tokens + self.RATIO)

    def take(self) -> bool:
        if self.tokens >= 1:
            self.tokens -= 1
            return True
        return False


class Breaker:
    """Opens when at least half of the last second's calls failed (and there were at least 10).
    While open, calls fail at once. After 2 s it lets one trial call through: success closes it."""

    WINDOW, MIN_CALLS, OPEN_FOR = 1.0, 10, 2.0

    def __init__(self) -> None:
        self.calls: list[tuple[float, bool]] = []
        self.opened_at = 0.0
        self.trial_at = 0.0       # when the trial call was let through; 0 = no trial in flight

    @property
    def state(self) -> str:
        if not self.opened_at:
            return "closed"
        return "open" if time.monotonic() - self.opened_at < self.OPEN_FOR else "half-open"

    def allow(self) -> str:
        """Returns "call", "trial" (the one call let through when half-open) or "" (refused)."""
        state = self.state
        if state == "closed":
            return "call"
        now = time.monotonic()
        if state == "half-open" and (not self.trial_at or now - self.trial_at > self.OPEN_FOR):
            self.trial_at = now   # one trial at a time; a lost one is replaced after OPEN_FOR
            return "trial"
        return ""

    def record(self, ok: bool, kind: str) -> None:
        now = time.monotonic()
        if kind == "trial":
            self.trial_at = 0.0
            self.opened_at = 0.0 if ok else now
            self.calls.clear()
            return
        if self.opened_at:          # a slow call that started before the breaker opened
            return
        self.calls = [(t, r) for t, r in self.calls if now - t < self.WINDOW]
        self.calls.append((now, ok))
        failed = sum(1 for _, r in self.calls if not r)
        if len(self.calls) >= self.MIN_CALLS and failed * 2 >= len(self.calls):
            self.opened_at = now
            self.calls.clear()

    def reset(self) -> None:
        self.__init__()
