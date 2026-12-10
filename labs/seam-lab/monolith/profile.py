# A monolith module. Its own logic lives here; it writes to users only through the facade.
from fastapi import APIRouter, HTTPException

from monolith.users_facade import users
from users.errors import UsersError, UsersUnavailable

router = APIRouter()


@router.post("/profile/{user_id}/verify", status_code=204)
def verify(user_id: str, level: int, op: str):
    # ... profile's own logic ...
    try:
        users.set_verification_level(user_id, level, key=f"verify:{op}")
    except UsersError as e:
        raise HTTPException(409, str(e))
    except UsersUnavailable:
        raise HTTPException(503, "users is unavailable; retry with the same key")
