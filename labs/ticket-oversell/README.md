# Ticket sales: overselling seats

[Русский](README.ru.md)

Run `./run.sh` with Python 3.11+ and SQLite or `docker compose up --build --wait`.
Open [the panel](http://127.0.0.1:8201/?lang=en). Set `NO_OPEN=1` to skip the browser
or `PANEL_PORT` to change the port. Stop with Ctrl+C or `docker compose down`.
Keep the panel on localhost. It has no login.

60 buyers click together for 20 seats. Four worker threads each use their own
connection to a temporary SQLite WAL database. Select **Run** under a preset.
**Trace** shows the last runs, falling back to the bundled recording.

- A reads the counter outside the transaction. Compare the ticket table with the counter.
- B increments only below capacity and issues a ticket in the same transaction.
  Lock waits count actual SQLITE_BUSY responses followed by a bounded wait.
- C reserves before payment. Every fourth initial holder leaves. After the two-second
  TTL a cleanup pass releases expired holds and queued buyers retry once.
  Clear **Release expired holds** to leave unpaid holds in place.

The p99 covers successful purchases from the initial click, including queue time.
Delays in [sale.py](lab/sale.py) make contention visible. This is not a benchmark.

Run `PANEL_PORT=18401 python3.12 record_flow.py` from this directory to refresh the
recording, summary and public copy. Node.js is required for the sync step.

Run `python3.12 -B check_sale.py` to verify inventory and retry outcomes in all modes.
