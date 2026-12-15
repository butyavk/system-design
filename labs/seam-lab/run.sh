#!/usr/bin/env bash
# Seam lab: users and billing. Stop with Ctrl+C.
# NO_OPEN=1 skips opening the browser. PANEL_HOST=0.0.0.0 exposes the panel (used in Docker).
set -euo pipefail
echo "Starting the lab. Wait for the panel URL before opening the browser."
cd "$(dirname "$0")"
# A usable Python: 3.11 or newer, and not built with SQLite 3.51.0-3.51.1, whose unix locking can
# deadlock when one thread opens the database while another closes it (fixed in SQLite 3.51.2).
usable() {
    "$1" -c 'import sqlite3, sys
v = sqlite3.sqlite_version_info
sys.exit(sys.version_info < (3, 11) or (3, 51, 0) <= v < (3, 51, 2))' 2>/dev/null
}
describe() {
    "$1" -c 'import sqlite3, sys; print(f"{sys.argv[1]}: Python {sys.version.split()[0]}, SQLite {sqlite3.sqlite_version}")' "$1" 2>/dev/null || echo "$1: not found"
}
# The newest usable Python on the machine; PYTHON=... picks one by hand (a path with spaces is fine).
if [ -n "${PYTHON:-}" ]; then
    candidates=("$PYTHON")
else
    candidates=(python3.15 python3.14 python3.13 python3.12 python3.11 python3)
fi
PY=""
for c in "${candidates[@]}"; do
    if command -v "$c" >/dev/null && usable "$c"; then PY="$c"; break; fi
done
if [ -z "$PY" ]; then
    echo "No usable Python found. The lab needs Python 3.11 or newer, built with SQLite other than 3.51.0-3.51.1:" >&2
    for c in "${candidates[@]}"; do command -v "$c" >/dev/null && echo "  $(describe "$c")" >&2; done
    echo "On macOS the built-in python3 may be 3.9. Install a newer Python (brew install python; brew upgrade sqlite)" >&2
    echo "or run the lab in Docker." >&2
    exit 1
fi

export MONOLITH_PORT=${MONOLITH_PORT:-8000} USER_SERVICE_PORT=${USER_SERVICE_PORT:-8001}
export BILLING_SERVICE_PORT=${BILLING_SERVICE_PORT:-8002} PROVIDER_PORT=${PROVIDER_PORT:-8003}
export INGRESS_PORT=${INGRESS_PORT:-8080} PANEL_PORT=${PANEL_PORT:-8090}
if ! PORTS=$("$PY" - "$MONOLITH_PORT" "$USER_SERVICE_PORT" "$BILLING_SERVICE_PORT" "$PROVIDER_PORT" "$INGRESS_PORT" "$PANEL_PORT" <<'PYEOF'
import sys

values = sys.argv[1:]
if not all(v.isascii() and v.isdecimal() and 1 <= int(v) <= 65535 for v in values):
    sys.exit(1)
ports = list(map(int, values))
if len(set(ports)) != len(ports):
    sys.exit(1)
print(" ".join(map(str, ports)))
PYEOF
); then
    echo "Choose six distinct ports between 1 and 65535." >&2
    exit 1
fi
read -r MONOLITH_PORT USER_SERVICE_PORT BILLING_SERVICE_PORT PROVIDER_PORT INGRESS_PORT PANEL_PORT <<< "$PORTS"
panel_url="http://localhost:$PANEL_PORT"

# Each directory owns its lock, Python environment and database.
run_dir=${LAB_RUN_DIR:-"$PWD"}
mkdir -p "$run_dir"
run_dir=$(cd "$run_dir" && pwd)
LOCK="$run_dir/.lab.lock"
venv="$run_dir/.venv"
take_lock() { mkdir "$LOCK" 2>/dev/null && echo $$ > "$LOCK/pid"; }
if ! take_lock; then
    owner=""
    for _ in 1 2 3 4 5 6 7 8 9 10; do       # the owner may be between mkdir and writing its pid
        owner=$(cat "$LOCK/pid" 2>/dev/null || true)
        [ -n "$owner" ] && break
        sleep 0.2
    done
    if [ -n "$owner" ] && kill -0 "$owner" 2>/dev/null; then
        echo "The lab is already running from this folder (pid $owner). Use the URL printed in its terminal."
        exit 0
    fi
    rm -rf "$LOCK"                           # left by a lab that was killed
    take_lock || { echo "Another start of the lab is in progress." >&2; exit 1; }
fi
pids=()
cleanup() {
    if [ "${#pids[@]}" -gt 0 ]; then
        kill "${pids[@]}" 2>/dev/null || true
        wait "${pids[@]}" 2>/dev/null || true
    fi
    rm -rf "$LOCK"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# A venv made by another Python, or by an unusable one, is rebuilt.
base() { "$1" -c 'import os, sys; print(os.path.realpath(getattr(sys, "_base_executable", sys.executable)))' 2>/dev/null; }
if [ -d "$venv" ] && { ! usable "$venv/bin/python" || [ "$(base "$venv/bin/python")" != "$(base "$PY")" ]; }; then
    rm -rf "$venv"
fi
[ -d "$venv" ] || "$PY" -m venv "$venv"
"$venv/bin/pip" install -q --disable-pip-version-check -r requirements.txt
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
busy=$(ports_up 0)
if [ -n "$busy" ]; then
    echo "Ports already in use: $busy. Choose different ports using the process port variables." >&2
    exit 1
fi
export LAB_DB="$run_dir/lab.db"
rm -f "$LAB_DB" "$LAB_DB-wal" "$LAB_DB-shm"
"$venv/bin/python" -c "from lab import db; db.init()"
UV=("$venv/bin/uvicorn" --log-level warning)
PROCESS=user-service "${UV[@]}" user_service.main:app --port "$USER_SERVICE_PORT" &
pids+=("$!")
PROCESS=billing-service "${UV[@]}" billing_service.main:app --port "$BILLING_SERVICE_PORT" &
pids+=("$!")
PROCESS=provider "${UV[@]}" provider.main:app --port "$PROVIDER_PORT" &
pids+=("$!")
PROCESS=monolith USERS_SERVICE_URL="http://127.0.0.1:$USER_SERVICE_PORT" USERS_API_URL="http://127.0.0.1:$INGRESS_PORT" BILLING_SERVICE_URL="http://127.0.0.1:$BILLING_SERVICE_PORT" BILLING_API_URL="http://127.0.0.1:$INGRESS_PORT" "${UV[@]}" monolith.main:app --port "$MONOLITH_PORT" &
pids+=("$!")
"${UV[@]}" ingress.main:app --port "$INGRESS_PORT" &
pids+=("$!")
PROCESS=verifier "${UV[@]}" panel.main:app --host "${PANEL_HOST:-127.0.0.1}" --port "$PANEL_PORT" &
pids+=("$!")
# Ready means every port answers and every one of our six processes is still alive.
ready=$( [ "$(ports_up 20)" = "$PORTS" ] && echo yes || echo no )
for pid in "${pids[@]}"; do kill -0 "$pid" 2>/dev/null || ready=no; done
if [ "$ready" != yes ]; then
    echo "Not every process started; see the errors above." >&2
    exit 1
fi
echo "Control panel: $panel_url"
if [ -z "${NO_OPEN:-}" ]; then
    "$venv/bin/python" -m webbrowser -t "$panel_url" >/dev/null 2>&1 || true
fi
wait
