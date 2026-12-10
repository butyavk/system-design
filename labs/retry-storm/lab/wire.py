# Lab plumbing: one POST over a fresh Unix-socket connection, with no connection pool.
# A pooled HTTP client spends more CPU per request as hundreds of requests wait at once, and in a
# retry storm that CPU would become the bottleneck instead of the backend. Here a request costs the
# same whatever else is in flight, so the counters show the retry policy, not the client library.
import asyncio

from lab import config


async def post(service: str, path: str, headers: dict, timeout: float) -> int:
    """Returns the HTTP status. Raises TimeoutError after `timeout` seconds and OSError when the
    service cannot be reached. On a timeout the connection is closed: the caller stops waiting,
    but the service may still be working on the request."""
    async def call() -> int:
        reader, writer = await asyncio.open_unix_connection(config.socket(service))
        try:
            lines = "".join(f"{k}: {v}\r\n" for k, v in headers.items())
            writer.write(f"POST {path} HTTP/1.1\r\nHost: {service}\r\n{lines}"
                         "Content-Length: 0\r\nConnection: close\r\n\r\n".encode())
            status = (await reader.readline()).split()
            if len(status) < 2:
                raise ConnectionResetError("the connection closed without an answer")
            return int(status[1])
        finally:
            writer.close()

    return await asyncio.wait_for(call(), timeout)
