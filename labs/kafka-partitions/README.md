# Event streaming lab

[Русская версия](README.ru.md) · [Walkthrough](https://butyavk.github.io/system-design/labs/kafka-partitions/)

Generate orders by store ID, watch the partition lag and see what happens to store views and notifications when a consumer leaves or crashes.

Run `./run.sh` with Python 3.11 or later, or `docker compose up --build`. Open http://localhost:8198. The panel binds to localhost by default. Stop with Ctrl+C. For Docker, remove the container and its image with `docker compose down --rmi local`.

With the panel running, use `python3 check_stream.py` (Python 3.11+), or `docker compose exec lab .venv/bin/python check_stream.py` in Docker. The checker runs all six experiments and their variants unpaced, prints summary metrics and panel-host load, and checks outcomes and stale-run rejection. `--preset hot` checks that a single preset completes and prints its measurements.

- The panel advances 50 ms model ticks and generates traffic. Production stops at 16 s, leaving four seconds for recovery.
- The broker holds the append-only logs and group offsets and manages membership. Consumers and the notification sink run on their own Unix sockets.
- Each preset starts a new generation across the processes. A concurrent run or a start from stale controls gets an HTTP conflict. A service failure is visible on the panel.
- The model is in-memory and deterministic. A busy host can delay the display. Watch the panel's wall lag for paced runs.
