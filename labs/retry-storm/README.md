# Retry storm lab

**English** · [Русский](README.ru.md)

A lab you run on your own machine. A backend stalls for five seconds, and retries at two layers keep
it overloaded long after the stall ends: a metastable failure. Then you switch on the defences one
at a time (exponential backoff, jitter, a retry budget with retries at one layer, a circuit breaker,
deadlines and load shedding) and measure which of them end the storm, and how fast.

Walkthrough with experiments, predictions and explanations:
[System Design Map → Labs](https://butyavk.github.io/system-design/labs/retry-storm/).

## Run

```sh
./run.sh                  # Python 3.11+; opens http://localhost:8190
docker compose up --build # or Docker; then open http://localhost:8190
```

No accounts and no keys. Traffic is off at start: pick an experiment and press **Run**, which resets
the lab, sets the switches, starts traffic and fires the trigger 10 seconds later.
`NO_OPEN=1 ./run.sh` skips opening the browser.

| Process | Listens on | Role |
|---|---|---|
| panel | port 8190 | switches, charts, experiments; the load generator plays the users and the client app (1 s timeout, up to 3 retries); EN/RU |
| frontend | `.run/frontend.sock` | calls the backend (0.5 s timeout, up to 3 retries) by the current policy: backoff, budget, circuit breaker, deadlines |
| backend | `.run/backend.sock` | 2 workers × 100 ms = 20 requests per second, a queue for the rest; load shedding; the triggers |

The frontend and the backend listen on Unix sockets, not TCP ports: in a storm hundreds of
connections a second are abandoned on timeout, and closed TCP connections would use up the
machine's local ports first.

## Layout

- `lab/policy.py`: backoff with full jitter, the retry budget (a token bucket) and the circuit breaker.
- `frontend/main.py`, `backend/main.py`: the two services. `panel/main.py`: the generator and the API.
- `lab/wire.py`, `lab/config.py`, `lab/stats.py`: lab scaffolding. Code marked "lab only" exists to
  make experiments repeatable and is not part of the pattern.

## Checks

With the lab running:

```sh
.venv/bin/python -u check_storm.py            # all eight experiments
.venv/bin/python -u check_storm.py naive all  # or some of them
```

The script drives the panel API, asserts that the naive, backoff and jitter runs stay down and that
the others recover in time, and resets the lab at the end.
In Docker: `docker compose exec lab .venv/bin/python -u check_storm.py`.

## Re-record the request flow

Run `python3 labs/retry-storm/record_flow.py` from the repository root with Python 3.11+ and Node.js.
It runs the naive retries and retry budget presets on port 18190 and updates the recording and its
public copy. Set `PANEL_PORT` for a different port or pass `--panel URL` to use an idle running panel.

The lab at the top of the site page uses `flow/lab.json`: 899 people in 65 seconds, a five-second freeze,
three answers to “who retries” and two to “when”. `.venv/bin/python record_lab.py` records it again
without the panel in about eight minutes. `.venv/bin/python record_lab.py 8` repeats every combination
8 times and only prints the spread. `./run.sh` creates the environment it needs. Runs in which the
computer itself was too busy are discarded and recorded again.
