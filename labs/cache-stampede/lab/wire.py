"""One JSON request and response per Unix connection. Timeouts close the caller's socket."""
import asyncio
import json


async def call(service, message, timeout=1):
    async with asyncio.timeout(timeout):
        reader, writer = await asyncio.open_unix_connection(f".run/{service}.sock")
        try:
            writer.write(json.dumps(message).encode() + b"\n")
            await writer.drain()
            return json.loads(await reader.readline())
        finally:
            writer.close()


async def serve(service, dispatch):
    async def handle(reader, writer):
        try:
            request = await reader.readline()
            if request:
                reply = await dispatch(json.loads(request))
                writer.write(json.dumps(reply).encode() + b"\n")
                await writer.drain()
        except (OSError, ValueError):
            pass
        finally:
            writer.close()

    async with await asyncio.start_unix_server(handle, f".run/{service}.sock") as server:
        await server.serve_forever()
