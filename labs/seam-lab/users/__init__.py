# The users module: one codebase, built into both the monolith and user-service.
from typing import Protocol

from fastapi import APIRouter, Header, HTTPException

from users import core
from users.errors import UsersError, UsersUnavailable


class UsersApi(Protocol):                          # contract: writes only
    def set_verification_level(self, user_id: str, level: int, key: str) -> None: ...


class InProcessUsers(UsersApi):                    # in-process: the monolith facade needs it for its in-process branch
    def set_verification_level(self, user_id: str, level: int, key: str) -> None:
        core.set_verification_level(user_id, level, key)


# The module's HTTP entry. Always straight into core: there is no parameter, so the facade cannot be passed in,
# and a second network hop is impossible by construction.
users_router = APIRouter()


@users_router.post("/users/{user_id}/verification-level", status_code=204)
def set_verifier(user_id: str, level: int, idempotency_key: str = Header()):
    try:
        core.set_verification_level(user_id, level, idempotency_key)
    except UsersError as e:
        raise HTTPException(409, str(e))           # business error → 409
