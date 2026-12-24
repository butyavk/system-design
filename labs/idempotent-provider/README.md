# External provider: retries and idempotency keys

[По-русски](README.ru.md) · [Interactive lab](https://butyavk.github.io/system-design/labs/idempotent-provider/)

A shop pays for each courier the delivery provider sends. An HTTP timeout leaves the order service unsure whether anyone is on the way. Compare a retry without a key, a stable order key and a new key on each attempt.

## Run

From this directory, run `./run.sh` with Bash and Python 3.11+ (standard library only) or `docker compose up --build --wait`. Open [the panel](http://localhost:8202/?lang=en). Set `NO_OPEN=1` to skip opening a browser or `PANEL_PORT` to use a different port. Stop with Ctrl+C or `docker compose down`.

Run A, B and C in order. The table keeps the latest totals for each preset. Open **Trace** to step through a timed-out order. Compare the dispatch ID recorded by the provider with the ID returned to the service. The trace uses the saved recording until you run a preset locally.

## What runs

The panel generates orders and runs the order service. A separate HTTP server on a private loopback port records dispatches. A seeded sample picks 4 of 12 orders. For one, dispatch takes 900 ms. For the others, the provider delays the first reply by 1000 ms after dispatch. The client times out after 500 ms and retries once after 250 ms. The observer reads the provider ledger independently. The order service only sees the HTTP result or timeout.

For each key the provider reserves a result before dispatch. Concurrent callers with the same body wait up to 450 ms for that result, then receive HTTP 409 if it is still pending. A changed body is rejected. All state is in memory and resets on each run. The lab makes no external requests.

The lab on the site shows a different case: messages that get lost. `record_lab.py` puts `lab/link.py` between the shop and the provider. The link drops the first request of orders 5 and 9 and the first reply of orders 3, 6 and 10. The lists are at the top of the script. The panel has no such preset.

## Checks

- `python3 check_provider.py` (Python 3.11+) checks concurrent retries, the 409 answer while a dispatch is in progress, a failed first dispatch, conflicting bodies, distinct keys and messages lost by the link.
- `python3 record_lab.py` runs the six combinations of the lab on the site and writes `flow/lab.json`.
- `PANEL_PORT=18402 python3 record_flow.py` runs all presets, checks totals and dispatch IDs, writes `flow/flow.json` and syncs the site copy using Node.js. To reuse a running panel, add `--panel http://127.0.0.1:18402`.
- From the repository root, run `node scripts/check-flows.mjs`.
