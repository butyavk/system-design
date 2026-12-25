# Event streaming lab

[Русская версия](README.ru.md) · [Walkthrough](https://butyavk.github.io/system-design/labs/kafka-partitions/)

Generate orders by store ID, watch the partition lag and see what happens to store views and notifications when a consumer leaves or crashes.

Run `./run.sh` with Python 3.11 or later, or `docker compose up --build`. Open http://localhost:8198. The panel binds to localhost by default. Stop with Ctrl+C. For Docker, remove the container and its image with `docker compose down --rmi local`.

With the panel running, use `python3 check_stream.py` (Python 3.11+), or `docker compose exec lab .venv/bin/python check_stream.py` in Docker. The checker runs all six experiments and their variants unpaced, prints summary metrics and panel-host load, and checks outcomes and stale-run rejection. `--preset hot` checks that a single preset completes and prints its measurements.

- The panel advances 50 ms model ticks and generates traffic. Production stops at 16 s, leaving four seconds for recovery.
- The broker holds the append-only logs and group offsets and manages membership. Consumers and the notification sink run on their own Unix sockets.
- Each preset starts a new generation across the processes. A concurrent run or a start from stale controls gets an HTTP conflict. A service failure is visible on the panel.
- The model is in-memory and deterministic. A busy host can delay the display. Watch the panel's wall lag for paced runs.

## Flow recording

The panel serves `GET /api/flow`, the data behind the shared flow player. It follows a bounded sample of orders through their partition, consumer and the notification sink, and returns the recording in `flow/flow.json` with the runs you made since start on top. To re-record it, run `python3 labs/kafka-partitions/record_flow.py` from the repository root. The script starts the lab on a free port from 18198 (or on `PANEL_PORT`), runs the walkthrough presets on the model clock, checks that the traced totals match the panel's own, writes `flow/flow.json` and copies it to `public/lab-flow/`. Use `--panel URL` to record from a panel that is already running. It stops if the port is already in use, accepts an answer only from the lab it started, and waits up to `--patience` seconds (default 600) for the one-minute load to fall to `--max-load` (default 8), exiting before the run if it does not. It prints the host load and warns when it exceeds the CPU count. Totals such as the number of partitions the hot store reached or the longest wait of a bystander order are counted over every order, not only over the followed sample.

## Recording for the site lab

The lab at the top of the site page uses `flow/lab.json`: 80 orders of 3 messages each, four queues, three ways to split the messages and 4 or 8 workers. `python3 record_lab.py` records it again without the panel. The clock is a model one, so the same stream of orders gives the same file. `python3 record_lab.py 60` runs every combination on 60 different streams and only prints the spread.
