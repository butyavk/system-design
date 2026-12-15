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

Start in **Live analysis** and select **Run this experiment**. The phone listing expires after ten seconds. The dashed line marks the event. Select a second by clicking a chart or using the arrow keys on the slider. The solid line marks your selection while the run continues.

In any view, follow the two paths from each app. It checks the shared cache, then queries the database if needed. Select a node for details. Compare the second before expiry with second zero. How often did the app request the phone? Did the requests reach the database? When all four workers are busy, twelve more requests can wait in the queue. An app with a load limit may refuse a request before it reaches the database.

The diagram shows one second, including peak queue depth and worker usage within that second. Database events count when they happen. Shopper responses belong to the second the request was sent and may arrive later. Other item errors can include timeouts and refusals, so these counts overlap.

**Story** narrates two runs and pauses for a prediction. A case represents one first-time item read from second zero. Both runs follow the same item. Each API shows its database attempts for the phone. Compare all four counts with and without the lease. Check which app won the lease, how many requests waited for the shared copy and how many hit the cache immediately.

**Live analysis** lets you expand all nine readings. **Engineering** opens manual controls and seven charts. Switching views or pausing the story leaves the measurement running.

## Checks

With the panel running, run `.venv/bin/python -u check_stampede.py` or, in Docker,
`docker compose exec lab .venv/bin/python -u check_stampede.py`. The script exercises all presets and
checks duplicate Run rejection. You can pass preset names to select a subset.

If warm-cache p99 or generator lag exceeds the timing thresholds, the check discards that sample
and retries the preset. It fails after three noisy samples.

### Trace a request

Open **Trace a request** in the local panel header. Select a case that timed out. Pause at the error and advance one event. The database may still be working. Select **With a lease** to compare the same request in the other run.

Two recorded runs are included. Start either experiment and open the trace to follow its live measurements. The panel matches requests by their sequence in the generated traffic. The clock starts when traffic starts. The panel retains the latest run of each kind until restart.

From this directory, run `PANEL_PORT=18191 python3 record_flow.py` to refresh both recordings. From the repository root, run `node scripts/sync-flows.mjs` to update the site copy.
