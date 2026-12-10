# The user-service process: one entry, the user-service API. No facade, no HttpUsers, no users address here.
import asyncio

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from lab import db, trace
from users import users_router

app = FastAPI()
app.include_router(users_router)


# ---------- lab only below ----------

@app.middleware("http")
async def _faults(request, call_next):                # "take down" and "delay"
    if db.flag("us_down"):
        return JSONResponse({"detail": "user-service is down"}, status_code=503)
    if db.flag("us_delay"):
        await asyncio.sleep(2)
    return await call_next(request)


trace.install(app, "user-service")
