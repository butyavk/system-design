from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from lab import db, trace
from wallet import wallet_router
from wallet_service import worker

@asynccontextmanager
async def lifespan(_app):
    stop, thread = worker.start()
    yield
    stop.set()
    thread.join()


app = FastAPI(lifespan=lifespan)
app.include_router(wallet_router)
trace.install(app, "wallet-service")


@app.middleware("http")
async def faults(request, call_next):
    # Lab only: stop serving new requests and payouts.
    if db.flag("wallet_down"):
        return JSONResponse({"detail": "wallet-service is unavailable"}, status_code=503)
    return await call_next(request)
