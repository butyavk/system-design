# The facade is the seam. Monolith only: a flag picks in-process or HTTP.
import os

from lab import trace
from monolith import flags
from monolith.users_http import HttpUsers
from users import InProcessUsers, UsersApi

_local = InProcessUsers()
_http = HttpUsers(os.environ["USERS_SERVICE_URL"])   # user-service's direct address; missing means we fail at startup

# LAB ONLY: the cleanup step "the monolith switches to the shared users-api address".
# In real life this is a config change and a deploy, not a flag.
from lab import db
_http_api = HttpUsers(os.environ["USERS_API_URL"])


class UsersFacade(UsersApi):
    def set_verification_level(self, user_id: str, level: int, key: str) -> None:
        use_http = flags.is_on("users.set_verification_level", user_id)
        trace.push("facade:http" if use_http else "facade:local")
        http = _http_api if db.flag("cleanup_addr") else _http
        (http if use_http else _local).set_verification_level(user_id, level, key)


users = UsersFacade()
