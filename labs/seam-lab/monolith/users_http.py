# HTTP client for users. Lives in the monolith now; after 100% it moves to a users_client package.
import httpx

from lab import trace
from users import UsersApi
from users.errors import UsersError, UsersUnavailable


class HttpUsers(UsersApi):
    def __init__(self, url: str):                  # the address is passed in, not read inside
        self.url = url

    def set_verification_level(self, user_id: str, level: int, key: str) -> None:
        try:
            r = httpx.post(f"{self.url}/users/{user_id}/verification-level",
                           params={"level": level},
                           headers={"Idempotency-Key": key, "X-Via": trace.via.get()},
                           timeout=1.0)
        except httpx.TransportError as e:          # timeout or dropped connection: outcome unknown
            raise UsersUnavailable() from e
        if r.status_code == 409:
            raise UsersError(r.json()["detail"])   # the same exception as the in-process path
        if r.status_code >= 500:
            raise UsersUnavailable()
        r.raise_for_status()                       # anything else (400, 404) is a bug in our code
