# users-api and wallet-api: a tiny Ingress. A weight decides where each request goes: the monolith or the new service.
import random

import httpx
from fastapi import FastAPI, Request, Response

from lab import db

MONOLITH, USER_SERVICE = "http://127.0.0.1:8000", "http://127.0.0.1:8001"
app = FastAPI()
client = httpx.AsyncClient(timeout=3.0)


@app.post("/users/{user_id}/kyc-level")
async def route(user_id: str, request: Request):
    to_service = db.flag("cleanup_mono_api") or random.random() * 100 < db.flag("ingress_service_pct")
    target = USER_SERVICE if to_service else MONOLITH
    headers = {"Idempotency-Key": request.headers.get("idempotency-key", ""),
               "X-Via": f"{request.headers.get('x-via', '?')}>ingress"}
    try:
        r = await client.post(f"{target}/users/{user_id}/kyc-level",
                              params=dict(request.query_params), headers=headers)
    except httpx.TimeoutException:
        return Response(status_code=504)
    except httpx.TransportError:
        return Response(status_code=502)
    return Response(r.content, r.status_code, media_type=r.headers.get("content-type"))


WALLET_SERVICE = "http://127.0.0.1:8002"


@app.post("/wallet/{user_id}/{operation}")
async def route_wallet(user_id: str, operation: str, request: Request):
    to_service = db.flag("wallet_cleanup_mono_api") or random.random() * 100 < db.flag("wallet_ingress_service_pct")
    target = WALLET_SERVICE if to_service else MONOLITH
    headers = {"Idempotency-Key": request.headers.get("idempotency-key", ""),
               "X-Via": f"{request.headers.get('x-via', '?')}>ingress"}
    try:
        r = await client.post(f"{target}{request.url.path}", params=request.query_params, headers=headers)
    except httpx.TimeoutException:
        return Response(status_code=504)
    except httpx.TransportError:
        return Response(status_code=502)
    return Response(r.content, r.status_code, media_type=r.headers.get("content-type"))
