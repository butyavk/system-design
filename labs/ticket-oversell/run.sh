#!/usr/bin/env bash
# Ticket sales lab. Stop with Ctrl+C.
# NO_OPEN=1 skips the browser. PANEL_HOST=0.0.0.0 exposes the panel in Docker.
set -euo pipefail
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

exec "$PY" -B -m panel.main
