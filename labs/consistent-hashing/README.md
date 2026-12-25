# Consistent hashing lab

Compare key movement when a node joins or leaves a modulo-sharded cluster
and a hash ring. Then compare the distribution of keys and client requests.

Run `./run.sh` with Python 3.11 or later, or use `docker compose up --build --wait`.
Open [the panel](http://localhost:8199) and choose **Guided walkthrough**.
Press Ctrl+C to stop the Python run. For Docker, use `docker compose down`.

All runs use the same 10,000 deterministic key hashes. The ring keeps token
positions stable as membership changes. The traffic estimate weights one key
with the selected extra share and spreads remaining traffic evenly.

## Re-record the lab at the top of the page

The lab at the top of the site page uses `flow/lab.json`: 100 people a second, 100 pages, four
servers and a fifth one that joins, three ways to split the pages and two kinds of traffic.
These are real processes, so the numbers move a little from run to run.
`python3 record_lab.py` runs every combination 13 times, saves the first run and the spread of errors.
`python3 record_lab.py 5` repeats every combination 5 times and only prints the numbers.
`python3 record_lab.py names` prints how the sizes of the pieces and the number of errors change with other server names.
Record on an idle machine with Python 3.11 or later.

## Re-record the trace

`python3 labs/consistent-hashing/record_flow.py` starts the panel, runs the four
walkthrough presets, and writes `flow/flow.json` and its copy in `public/lab-flow/`.
Pass `--panel http://127.0.0.1:8199` to use a panel that is already running.
`GET /api/flow` returns the same format. Runs made in the panel replace recorded
runs with the same id.

The trace replays 100,000 key lookups on a model clock: a fifth node joins at 3 s.
It does not depend on machine load, so repeated recordings are identical apart from the date.
Every capacity, the traffic and the queues in it are model assumptions, listed under
`model_assumptions` in each run's `config`: node and origin queues are first in, first out and carry over
between windows, a copy exists only after its fetch completes, and lookups for a key that is being
fetched wait for that fetch.

The script stops if the port is already in use, accepts an answer only from the lab it started,
and waits up to `--patience` seconds (default 600) for the one-minute load to fall to `--max-load`
(default 8); if it does not, it exits before recording.
