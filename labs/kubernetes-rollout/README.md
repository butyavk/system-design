# Kubernetes rolling update lab

**English** · [Русский](README.ru.md)

Replace three pods with a new version while 60 requests a second flow through a Service.
Compare a rollout without probes, one with readiness probes, a `preStop` wait and a graceful
drain, and one where the new version needs more memory than its limit.

[Walkthrough and recorded runs](https://butyavk.github.io/system-design/labs/kubernetes-rollout/).

This is a model of how Kubernetes behaves, not a cluster: no Docker, kind or k3s inside.
Each pod is a real HTTP process. A Python controller plays the kubelet, the Deployment and the
Service. Time runs 10 times faster than in the equivalent YAML.

## Run

```sh
./run.sh                  # Python 3.11+
docker compose up --build # or Docker
```

Open http://localhost:8204. **Run** stops any pods, starts three warm v1 pods, sends traffic for
14 seconds and applies v2 at 2 seconds. **Stop and reset** ends a run early. Ctrl+C stops the lab
and its pods. Set `NO_OPEN=1` to skip opening the browser. The panel has an EN/RU switch.

| Process | Role |
|---|---|
| Panel (TCP 8204) | Experiments, charts, open-loop traffic and the controller model |
| Pods (Unix sockets `.run/pod-N.sock`) | `lab/pod.py`: `/work` answers in 100 ms (every 11th request in 1.5 s) after a 1.5 s warm-up, `/ready`, `/healthz`, `/stats` |

`lab/cluster.py` holds the controller: the rolling update with `maxSurge` and `maxUnavailable`,
readiness and liveness probes, endpoint changes that reach the Service 300 ms later, `preStop`,
SIGTERM and SIGKILL after the grace period, and the memory check that kills a pod as OOMKilled. A
crashed container restarts at once the first time and after a growing back-off on repeated crashes;
the restart count grows when the container starts again. `lab/manifest.py` prints the equivalent Deployment YAML:
`python3 -m lab.manifest graceful`.

## Experiments

| Preset | Settings | What to watch |
|---|---|---|
| A. No probes, instant exit | no readiness probe, no `preStop`, exit on SIGTERM | 503 from cold pods, cut-off and refused requests |
| B. Readiness + preStop + graceful drain | all safe settings, `minReadySeconds` | zero failed requests, a longer rollout |
| C. Memory limit too low | B with a 140 MiB limit | OOMKilled, CrashLoopBackOff, a stalled rollout while old pods serve |

**Custom settings** switch each part on or off separately.

## Checks

With the panel running, run `.venv/bin/python -u check_rollout.py --panel http://127.0.0.1:8204`
or, in Docker, `docker compose exec lab .venv/bin/python -u check_rollout.py`. It runs every preset,
checks the outcome each one teaches and checks that a second Run is refused while one is active.

## Record the web lab

```sh
python3 record_lab.py      # writes flow/lab.json
python3 record_lab.py 5    # 5 runs of each combination, only prints the spread
```

The lab on the site replays a separate run: 450 people, an update after half a second, and four
combinations of two settings (a readiness probe or none; an instant exit or `preStop` plus a graceful
drain). The script repeats each combination 15 times and keeps the most typical run. It needs Python 3.11
or newer and no packages. On a busy computer it throws away the runs where it was late itself.

### Trace a request

Open **Trace a request** in the panel header. Pick a failed request or a pod's life and step
through it, then switch runs to see its twin. Three recorded runs are included; runs you start in
the panel replace them by ID until the panel restarts.

From this directory, run `PANEL_PORT=18404 python3 record_flow.py` to refresh the recording. It
also copies it to the site with `node scripts/sync-flows.mjs` and runs `python3 check_pages.py`,
which checks that the Deployment YAML on both site pages equals `lab/manifest.py` output.
