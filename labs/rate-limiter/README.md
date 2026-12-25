# Rate limiting: windows, buckets and a shared counter

[По-русски](README.ru.md)

Compare fixed and sliding windows and a token bucket. Distribute a key across four gateways, then compare a local quota with one shared atomic quota. Slow down or disconnect the counter store and compare who still gets a response.

From this directory, run `./run.sh` with Python 3.11+ or `docker compose up --build`. Visit [the panel](http://localhost:8196) and choose EN or RU. The Python launcher opens the panel unless `NO_OPEN=1` is set. Press Ctrl+C to stop. After a Docker run, `docker compose down --rmi local` removes the container and lab image.

**Run** resets the lab and starts a six-second experiment. The dashed line marks the event. **Run with these settings** uses the selected switches. The six experiment groups follow the [guided lab](https://butyavk.github.io/system-design/labs/rate-limiter/).

The FastAPI panel dispatches synthetic requests in round-robin order. The four gateways, in-memory counter store and bounded backend each have a Unix socket and a separate process. `GET /api/demo` sends one request with a separate key while the panel is idle and exposes the actual HTTP status and `Retry-After` when rejected.

With the panel running, use `python3 check_limiter.py` to run the comparisons or pass preset IDs, for example `python3 check_limiter.py fixed sliding token`. The checker uses the standard library.

From the repository root, run `PANEL_PORT=18196 python3 labs/rate-limiter/record_flow.py` to re-record both flow comparisons and sync the public copy. Add `--panel http://127.0.0.1:18196` to use an already running panel.

## Record the web lab

```sh
python3 record_lab.py         # writes flow/lab.json
python3 record_lab.py --dry   # only prints the numbers
```

The lab on the site replays a separate run: 60 people open a page, a bot sends two bursts of 24 requests around the change of seconds, and an app sends 20 requests at once. The script runs three ways to count (`fixed`, `sliding`, `token`) with separate counters at the gateways and with one shared counter. It repeats each combination 15 times and keeps the most frequent outcome. It needs Python 3.11 or newer and no packages. On a busy computer requests go out late, and the script throws such runs away.
