from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from lab import db, trace
from billing import billing_router
from billing_service import worker

@asynccontextmanager
async def lifespan(_app):
    stop, thread = worker.start()
    yield
    stop.set()
    thread.join()


app = FastAPI(lifespan=lifespan)
app.include_router(billing_router)
trace.install(app, "billing-service")


@app.middleware("http")
async def faults(request, call_next):
    # Lab only: stop serving new requests and payouts.
    if db.flag("billing_down"):
        return JSONResponse({"detail": "billing-service is unavailable"}, status_code=503)
    return await call_next(request)
