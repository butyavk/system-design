"""The provider delays exactly this share of first replies in each run."""
import random

ORDERS = 12
SEED = 7
LATE_COUNT = 4
LATE = frozenset(random.Random(SEED).sample(range(1, ORDERS + 1), LATE_COUNT))
TIMEOUT_MS = 500
DELAY_MS = 1000
BACKOFF_MS = 250
DISPATCH_MS = 100
SLOW_ORDER = max(LATE)
SLOW_DISPATCH_MS = 900
SLOW_TAIL_MS = 150
FOLLOWUP_MS = 100
WAIT_MS = TIMEOUT_MS - 50
GAP_MS = 200

CONFIG = dict(orders=ORDERS, seed=SEED, lateFirstReplies=LATE_COUNT, timeoutMs=TIMEOUT_MS,
              delayMs=DELAY_MS, backoffMs=BACKOFF_MS, dispatchMs=DISPATCH_MS, gapMs=GAP_MS,
              slowOrder=SLOW_ORDER, slowDispatchMs=SLOW_DISPATCH_MS, slowTailMs=SLOW_TAIL_MS, followupMs=FOLLOWUP_MS,
              waitMs=WAIT_MS, maxAttempts=2, panelPort=8202)
