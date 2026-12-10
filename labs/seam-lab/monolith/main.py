# The monolith process: two entries into the users module, the monolith's users API and the users facade.
from fastapi import FastAPI
from fastapi.responses import JSONResponse, Response
from starlette.concurrency import run_in_threadpool

from lab import db, trace
from monolith import profile, shop
from billing import billing_router
from monolith.users_facade import users as facade
from users import users_router
from users.errors import UsersError, UsersUnavailable

app = FastAPI()

# The monolith's users API, for external services (HTTP via users-api, not switched yet): straight into core
app.include_router(users_router)

# profile and shop are ordinary monolith modules; they write to users and billing through facades (imported in their own files)
app.include_router(profile.router)
app.include_router(billing_router)
app.include_router(shop.router)


# ---------- lab only below ----------

@app.middleware("http")
async def _bug_via_facade(request, call_next):
    """Deliberate bug: an external request goes through the facade. Real code cannot do this."""
    if not (request.url.path.startswith("/users/") and db.flag("bug_mono_api_via_facade")):
        return await call_next(request)
    user_id = request.url.path.split("/")[2]
    try:
        await run_in_threadpool(facade.set_verification_level, user_id,
                                int(request.query_params["level"]), request.headers.get("idempotency-key", ""))
    except UsersError as e:
        return JSONResponse({"detail": str(e)}, status_code=409)
    except UsersUnavailable:
        return JSONResponse({"detail": "users is unavailable"}, status_code=503)
    return Response(status_code=204)


trace.install(app, "monolith")                        # outside _bug_via_facade: the path is already recorded


@app.middleware("http")
async def _cleanup(request, call_next):               # after cleanup the monolith has no users API
    if request.url.path.startswith("/users/") and db.flag("cleanup_mono_api"):
        return JSONResponse({"detail": "the monolith users API is deleted"}, status_code=404)
    if request.url.path.startswith("/billing/") and db.flag("billing_cleanup_mono_api"):
        return JSONResponse({"detail": "the monolith billing API is deleted"}, status_code=404)
    return await call_next(request)
