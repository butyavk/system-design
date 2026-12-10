from fastapi import FastAPI
from fastapi.responses import JSONResponse

from lab import db, trace
from wallet import wallet_router
from wallet_service import worker

app = FastAPI()
app.include_router(wallet_router)
trace.install(app, "wallet-service")


@app.on_event("startup")
def start_worker():
    app.state.stop, app.state.thread = worker.start()


@app.on_event("shutdown")
def stop_worker():
    app.state.stop.set()
    app.state.thread.join()


@app.middleware("http")
async def faults(request, call_next):
    # Lab only: stop serving new requests and payouts.
    if db.flag("wallet_down"):
        return JSONResponse({"detail": "wallet-service is unavailable"}, status_code=503)
    return await call_next(request)
