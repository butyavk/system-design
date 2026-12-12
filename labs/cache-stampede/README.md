# Cache stampede lab

**English** · [Русский](README.ru.md)

Expire a hot key, align the expiry of many keys, or flush a cache. Try single-flight, shared
leases, stale-while-revalidate, XFetch, TTL jitter and a cap on concurrent database loads.

[Walkthrough and measured experiments](https://butyavk.github.io/system-design/labs/cache-stampede/).

## Run

```sh
./run.sh                  # Python 3.11+
docker compose up --build # or Docker
```

Open http://localhost:8191. **Run** resets the lab, applies the preset and starts traffic.
The trigger is at 10 seconds. **Stop and reset** ends a run early. Ctrl+C stops the processes.
Set `NO_OPEN=1` to skip opening the browser. The panel has an EN/RU switch.

| Process | Role |
|---|---|
| Panel (TCP 8191) | Charts and open-loop generator, 300 reads/s, mostly over 1,000 Zipf-distributed keys; 5% read new keys |
| Four apps (Unix sockets) | Cache-aside with configurable defences |
| Cache (Unix socket) | In-memory data, TTL, GET/SET/DEL/FLUSH and atomic expiring leases |
| Database (Unix socket) | Four workers, 12 waiting slots, 900 ms for the hot key and 100 ms for others |

`lab/services.py` contains the three service types. `lab/policy.py` implements expiry and XFetch.
The panel supplies a reset epoch and a send timestamp to isolate runs. The cache seeds entries
and the database simulates work for repeatability. The app waits up to 1.25 s for a hot-key load
and 250 ms for other loads. Admitted database work continues after an app timeout, but its
result is discarded by the app and cannot fill the cache.

## What to watch

Start in **Live analysis** and select **Run this experiment**. The phone listing expires after 10 seconds. Follow the dashed expiry line across database attempts, queue depth and errors on other items. The four and twelve segments show peak worker usage and peak queue depth respectively.

**Brief** keeps the diagram and main numbers. **All measurements** expands nine readings for the current run. **All experiments and settings** opens manual controls and seven charts. Switching views preserves the run. Compare the two saved outcomes below the charts.

## Checks

With the panel running, run `.venv/bin/python -u check_stampede.py` or, in Docker,
`docker compose exec lab .venv/bin/python -u check_stampede.py`. The script exercises all presets and
checks duplicate Run rejection. You can pass preset names to select a subset.

If warm-cache p99 or generator lag exceeds the timing thresholds, the check discards that sample
and retries the preset. It fails after three noisy samples.
