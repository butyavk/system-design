# One module in two processes. The HTTP entry always calls core.
from typing import Protocol

from fastapi import APIRouter, Header, HTTPException

from wallet import core
from wallet.errors import WalletError


class WalletApi(Protocol):
    def credit(self, user_id: str, amount: int, key: str) -> None: ...
    def debit_if_enough(self, user_id: str, amount: int, key: str) -> None: ...
    def start_withdrawal(self, user_id: str, amount: int, key: str) -> str: ...


class InProcessWallet(WalletApi):
    credit = staticmethod(core.credit)
    debit_if_enough = staticmethod(core.debit_if_enough)
    start_withdrawal = staticmethod(core.start_withdrawal)


wallet_router = APIRouter(prefix="/wallet")


@wallet_router.post("/{user_id}/{operation}")
def operate(user_id: str, operation: str, amount: int, idempotency_key: str = Header()):
    handler = {"credit": core.credit, "debit": core.debit_if_enough,
               "withdraw": core.start_withdrawal}.get(operation)
    if handler is None:
        raise HTTPException(404, "unknown operation")
    try:
        result = handler(user_id, amount, idempotency_key)
    except WalletError as e:
        raise HTTPException(409, str(e))
    return {"withdrawal_id": result} if result is not None else {}
