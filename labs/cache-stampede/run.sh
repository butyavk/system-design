#!/usr/bin/env bash
# Cache stampede lab. Stop with Ctrl+C.
# NO_OPEN=1 skips the browser. PANEL_HOST=0.0.0.0 exposes the panel in Docker.
set -euo pipefail
echo "Starting the lab. Wait for the panel URL before opening the browser."
cd "$(dirname "$0")"

usable() {
    "$1" -c 'import sys; sys.exit(sys.version_info < (3, 11))' 2>/dev/null
}
if [ -n "${PYTHON:-}" ]; then
    candidates=("$PYTHON")
else
    candidates=(python3.15 python3.14 python3.13 python3.12 python3.11 python3)
fi
PY=""
for candidate in "${candidates[@]}"; do
    if command -v "$candidate" >/dev/null && usable "$candidate"; then
        PY="$candidate"
        break
    fi
done
if [ -z "$PY" ]; then
    echo "The lab needs Python 3.11 or newer. Install a newer Python or run the lab in Docker." >&2
    exit 1
fi

export PANEL_PORT="${PANEL_PORT:-8191}"
LOCK=.lab.lock
# Relative paths keep the socket names short in a deeply nested checkout.
export LAB_RUN=.run
mkdir -p "$LAB_RUN"
lock_status=0
"$PY" - "$LOCK" "$$" <<'PYEOF' || lock_status=$?
import fcntl
import os
from pathlib import Path
import sys

lock = Path(sys.argv[1])
pid_file = lock / "pid"
# Serialize stale-lock recovery so two starts cannot both remove and replace the lock.
fd = os.open(os.environ["LAB_RUN"], os.O_RDONLY)
try:
    fcntl.flock(fd, fcntl.LOCK_EX)
    lock.mkdir(exist_ok=True)
    try:
        owner = int(pid_file.read_text())
    except (FileNotFoundError, ValueError):
        owner = 0
    if owner > 0:
        try:
            os.kill(owner, 0)
        except ProcessLookupError:
            pass
        else:
            print(f"The lab is already running from this folder (pid {owner}). Use the URL printed in its terminal.")
            sys.exit(2)
    pid_file.write_text(sys.argv[2] + "\n")
finally:
    os.close(fd)
PYEOF
case "$lock_status" in
    0) ;;
    2) exit 0 ;;
    *) exit 1 ;;
esac

pids=()
cleanup() {
    if [ "${#pids[@]}" -gt 0 ]; then
        kill "${pids[@]}" 2>/dev/null || true
        wait "${pids[@]}" 2>/dev/null || true
        find "$LAB_RUN" -maxdepth 1 -name "*.sock" -type s -delete
    fi
    rm -rf "$LOCK"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

PANEL_HOST="${PANEL_HOST:-127.0.0.1}"
case "$PANEL_HOST" in
    0.0.0.0) panel_address=127.0.0.1 ;;
    ::) panel_address=::1 ;;
    *) panel_address="$PANEL_HOST" ;;
esac
panel_url_host="$panel_address"
case "$panel_address" in
    *:*) panel_url_host="[$panel_address]" ;;
esac
export PANEL_URL="${PANEL_URL:-http://$panel_url_host:$PANEL_PORT}"

"$PY" - "$PANEL_HOST" "$panel_address" "$PANEL_PORT" <<'PYEOF'
import errno
import socket
import sys

host, address, value = sys.argv[1:]
if not value.isascii() or not value.isdecimal() or not 1 <= int(value) <= 65535:
    sys.exit("PANEL_PORT must be an integer from 1 to 65535.")
port = int(value)
busy = f"Port {port} is already in use on {host}. Try PANEL_PORT=18090 ./run.sh."
try:
    with socket.create_connection((address, port), timeout=0.3):
        sys.exit(busy)
except OSError:
    pass

family, kind, protocol, _, bind_address = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)[0]
with socket.socket(family, kind, protocol) as listener:
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        listener.bind(bind_address)
    except OSError as exc:
        if exc.errno != errno.EADDRINUSE:
            raise
        sys.exit(busy)
PYEOF

base() { "$1" -c 'import os, sys; print(os.path.realpath(getattr(sys, "_base_executable", sys.executable)))' 2>/dev/null; }
if [ -d .venv ] && { ! usable .venv/bin/python || [ "$(base .venv/bin/python)" != "$(base "$PY")" ]; }; then
    rm -rf .venv
fi
[ -d .venv ] || "$PY" -m venv .venv
.venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt

find "$LAB_RUN" -maxdepth 1 -name "*.sock" -type s -delete
raise_fd_limit() {
    ulimit -S -n "$(ulimit -H -n)" && return
    local soft_limit
    soft_limit=$(ulimit -S -n)
    if [ "$soft_limit" != unlimited ] && [ "$soft_limit" -lt 4096 ]; then
        ulimit -S -n 4096 || true
    fi
}
raise_fd_limit 2>/dev/null

uv=(.venv/bin/python -m uvicorn --log-level warning --timeout-graceful-shutdown 2)
apps=$("$PY" -c 'from lab.config import APPS; print(*APPS)')
for service in cache db $apps; do
    .venv/bin/python -m lab.services "$service" &
    pids+=("$!")
done
"${uv[@]}" panel.main:app --host "$PANEL_HOST" --port "$PANEL_PORT" &
pids+=("$!")

if ! "$PY" - "$panel_address" "${pids[@]}" <<'PYEOF'
import os
import socket
import sys
import time

from lab.config import APPS

host, *pids = sys.argv[1:]
deadline = time.monotonic() + 20
while time.monotonic() < deadline:
    try:
        for pid in pids:
            os.kill(int(pid), 0)
    except ProcessLookupError:
        sys.exit(1)

    try:
        for path in (f".run/{name}.sock" for name in ("cache", "db", *APPS)):
            with socket.socket(socket.AF_UNIX) as sock:
                sock.settimeout(0.2)
                sock.connect(path)
        with socket.create_connection((host, int(os.environ["PANEL_PORT"])), timeout=0.2):
            sys.exit(0)
    except OSError:
        time.sleep(0.1)
sys.exit(1)
PYEOF
then
    echo "The lab did not start; see the process errors above." >&2
    exit 1
fi
echo "Control panel: $PANEL_URL"
if [ "${NO_OPEN:-0}" != 1 ]; then
    .venv/bin/python -m webbrowser -t "$PANEL_URL" >/dev/null 2>&1 || true
fi

while true; do
    for pid in "${pids[@]}"; do
        if ! kill -0 "$pid" 2>/dev/null; then
            echo "A lab process exited (pid $pid); stopping the lab." >&2
            exit 1
        fi
    done
    sleep 1
done
