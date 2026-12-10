from fastapi import APIRouter, Header, HTTPException

from monolith.wallet_facade import wallet
from wallet.errors import WalletError, WalletUnavailable

router = APIRouter()


@router.post("/shop/{user_id}/pay", status_code=204)
def pay(user_id: str, amount: int, idempotency_key: str = Header()):
    try:
        wallet.debit_if_enough(user_id, amount, idempotency_key)
    except WalletError as e:
        raise HTTPException(409, str(e))
    except WalletUnavailable:
        raise HTTPException(503, "wallet is unavailable")
