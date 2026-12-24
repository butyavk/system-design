"""Shop traffic and order service. The service has no access to the observer's ledger."""
from http.client import HTTPConnection
import json
import time

from . import config as c


def http(port, path, body=None, key=None, timeout=3):
    client = HTTPConnection("127.0.0.1", port, timeout=timeout)
    headers = {"Content-Type": "application/json"}
    if key:
        headers["Idempotency-Key"] = key
    try:
        client.request("POST" if body is not None else "GET", path,
                       json.dumps(body) if body is not None else None, headers)
        response = client.getresponse()
        if response.status != 200:
            raise RuntimeError(f"{path} returned {response.status}")
        return json.load(response)
    finally:
        client.close()


def order_key(preset, order, attempt):
    return {"order": str(order), "attempt": f"{order}-{attempt}"}.get(preset)


def traffic(port, preset, log, attempts=c.CONFIG["maxAttempts"], make_key=order_key, strict=True):
    """Send the orders one by one. Without `strict` an order may end with no reply at all."""
    for order in range(1, c.ORDERS + 1):
        def emit(kind, at, to=None, **data):
            log.append((time.monotonic_ns(), order, kind, at, to, data))

        body = {"order": order}
        emit("submit", "shop", "service", order=order)
        time.sleep(c.GAP_MS / 2000)
        for attempt in range(1, attempts + 1):
            key = make_key(preset, order, attempt)
            if attempt == 1:
                kind = "key" if key else "call"
            else:
                kind = "retry-key" if key else "retry"
            emit(kind, "service", "provider", key=key)
            try:
                reply = http(port, "/dispatch", body, key, c.TIMEOUT_MS / 1000)
            except TimeoutError:
                emit("timeout", "service")
                if attempt == attempts:
                    if strict:
                        raise
                    emit("unknown", "service")
                    break
                time.sleep(c.BACKOFF_MS / 1000)
            else:
                emit("reply", "provider", "service", dispatch=reply["dispatch"])
                emit("ok", "service", "shop")
                break
        time.sleep(c.GAP_MS / 2000)
