# The billing seam for monolith modules.
import os
import zlib

from lab import db, trace
from monolith.billing_http import HttpBilling
from billing import InProcessBilling, BillingApi

_local = InProcessBilling()
_http = HttpBilling(os.environ["BILLING_SERVICE_URL"])
# Lab only: the address switch during cleanup.
_http_api = HttpBilling(os.environ["BILLING_API_URL"])


# Lab only: record_lab.py splits the purchases of one account; the panel keeps a user in one branch.
_by_key = os.environ.get("BILLING_FACADE_BY") == "key"


def bucket_of(value):
    return zlib.crc32(f"billing:{value}".encode()) % 100


class BillingFacade(BillingApi):
    def _target(self, user_id, key):
        bucket = bucket_of(key if _by_key else user_id)
        use_http = db.flag("billing_cleanup_flag") or bucket < db.flag("billing_facade_http_pct")
        trace.push("facade:http" if use_http else "facade:local")
        if not use_http:
            return _local
        return _http_api if db.flag("billing_cleanup_addr") else _http

    def credit(self, user_id, amount, key):
        self._target(user_id, key).credit(user_id, amount, key)

    def debit_if_enough(self, user_id, amount, key):
        self._target(user_id, key).debit_if_enough(user_id, amount, key)

    def start_payout(self, user_id, amount, key):
        return self._target(user_id, key).start_payout(user_id, amount, key)


billing = BillingFacade()
