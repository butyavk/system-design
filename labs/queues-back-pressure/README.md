# Queues, back pressure and dead letters

An upload API accepts thumbnail jobs. Workers take leases from a broker and call a renderer with three slots. At sustained overload, users wait longer for every new thumbnail.

The trace uses 1 second as an example of how long a user might wait. Jobs can still finish after that point.

## Run

```sh
./run.sh
```

The launcher needs Python 3.11 or later. It installs pinned dependencies in `.venv` and opens [the panel](http://localhost:8194). Use `NO_OPEN=1 ./run.sh` to skip opening it. You can also run `docker compose up --build` and open the same address. Ctrl+C stops either launcher. Docker publishes the panel on loopback.

Each **Run** replaces the API, in-memory broker, renderer and worker processes. It applies the preset and sends traffic at the dashed line. Each preset ends with a snapshot and pauses new leases. **Fix and redrive DLQ** simulates a repair and resumes leasing.

| Experiment | Compare |
|---|---|
| Unbounded backlog | Waiting jobs, age of the oldest job and p99 completion time |
| Bounded queue / With a deadline | Completion time, 429s and accepted jobs that expire before processing |
| Three / Nine workers | Goodput against renderer capacity, downstream errors and retries |
| Poison job in a FIFO group | Blocked jobs and time wasted on a job that always fails |
| Three deliveries, then DLQ | Unblocked jobs, DLQ alert and replay after repair |
| Retry every failure / Classify and back off | Failed attempts and time to recover |
| Short lease / Idempotent writes / Worker crash | Duplicate writes and time until a job is leased again |

## Check

With the panel running, execute:

```sh
./.venv/bin/python check_queues.py
```

The script runs every preset through the control API, checks its outcomes and prints timings and counts. It verifies settings validation, duplicate launch rejection and reset isolation, then resets the lab. Use `--smoke` for just the DLQ and redrive check.

[Русская версия](README.ru.md)

## Re-record the flow

From the repository root, run `PANEL_PORT=18194 python3 labs/queues-back-pressure/record_flow.py`.
To use an existing idle panel, pass `--panel http://127.0.0.1:18194`. The recorder updates the
canonical JSON and its identical public copy. During a run, `GET /api/flow?run=bounded`
shows the live trace for that preset.

## Record the web lab

```sh
python3 record_lab.py         # runs every combination 11 times, writes the middle run to flow/lab.json
python3 record_lab.py 5       # runs every combination 5 times and only prints the spread
python3 record_lab.py 5 2     # the same with another arrival schedule (seed 2)
```

The lab on the site replays a separate run: 150 videos arrive in 3 seconds, twice as many as the renderer can handle, and a person waits for one second. The script runs three kinds of queue (no limit, up to 10 unfinished jobs, the same with an 880 ms deadline) with three and nine workers. The broker, the renderer and every worker are separate processes; the script sends jobs to the broker directly, without the HTTP API. It needs Python 3.11 or newer and no packages. It repeats a run in which it or the renderer was 15 ms late or more, so run it on a quiet machine.
