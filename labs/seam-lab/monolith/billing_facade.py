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


class BillingFacade(BillingApi):
    def _target(self, user_id):
        bucket = zlib.crc32(f"billing:{user_id}".encode()) % 100
        use_http = db.flag("billing_cleanup_flag") or bucket < db.flag("billing_facade_http_pct")
        trace.push("facade:http" if use_http else "facade:local")
        if not use_http:
            return _local
        return _http_api if db.flag("billing_cleanup_addr") else _http

    def credit(self, user_id, amount, key):
        self._target(user_id).credit(user_id, amount, key)

    def debit_if_enough(self, user_id, amount, key):
        self._target(user_id).debit_if_enough(user_id, amount, key)

    def start_payout(self, user_id, amount, key):
        return self._target(user_id).start_payout(user_id, amount, key)


billing = BillingFacade()
