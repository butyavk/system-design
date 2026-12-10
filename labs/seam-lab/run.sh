#!/usr/bin/env bash
# Seam lab: users and wallet. Stop with Ctrl+C.
# NO_OPEN=1 skips opening the browser. PANEL_HOST=0.0.0.0 exposes the panel (used in Docker).
set -euo pipefail
cd "$(dirname "$0")"
PY="${PYTHON:-python3}"
"$PY" -c 'import sys; sys.exit(sys.version_info < (3, 9))' || { echo "Python 3.9 or newer is required" >&2; exit 1; }
[ -d .venv ] || "$PY" -m venv .venv
.venv/bin/pip install -q --disable-pip-version-check -r requirements.txt
PORTS="8000 8001 8002 8003 8080 8090"
# Prints the ports that already accept connections (wait=N: first wait up to N seconds for all of them).
ports_up() {
    "$PY" - "$@" $PORTS <<'PYEOF'
import socket, sys, time
wait, ports = float(sys.argv[1]), [int(p) for p in sys.argv[2:]]
def up(p):
    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", p)) == 0
end = time.time() + wait
while True:
    busy = [p for p in ports if up(p)]
    if len(busy) == len(ports) or time.time() >= end:
        print(" ".join(map(str, busy)))
        break
    time.sleep(0.2)
PYEOF
}
# A second start (a new terminal, or Codespaces re-attaching) must not wipe a running lab's database.
busy=$(ports_up 0)
if [ "$busy" = "$PORTS" ]; then
    echo "The lab is already running: http://localhost:8090"
    exit 0
elif [ -n "$busy" ]; then
    echo "Ports already in use: $busy. Stop whatever uses them and run again." >&2
    exit 1
fi
export LAB_DB="$PWD/lab.db"
rm -f lab.db lab.db-wal lab.db-shm
.venv/bin/python -c "from lab import db; db.init()"
pids=()
cleanup() {
    if [ "${#pids[@]}" -gt 0 ]; then
        kill "${pids[@]}" 2>/dev/null || true
        wait "${pids[@]}" 2>/dev/null || true
    fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
UV=".venv/bin/uvicorn --log-level warning"
PROCESS=user-service $UV user_service.main:app --port 8001 &
pids+=("$!")
PROCESS=wallet-service $UV wallet_service.main:app --port 8002 &
pids+=("$!")
PROCESS=provider $UV provider.main:app --port 8003 &
pids+=("$!")
PROCESS=monolith USERS_SERVICE_URL=http://127.0.0.1:8001 USERS_API_URL=http://127.0.0.1:8080 WALLET_SERVICE_URL=http://127.0.0.1:8002 WALLET_API_URL=http://127.0.0.1:8080 $UV monolith.main:app --port 8000 &
pids+=("$!")
$UV ingress.main:app --port 8080 &
pids+=("$!")
PROCESS=kyc $UV panel.main:app --host "${PANEL_HOST:-127.0.0.1}" --port 8090 &
pids+=("$!")
if [ "$(ports_up 20)" != "$PORTS" ]; then
    echo "Not every process started; see the errors above." >&2
    exit 1
fi
echo "Control panel: http://localhost:8090"
if [ -z "${NO_OPEN:-}" ]; then
    .venv/bin/python -m webbrowser -t http://localhost:8090 >/dev/null 2>&1 || true
fi
wait
