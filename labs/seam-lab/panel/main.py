# Control panel: the page, flags and a summary of the last 10 seconds.
from pathlib import Path
import time
from typing import Literal

from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, HTMLResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from lab import db
from lab.billing_db import CLEANUP, PERCENT_FLAGS
from panel import traffic, billing_state, billing_traffic, charge_flow

WINDOW = 10
PAGE = Path(__file__).with_name("index.html")


@asynccontextmanager
async def lifespan(_app):
    db.init()
    traffic.start()
    yield


app = FastAPI(lifespan=lifespan)
GUIDE = Path(__file__).resolve().parents[2] / "guide"
app.mount("/guide", StaticFiles(directory=GUIDE), name="guide")


@app.get("/", response_class=HTMLResponse)
def index() -> str:
    return PAGE.read_text(encoding="utf-8").replace(
        "<!-- BILLING_PANEL -->", PAGE.with_name("billing.html").read_text(encoding="utf-8"))


@app.get("/{name}.js")
def script(name: str) -> Response:
    if name not in ("i18n", "users", "billing"):
        raise HTTPException(404)
    return Response(PAGE.with_name(f"{name}.js").read_text(encoding="utf-8"),
                    media_type="text/javascript")


class FlagIn(BaseModel):
    name: str
    value: float


@app.post("/api/flags")
def set_flag(f: FlagIn) -> dict:
    if f.name not in db.DEFAULT_FLAGS:
        return {"error": "unknown flag"}
    if f.name in (*PERCENT_FLAGS, *CLEANUP):
        with db.transaction() as c:
            flags = dict(c.execute("SELECT name, value FROM flags"))
            if f.name in CLEANUP:
                snapshot = billing_state.snapshot(c, flags, time.time() - WINDOW, WINDOW)
                rule = snapshot["cleanup"][f.name]
                if f.value not in (0, 1) or (f.value != flags[f.name] and not rule["ok"]):
                    raise HTTPException(409, rule["reason"])
            else:
                lock = {"billing_client_http_pct": "billing_cleanup_sql",
                        "billing_facade_http_pct": "billing_cleanup_flag",
                        "billing_ingress_service_pct": "billing_cleanup_mono_api"}[f.name]
                if flags[lock] or not 0 <= f.value <= 100:
                    raise HTTPException(409, "slider_locked")
            c.execute("UPDATE flags SET value=? WHERE name=?", (f.value, f.name))
    else:
        db.set_flag(f.name, f.value)
    return {"ok": True}


@app.post("/api/billing/burst")
def billing_burst(route: Literal["shop", "service"] = "shop", guided: bool = False) -> dict:
    return billing_traffic.burst(route, guided)


@app.get("/trace")
def trace_page():
    return FileResponse(GUIDE / "flow" / "trace.html")


@app.get("/flow/recording.json")
def flow_recording():
    return FileResponse(charge_flow.RECORDING, media_type="application/json")


@app.get("/api/flow")
def flow(run: str | None = None) -> dict:
    return charge_flow.panel_document(run)


@app.post("/api/reset")
def reset(what: str = "all") -> dict:
    if what == "counters":
        db.reset_counters()                # switches and cleanup stay as they are
    else:
        # Everything: counters and default flags. Stop traffic and let requests already sent finish
        # first, and give a slowed service time to finish what it accepted, so no write from the old
        # experiment lands after the reset.
        slow = db.flag("us_delay") or db.flag("provider_delay")
        db.set_flag("traffic_on", 0)
        traffic.drain()
        if slow:
            time.sleep(2.5)
        db.init(reset=True)
    return {"ok": True, "what": what}


def _p95(values: list) -> float:
    if not values:
        return 0
    values = sorted(values)
    return round(values[min(len(values) - 1, int(len(values) * 0.95))])


@app.get("/api/state")
def state() -> dict:
    pending = traffic.pending()            # read before the snapshot: a request that ends later is in it
    since = time.time() - WINDOW
    c = db.conn()
    c.execute("BEGIN")
    flags = dict(c.execute("SELECT name, value FROM flags").fetchall())
    paths = [{"via": v, "process": p, "rps": round(n / WINDOW, 1)}
             for v, p, n in c.execute("SELECT via, process, count(*) FROM writes WHERE ts > ? GROUP BY via, process "
                                      "ORDER BY count(*) DESC", (since,))]
    sources = {}
    for src in ("verifier", "app"):
        rows = c.execute("SELECT outcome, ms, retried FROM events WHERE ts > ? AND source = ?", (since, src)).fetchall()
        count = {k: 0 for k in ("ok", "business", "unavailable", "no_route", "denied", "other")}
        for o, _, _ in rows:
            count[o] = count.get(o, 0) + 1
        sources[src] = {k: round(v / WINDOW, 1) for k, v in count.items()}
        sources[src]["retried"] = round(sum(r for _, _, r in rows) / WINDOW, 1)
        sources[src]["p95"] = _p95([ms for o, ms, _ in rows if o == "ok"])
    totals = {
        "dup_keys": c.execute("SELECT count(*) FROM (SELECT key FROM writes GROUP BY key HAVING count(*) > 1)").fetchone()[0],
        "double_hop": c.execute("SELECT count(*) FROM writes WHERE via LIKE 'verifier>ingress>monolith>facade:http%'").fetchone()[0],
        "writes": c.execute("SELECT count(*) FROM writes").fetchone()[0],
    }
    billing = billing_state.snapshot(c, flags, since, WINDOW)
    c.close()
    return {"flags": flags, "paths": paths, "sources": sources, "totals": totals, "window": WINDOW, "billing": billing,
            "pending": pending}
