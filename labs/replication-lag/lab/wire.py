"""One JSON message and reply per Unix connection."""
import asyncio
import json


class Disconnected(Exception):
    """The sender cannot tell whether the operation committed."""


async def call(directory, service, op, timeout=2, **fields):
    async with asyncio.timeout(timeout):
        reader, writer = await asyncio.open_unix_connection(directory / f"{service}.sock")
        try:
            writer.write(json.dumps(dict(op=op, **fields)).encode() + b"\n")
            await writer.drain()
            reply = await reader.readline()
            if not reply:
                raise Disconnected(service)
            return json.loads(reply)
        finally:
            writer.close()


async def serve(directory, service, dispatch):
    async def handle(reader, writer):
        try:
            request = await reader.readline()
            if request:
                reply = await dispatch(json.loads(request))
                writer.write(json.dumps(reply).encode() + b"\n")
                await writer.drain()
        except (OSError, Disconnected):
            pass
        finally:
            writer.close()

    return await asyncio.start_unix_server(handle, directory / f"{service}.sock")
