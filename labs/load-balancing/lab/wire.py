"""Plain HTTP/1.1 over Unix sockets: one request per connection, JSON bodies.

Each service is an ordinary HTTP server, so you can query it while the lab runs:
curl --unix-socket .run/backend2.sock http://lab/stats
"""
import asyncio
import json
import os
from pathlib import Path

DIRECTORY = Path(os.environ.get("LAB_RUN", ".run"))
REASONS = {200: "OK", 404: "Not Found", 409: "Conflict", 422: "Unprocessable Content",
           500: "Internal Server Error", 502: "Bad Gateway",
           503: "Service Unavailable", 504: "Gateway Timeout"}


def socket_path(service):
    return DIRECTORY / f"{service}.sock"


async def request(service, method, path, body=None, timeout=2.0):
    """Return (status, JSON body). Raise TimeoutError or OSError like any HTTP client."""
    async with asyncio.timeout(timeout):
        reader, writer = await asyncio.open_unix_connection(socket_path(service))
        try:
            payload = json.dumps(body).encode() if body is not None else b""
            head = (f"{method} {path} HTTP/1.1\r\nHost: {service}\r\nConnection: close\r\n"
                    f"Content-Type: application/json\r\nContent-Length: {len(payload)}\r\n\r\n")
            writer.write(head.encode() + payload)
            await writer.drain()
            status_line = await reader.readline()
            if not status_line:
                raise ConnectionResetError(f"{service} closed the connection")
            status = int(status_line.split()[1])
            length = 0
            while (line := await reader.readline()) not in (b"\r\n", b"\n", b""):
                name, _, value = line.decode().partition(":")
                if name.strip().lower() == "content-length":
                    length = int(value)
            try:
                data = await reader.readexactly(length) if length else b"{}"
            except asyncio.IncompleteReadError as exc:
                raise ConnectionResetError(f"{service} cut the reply short") from exc
            return status, json.loads(data)
        finally:
            writer.close()


async def serve(service, handler):
    """handler(method, path, body) returns (status, JSON-serialisable body)."""
    async def handle(reader, writer):
        try:
            request_line = await reader.readline()
            if not request_line:
                return
            method, path, _ = request_line.decode().split(" ", 2)
            length = 0
            while (line := await reader.readline()) not in (b"\r\n", b"\n", b""):
                name, _, value = line.decode().partition(":")
                if name.strip().lower() == "content-length":
                    length = int(value)
            body = json.loads(await reader.readexactly(length)) if length else {}
            status, reply = await handler(method, path, body)
            payload = json.dumps(reply).encode()
            writer.write((f"HTTP/1.1 {status} {REASONS.get(status, 'Error')}\r\n"
                          f"Content-Type: application/json\r\nContent-Length: {len(payload)}\r\n"
                          f"Connection: close\r\n\r\n").encode() + payload)
            await writer.drain()
        except (OSError, ValueError, asyncio.IncompleteReadError):
            pass
        finally:
            writer.close()

    path = socket_path(service)
    path.unlink(missing_ok=True)
    return await asyncio.start_unix_server(handle, path, backlog=1024)
