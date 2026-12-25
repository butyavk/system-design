# Load balancing and autoscaling: one slow backend, then a traffic spike

[По-русски](README.ru.md)

A seeded load generator sends 90 requests/s through a load balancer to three of five backend processes. At 2 s a noisy neighbour doubles the service time on backend 2. Compare round robin with least outstanding requests, power of two choices and random choice. Then raise traffic to 160 requests/s and watch an autoscaler add backends that need a 4 s warm-up and keep them through a 5 s cooldown.

From this directory, run `./run.sh` with Python 3.11+ or `docker compose up --build`. Visit [the panel](http://localhost:8203) and choose EN or RU. The Python launcher opens the panel unless `NO_OPEN=1` is set. Press Ctrl+C to stop. After a Docker run, `docker compose down --rmi local` removes the container and lab image.

**Run** resets every process and starts a 20-second experiment. The dashed line marks the event. **Run with these settings** combines any algorithm with the spike and the autoscaler. The three guided runs follow the [lab page](https://butyavk.github.io/system-design/labs/load-balancing/).

The balancer and the backends are separate processes that speak plain HTTP/1.1 over Unix sockets in `.run/`. While the lab runs you can query them directly, for example `curl --unix-socket .run/backend2.sock http://lab/stats` or `curl --unix-socket .run/balancer.sock http://lab/stats`. The FastAPI panel runs the load generator and the autoscaler. All constants are in `lab/config.py`.

With the panel running, use `python3 check_balancing.py` to run every preset and check the measured effects, or pass preset IDs, for example `python3 check_balancing.py round-robin least-outstanding`. Set `PANEL_URL` if the panel is not on port 8203. The checker uses the standard library.

From the repository root, run `PANEL_PORT=18203 python3 labs/load-balancing/record_flow.py` to re-record the three guided runs and sync the public copy. Add `--panel http://127.0.0.1:18203` to use an already running panel. The recorder repeats a run, up to three times, if the load generator, the readings or the autoscaler fell more than 50 ms behind schedule, and refuses to write a recording whose questions would come after their answers.

## Record the web lab

```sh
python3 record_lab.py         # writes flow/lab.json
python3 record_lab.py 10      # repeats every combination 10 times and only prints the spread
python3 record_lab.py 10 2    # the same with another arrival schedule (seed 2)
```

The lab on the site replays a separate run: 150 people arrive at 36 per second, three servers make a page in 0.1 s, two pages at a time. At 0.6 s server 3 gets slow (0.5 s per page) or starts to answer with an error at once. The script runs three ways to choose a server (in turn, the fewest unfinished requests, the same but skipping a server after five errors in a row) with both troubles. It needs Python 3.11 or newer and no packages. It repeats a run in which it sent a request 10 ms late or more, so run it on a quiet machine.
