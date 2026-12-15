#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
candidates=(python3.15 python3.14 python3.13 python3.12 python3.11 python3)
if [[ -n "${PYTHON+x}" ]]; then
    candidates=("$PYTHON")
fi
for python in "${candidates[@]}"; do
    if command -v "$python" >/dev/null && "$python" -c 'import sys; sys.exit(sys.version_info < (3, 11))' 2>/dev/null; then
        exec "$python" -m panel.main
    fi
done
echo "Python 3.11+ required / Нужен Python 3.11+ (PYTHON=${PYTHON-auto})" >&2
exit 1
