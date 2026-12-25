# Seam lab: users and billing

**English** · [Русский](README.ru.md)

A lab you run on your own machine. Two modules, users and billing, move out of a monolith with a
facade, flags and router weights, then the old paths are cleaned up in order. Experiments break it
on purpose: cleanup out of order, a second network hop, a slow or failing payment provider, and a
race that overspends a balance. Every mistake shows up as a number on the control panel.

Walkthrough with experiments, predictions and explanations:
[System Design Map → Labs](https://butyavk.github.io/system-design/labs/seam-lab/).

## Run

```sh
./run.sh                  # Python 3.11+, not with SQLite 3.51.0-3.51.1; opens http://localhost:8090
docker compose up --build # or Docker; then open http://localhost:8090
```

No accounts and no keys: the payment provider is an emulator and every process talks to
`127.0.0.1`. Traffic is off at start; press **▶ Start traffic** in the panel header.
`NO_OPEN=1 ./run.sh` skips opening the browser.

| Process | Port | Role |
|---|---|---|
| monolith | 8000 | users and billing APIs straight into core; `profile` and `shop` call them through facades |
| user-service | 8001 | the same `users` module, moved out |
| billing-service | 8002 | the same `billing` module and the only payout worker |
| provider | 8003 | payment provider emulator: balance, payouts, status lookup by key |
| ingress | 8080 | `users-api` and `billing-api`: a weight picks the monolith or the new service |
| panel | 8090 | switches, experiments, counters, traffic generator; EN/RU |

The database is one SQLite file, `lab.db`, shared by all processes instead of Postgres. Every write
records the path it took (`X-Via`), which is what the panel draws.

## Layout

- `users/`, `billing/`: the modules. The same code is built into the monolith and into the service.
- `monolith/`: the facades (the seams), the HTTP clients and the flags.
- `user_service/`, `billing_service/`: the extracted services; `billing_service/worker.py` sends payouts.
- `provider/`, `ingress/`, `panel/`, `lab/`: lab scaffolding. Code marked "lab only" exists to make
  failures visible and is not part of the pattern.

Amounts are integer cents. A payout moves money from the available balance into a hold without a
ledger entry; the worker books it on `PAID` or returns it on `REFUSED`. On a timeout it asks for the
status by key first and sends again, with the same key, only after an explicit `MISSING`.

## Checks

With the lab running:

```sh
.venv/bin/python -u check_users.py      # the users migration, two mistakes, ordered cleanup
.venv/bin/python -u check_billing.py    # the billing migration, provider failures, the race, cleanup
```

Each script drives the panel API, asserts the counters and resets the lab at the end.
In Docker: `docker compose exec lab .venv/bin/python -u check_billing.py`.

## Record the charge flow

From the repository root, run `PANEL_PORT=18090 python3 labs/seam-lab/record_flow.py` to
record both charge comparisons and sync the public copy. Use `--panel URL` to record
from a running panel. The recording uses free ports above the panel port unless
`MONOLITH_PORT`, `USER_SERVICE_PORT`, `BILLING_SERVICE_PORT`, `PROVIDER_PORT` or
`INGRESS_PORT` is set.

## Record the lab for the site

The lab at the top of the site page uses `flow/lab.json`. Eight purchases hit one account, then
billing-service is frozen for 3 s with `SIGSTOP` while eight more people pay from their own accounts.
The script starts the monolith and billing-service on free ports itself; the panel is not needed:

```sh
.venv/bin/python record_lab.py     # writes flow/lab.json
.venv/bin/python record_lab.py 10  # repeats every combination 10 times and only prints the spread
```

Here the facade picks a branch by the key of a purchase (`BILLING_FACADE_BY=key`), not by the user as
in the panel, so purchases from one account reach both programs.
