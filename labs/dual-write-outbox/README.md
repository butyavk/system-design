# Dual write and the transactional outbox

**English** · [Русский](README.ru.md)

Write orders to SQLite and publish order events to a broker. Watch a shipping projection
lose orders, show phantoms, create extra shipments and end up with older versions. Then change
the publication and consumption policies and measure the difference.

[Walkthrough and measured experiments](https://butyavk.github.io/system-design/labs/dual-write-outbox/)

## Run

```sh
./run.sh                  # Python 3.11+
docker compose up --build # or Docker
```

Open http://localhost:8192. **Run** resets the lab and starts baseline traffic. Faults begin
1.2 seconds later. **Stop and reset** interrupts a run and discards its data. Ctrl+C stops
the panel and workers. Set `NO_OPEN=1` to skip opening the browser. Use **EN/RU** on the panel.

| Process | Role |
|---|---|
| Panel (TCP 8192) | Traffic, reconciliation and charts |
| Order service (Unix socket) | Order and outbox transactions in SQLite |
| Broker (Unix socket) | Durable append-only log and a subscriber offset |
| Relay (Unix socket) | Polls unsent outbox rows, publishes and marks sent |
| Shipping consumer (Unix socket) | Updates the projection, creates shipments and acknowledges offsets |

The crashes are simulated at exact cut points. The order writer drops the response and
abandons publication after committing. The relay abandons the attempt after publication
and polls the unsent row again. Shipping skips the ack after committing and receives the
same offset again. The recovery delay is 90 ms. An ambiguous publish commits to the log
and deliberately delays the first reply beyond the publisher's deadline. A broker outage
rejects new publications while allowing reads. Each run has its own temporary databases
and sockets, which are removed after all its workers exit.

## Check

With the panel running:

```sh
.venv/bin/python check_outbox.py
docker compose exec lab .venv/bin/python check_outbox.py --preset dedup # in Docker
```

The script asserts all preset outcomes, invalid switch rejection, rejection of a second
Run while active, and epoch isolation after reset. Use `--preset` for an individual preset.

## Record the lab on the site

```sh
python3 record_lab.py         # writes flow/lab.json
python3 record_lab.py --dry   # only prints the numbers
```

The lab on the site replays a separate run of 12 orders. The order service, the broker, the relay and shipping are separate processes, and the crashes are real: the process exits with `os._exit` and is started again half a second later. The script runs three ways to publish (save first, publish first, outbox), each with and without a memory of past events. It repeats each combination 10 times and stops if the counts differ between repeats. The orders on which the programs crash are listed at the top of the script. It takes about five minutes and needs Python 3.11 or newer and no packages.

## Re-record the trace

`python3 labs/dual-write-outbox/record_flow.py` starts the lab, runs the three walkthrough
presets (`db-first`, `outbox`, `dedup`) one after another, and writes `flow/flow.json` and its
copy in `public/lab-flow/`. Pass `--panel http://127.0.0.1:8192` to use a panel that is
already running. `GET /api/flow` returns the same format. Runs made in the panel replace
recorded runs with the same id.

The services note each step of each order, and the recorder checks the notes against the
panel's own reconciliation. It repeats a run whose fault schedule did not play out. This lab
runs on the real clock, so the peak outbox backlog can differ by one or two rows between
recordings. Record on a quiet machine: the script waits until the one-minute load is 8 or lower and
stops without recording if that does not happen within `--patience` seconds (600 by default). With
`PANEL_PORT` set it refuses a port that is already in use, and it checks that the process answering
on the port is the lab it launched.
