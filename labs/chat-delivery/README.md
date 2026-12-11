# Chat delivery lab

Compare what the sender, server log and recipient see when a send acknowledgement
is lost and when the recipient disconnects.

Run `./run.sh` with Python 3.11 or later or `docker compose up --build --wait`.
Open [the local panel](http://localhost:8200) and select **Guided walkthrough**.
Choose **Play narration** to hear the current step. The trace waits at the first
event so you can play it or inspect events in order. Press Ctrl+C to stop the
Python run. For Docker, use `docker compose down`.

Each run uses a fresh SQLite log for one chat. The clients, network failures and
live notifications are modeled as deterministic events. The conflict on the
unique idempotency key, commits and ordered history reads use SQLite.
