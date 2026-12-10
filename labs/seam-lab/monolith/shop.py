from fastapi import APIRouter, Header, HTTPException

from monolith.billing_facade import billing
from billing.errors import BillingError, BillingUnavailable

router = APIRouter()


@router.post("/shop/{user_id}/pay", status_code=204)
def pay(user_id: str, amount: int, idempotency_key: str = Header()):
    try:
        billing.debit_if_enough(user_id, amount, idempotency_key)
    except BillingError as e:
        raise HTTPException(409, str(e))
    except BillingUnavailable:
        raise HTTPException(503, "billing is unavailable")
