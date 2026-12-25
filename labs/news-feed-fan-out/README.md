# A news feed: fan-out and the celebrity problem

[По-русски](README.ru.md)

A local lab with 2,400 readers. Compare cached, on-demand and hybrid feeds under the same offered load. Limit fan-out to active readers, clear one timeline-cache shard, and delete a post after distributing it.

## Start

From this directory, run `./run.sh` with Python 3.11+ or `docker compose up --build`. Open [the panel](http://localhost:8195) and choose EN or RU. The Python launcher opens the panel unless `NO_OPEN=1` is set. Stop with Ctrl+C. For Docker, `docker compose down --rmi local` removes the container and lab image.

**Run** resets all service state and starts traffic. The trigger fires at the dashed line, after two seconds. **Run with these settings** uses the switches in the form. Time is real time. The experiment assigns inactivity to a fixed cohort and returns some of those readers at the trigger.

Try the three fan-out strategies first. Compare ordinary delivery p99 against feed-open p99 and store errors. For the lost-node and deletion runs, compare the recovery or cleanup policies in the same group. The counters beneath the charts show what each policy did to the workload.

## Services and verification

FastAPI serves the panel on port 8195. The follow graph, post store, FIFO fan-out worker, two cache shards, replica and feed API each run in their own Python process and communicate on local Unix sockets. Cache lists hold up to 16 entries; a feed shows up to eight. The worker applies up to 480 primary operations per second. The store has four read slots and a nominal budget of 667 logical reads/s.

With the panel running, use `python3 check_feed.py` to run all presets and print measurements. Use `--preset write` for the write-fan-out smoke test. The checker uses the standard library and resets the panel when it finishes.

From the repository root, run `python3 labs/news-feed-fan-out/record_flow.py` to re-record both flow comparisons and update the public copy. The recorder starts a headless panel on `PANEL_PORT` (18195 by default). Use `--panel http://127.0.0.1:8195` to record from an idle panel with the same code.

The lab at the top of the site page uses `flow/lab.json`: one post by a celebrity and one by a friend, 42 feed opens a second, three ways to deliver posts, and a reader who follows either 1 or 24 celebrities. These are real processes, so the numbers move a little from run to run. `python3 record_lab.py` runs every combination 11 times and saves the first run and the spread. `python3 record_lab.py 3` repeats every combination 3 times and only prints the numbers. Record on an idle machine with Python 3.11 or later.

See the [guided lab](https://butyavk.github.io/system-design/labs/news-feed-fan-out/) for predictions, actual measurements and explanations.
