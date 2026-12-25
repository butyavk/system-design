# Video premiere lab

[По-русски](README.ru.md)

Sixty players start a new episode against three cold CDN edges. Compare startup and stalls as you combine cache misses, add an origin shield, warm the first segments, change bitrate or shorten DNS TTL.

## Start

Run `./run.sh` with Python 3.11+ or `docker compose up --build`. Open [localhost:8197](http://localhost:8197). Set `NO_OPEN=1` to skip opening a browser from the Python launcher. Press Ctrl+C to stop. With Docker, run `docker compose down --rmi local` afterwards to remove the container and image.

The FastAPI panel runs the players and advances the active edge, shield, origin and DNS processes over Unix sockets. **Run** resets every process before starting the selected experiment. **Run with these settings** uses the visible switches, including the edge count (three by default). The dashed lines mark the premiere at 4 model seconds and, where applicable, the edge event at 9.5. The 30-second model timeline normally takes 7.5 real seconds. The panel reports display lag during host contention.

With the panel running, `python3 check_premiere.py` runs all presets in model time, compares their results and reports wall-clock duration and host load. `--preset cold` runs just the cold premiere smoke check.

The [lab guide](https://butyavk.github.io/system-design/labs/video-premiere-cdn/) has the experiments, measurements and chart definitions.

### Record the lab at the top of the page

```sh
python3 record_lab.py      # writes flow/lab.json
python3 record_lab.py 5    # tries 5 other sets of DNS answer ages and only prints the spread
```

The lab at the top of the page plays a separate experiment: 60 viewers watch 16 seconds of video from three edges with warm caches, and edge 1 goes down 5.5 s after the start. The script runs every pair of settings: players keep a DNS answer for 9 s or 1.2 s, and after a failed request they either ask the same edge again or switch to a spare address. The same ages of the DNS answers always give the same recording, which the script checks. It then tries 40 other sets of ages for the spread shown on the page. It needs Python 3.11 or newer and no packages.

### Re-record the flow

From the repository root, run `PANEL_PORT=18197 python3 labs/video-premiere-cdn/record_flow.py`.
Use `--panel http://127.0.0.1:18197` to reuse a running panel. The recorder runs
the presets on the model clock and updates both copies of the flow.
