# The wallet seam for monolith modules.
import os
import zlib

from lab import db, trace
from monolith.wallet_http import HttpWallet
from wallet import InProcessWallet, WalletApi

_local = InProcessWallet()
_http = HttpWallet(os.environ["WALLET_SERVICE_URL"])
# Lab only: the address switch during cleanup.
_http_api = HttpWallet(os.environ["WALLET_API_URL"])


class WalletFacade(WalletApi):
    def _target(self, user_id):
        bucket = zlib.crc32(f"wallet:{user_id}".encode()) % 100
        use_http = db.flag("wallet_cleanup_flag") or bucket < db.flag("wallet_facade_http_pct")
        trace.push("facade:http" if use_http else "facade:local")
        if not use_http:
            return _local
        return _http_api if db.flag("wallet_cleanup_addr") else _http

    def credit(self, user_id, amount, key):
        self._target(user_id).credit(user_id, amount, key)

    def debit_if_enough(self, user_id, amount, key):
        self._target(user_id).debit_if_enough(user_id, amount, key)

    def start_withdrawal(self, user_id, amount, key):
        return self._target(user_id).start_withdrawal(user_id, amount, key)


wallet = WalletFacade()
