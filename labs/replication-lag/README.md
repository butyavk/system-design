# Replication lag, session guarantees and failover

A simulated user edits a profile name and reloads it. A fast replica shows the edit while an earlier version can still come back from a slow replica.

## Run

```sh
./run.sh
```

Python 3.11 or later is required. The launcher installs the pinned dependencies in `.venv` and opens [the panel](http://localhost:8193). Use `NO_OPEN=1 ./run.sh` to skip opening it. Alternatively, run `docker compose up --build` and open the same address. Stop either launcher with Ctrl+C. Docker publishes the panel on loopback only.

The panel runs two app instances and three database services on Unix sockets. Each database service owns a SQLite file. Replicas independently apply the primary's ordered log. Simulated clients alternate app instances and keep the LSN of the last successful write and the highest LSN returned by any successful read. Run starts fresh processes and databases and fires the configured trigger after three seconds.

| Experiment | Compare |
|---|---|
| Any replica | Stale names, backward reads and the effect of the spike on their rates |
| Primary after save | Missed writes outside the 650 ms window and primary read attempts inside it |
| Last-write LSN | Successful fresh reads, waiting, primary fallbacks and overload |
| Sticky replica / Max LSN seen | Backward reads and how long users on replica B see the old name |
| All reads to primary / Bounded replica wait | Four read slots, overload and consistency timeouts |
| Async failover / Semi-sync failover / Semi-sync without ACK | Lost acknowledged writes, write latency and missing acknowledgements |

Semi-sync here returns success after at least one replica applies the write. If none applies it within 950 ms, the user sees an uncertain save. The local commit can still replicate later. The lab promotes the largest available applied prefix and omits subsequent write traffic.

## Check

```sh
./.venv/bin/python check_replication.py
```

Leave the panel running first. The script drives each preset through the panel API, outputs JSON Lines with measurements before and after the trigger and resets the panel. It also checks invalid settings and rejection of a repeated Run from the old epoch.

[Русская версия](README.ru.md)
