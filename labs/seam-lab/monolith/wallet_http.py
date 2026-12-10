import httpx

from lab import trace
from wallet import WalletApi
from wallet.errors import WalletError, WalletUnavailable


class HttpWallet(WalletApi):
    def __init__(self, url):
        self.url = url

    def _call(self, operation, user_id, amount, key):
        try:
            r = httpx.post(f"{self.url}/wallet/{user_id}/{operation}", params={"amount": amount},
                           headers={"Idempotency-Key": key, "X-Via": trace.via.get()}, timeout=2)
        except httpx.TransportError as e:
            raise WalletUnavailable() from e
        if r.status_code == 409:
            raise WalletError(r.json()["detail"])
        if r.status_code >= 500:
            raise WalletUnavailable()
        r.raise_for_status()
        return r.json()

    def credit(self, user_id, amount, key):
        self._call("credit", user_id, amount, key)

    def debit_if_enough(self, user_id, amount, key):
        self._call("debit", user_id, amount, key)

    def start_withdrawal(self, user_id, amount, key):
        return self._call("withdraw", user_id, amount, key)["withdrawal_id"]
