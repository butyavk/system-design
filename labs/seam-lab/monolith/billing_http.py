import httpx

from lab import trace
from billing import BillingApi
from billing.errors import BillingError, BillingUnavailable


class HttpBilling(BillingApi):
    def __init__(self, url):
        self.url = url

    def _call(self, operation, user_id, amount, key):
        try:
            r = httpx.post(f"{self.url}/billing/{user_id}/{operation}", params={"amount": amount},
                           headers={"Idempotency-Key": key, "X-Via": trace.via.get()}, timeout=2)
        except httpx.TransportError as e:
            raise BillingUnavailable() from e
        if r.status_code == 409:
            raise BillingError(r.json()["detail"])
        if r.status_code >= 500:
            raise BillingUnavailable()
        r.raise_for_status()
        return r.json()

    def credit(self, user_id, amount, key):
        self._call("credit", user_id, amount, key)

    def debit_if_enough(self, user_id, amount, key):
        self._call("debit", user_id, amount, key)

    def start_payout(self, user_id, amount, key):
        return self._call("payout", user_id, amount, key)["payout_id"]
