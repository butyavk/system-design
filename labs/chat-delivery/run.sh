#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
exec bash ../run-python-panel.sh 8200
