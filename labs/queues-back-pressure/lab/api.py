"""Thumbnail job admission over HTTP on a private Unix socket."""

import asyncio
import json
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import Response
from pydantic import BaseModel

from lab.wire import call


class Submission(BaseModel):
    job: int
    kind: str
    group: str


def application(directory: Path):
    app = FastAPI()

    @app.get("/health")
    async def health():
        return Response(status_code=204)

    @app.post("/jobs")
    async def enqueue(submission: Submission):
        status = await call(directory, "broker", "submit", **submission.model_dump())
        headers = {"Retry-After": "1"} if status == 429 else None
        return Response(status_code=status, headers=headers)

    return app


async def request_status(directory, submission=None):
    """Send one local HTTP request and read its status; the API has empty responses."""
    async with asyncio.timeout(2):
        reader, writer = await asyncio.open_unix_connection(directory / "api.sock")
        try:
            payload = b"" if submission is None else json.dumps(submission).encode()
            start = "GET /health" if submission is None else "POST /jobs"
            headers = (f"{start} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n"
                       f"Content-Type: application/json\r\nContent-Length: {len(payload)}\r\n\r\n")
            writer.write(headers.encode() + payload)
            await writer.drain()
            reply = await reader.readline()
            protocol, status, _ = reply.split(maxsplit=2)
            if protocol != b"HTTP/1.1":
                raise RuntimeError(f"Unexpected API protocol: {protocol!r}")
            await reader.read()
            return int(status)
        finally:
            writer.close()
