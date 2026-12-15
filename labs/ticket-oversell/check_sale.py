"""Exercise all modes against fresh SQLite files. Run with python3.12 -B check_sale.py."""
from lab.flow import build
from lab.sale import ABANDON_EVERY, BUYERS, CAPACITY, Sale


def check(name, ttl=True):
    sale = Sale(name, ttl)
    sale.run()
    run = build(sale, False)
    totals = run["totals"]
    assert totals["sold"] + totals["refused"] + totals["abandoned"] == BUYERS
    assert all(trace[-1].get("end") for trace in sale.events.values())
    assert totals["p99"] > 0
    assert run["samples"][-1]["edges"]["sales"]["out"] == run["samples"][-1]["edges"]["sales"]["back"]
    if name == "read":
        assert totals["sold"] > CAPACITY >= totals["counter"]
        assert totals["first"] != totals["second"]
        assert run["causes"][0]["id"] == "race"
    else:
        for snapshot in sale.samples:
            assert snapshot["sold"] == snapshot["counter"]
            assert snapshot["sold"] + snapshot["holds"] <= CAPACITY
        assert totals["sold"] + totals["holds"] == CAPACITY
        if name == "atomic":
            assert totals["refused"] == BUYERS - CAPACITY
        else:
            abandoned = CAPACITY // ABANDON_EVERY
            assert totals["abandoned"] == abandoned
            assert totals["stuck"] == totals["holds"] == (0 if ttl else abandoned)
            assert totals["released"] == (abandoned if ttl else 0)
            resold = sum({"retry", "sold"} <= {e["type"] for e in trace} for trace in sale.events.values())
            assert resold == totals["released"]
    print(name, totals)


if __name__ == "__main__":
    check("read")
    check("atomic")
    check("hold")
    check("hold", ttl=False)
