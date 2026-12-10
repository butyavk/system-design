# One module in two processes. The HTTP entry always calls core.
from typing import Protocol

from fastapi import APIRouter, Header, HTTPException

from billing import core
from billing.errors import BillingError


class BillingApi(Protocol):
    def credit(self, user_id: str, amount: int, key: str) -> None: ...
    def debit_if_enough(self, user_id: str, amount: int, key: str) -> None: ...
    def start_payout(self, user_id: str, amount: int, key: str) -> str: ...


class InProcessBilling(BillingApi):
    credit = staticmethod(core.credit)
    debit_if_enough = staticmethod(core.debit_if_enough)
    start_payout = staticmethod(core.start_payout)


billing_router = APIRouter(prefix="/billing")


@billing_router.post("/{user_id}/{operation}")
def operate(user_id: str, operation: str, amount: int, idempotency_key: str = Header()):
    handler = {"credit": core.credit, "debit": core.debit_if_enough,
               "payout": core.start_payout}.get(operation)
    if handler is None:
        raise HTTPException(404, "unknown operation")
    try:
        result = handler(user_id, amount, idempotency_key)
    except BillingError as e:
        raise HTTPException(409, str(e))
    return {"payout_id": result} if result is not None else {}
