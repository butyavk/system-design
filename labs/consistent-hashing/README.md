# Consistent hashing lab

Compare key movement when a node joins or leaves a modulo-sharded cluster
and a hash ring. Then compare the distribution of keys and client requests.

Run `./run.sh` with Python 3.11 or later, or use `docker compose up --build --wait`.
Open [the panel](http://localhost:8199) and choose **Guided walkthrough**.
Press Ctrl+C to stop the Python run. For Docker, use `docker compose down`.

All runs use the same 10,000 deterministic key hashes. The ring keeps token
positions stable as membership changes. The traffic estimate weights one key
with the selected extra share and spreads remaining traffic evenly.

## Re-record the trace

`python3 labs/consistent-hashing/record_flow.py` starts the panel, runs the four
walkthrough presets, and writes `flow/flow.json` and its copy in `public/lab-flow/`.
Pass `--panel http://127.0.0.1:8199` to use a panel that is already running.
`GET /api/flow` returns the same format. Runs made in the panel replace recorded
runs with the same id.

The trace replays 100,000 key lookups on a model clock: a fifth node joins at 3 s.
It does not depend on machine load, so repeated recordings are identical apart from the date.
