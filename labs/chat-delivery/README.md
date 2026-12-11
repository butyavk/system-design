# Chat delivery lab

Compare what the sender, server log and recipient see when a send acknowledgement
is lost and when the recipient disconnects.

Run `./run.sh` with Python 3.11 or later or `docker compose up --build`.
Open [the panel](http://localhost:8200), select **Guided walkthrough**, and turn
on **Narration** if you want to listen. Pause the trace or select a numbered
event to inspect its state. To stop, press Ctrl+C. For Docker, run
`docker compose down --rmi local` to remove the container and image.

Each run uses a fresh SQLite log for one chat. The clients, network failures and
live notifications are modeled as deterministic events. The conflict on the
unique idempotency key, commits and ordered history reads use SQLite.
