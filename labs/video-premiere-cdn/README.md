# Video premiere lab

[По-русски](README.ru.md)

Sixty players start a new episode against three cold CDN edges. Compare startup and stalls as you combine cache misses, add an origin shield, warm the first segments, change bitrate or shorten DNS TTL.

## Start

Run `./run.sh` with Python 3.11+ or `docker compose up --build`. Open [localhost:8197](http://localhost:8197). Set `NO_OPEN=1` to skip opening a browser from the Python launcher. Press Ctrl+C to stop. With Docker, run `docker compose down --rmi local` afterwards to remove the container and image.

The FastAPI panel runs the players and advances the active edge, shield, origin and DNS processes over Unix sockets. **Run** resets every process before starting the selected experiment. **Run with these settings** uses the visible switches, including the edge count (three by default). The dashed lines mark the premiere at 4 model seconds and, where applicable, the edge event at 9.5. The 30-second model timeline normally takes 7.5 real seconds. The panel reports display lag during host contention.

With the panel running, `python3 check_premiere.py` runs all presets in model time, compares their results and reports wall-clock duration and host load. `--preset cold` runs just the cold premiere smoke check.

The [lab guide](https://butyavk.github.io/system-design/labs/video-premiere-cdn/) has the experiments, measurements and chart definitions.

### Re-record the flow

From the repository root, run `PANEL_PORT=18197 python3 labs/video-premiere-cdn/record_flow.py`.
Use `--panel http://127.0.0.1:18197` to reuse a running panel. The recorder runs
the presets on the model clock and updates both copies of the flow.
