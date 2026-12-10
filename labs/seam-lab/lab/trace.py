# Request path: every process appends itself to the X-Via header, and core stores the path next to each write.
import contextvars

via: contextvars.ContextVar = contextvars.ContextVar("via", default="")


def push(step: str) -> None:
    via.set(f"{via.get()}>{step}" if via.get() else step)


def install(app, node: str) -> None:
    @app.middleware("http")
    async def _trace(request, call_next):
        via.set(f"{request.headers.get('x-via', '?')}>{node}")
        return await call_next(request)
