#!/usr/bin/env bash
# Run a single-process lab from its directory.
set -euo pipefail

if [ -n "${PYTHON:-}" ]; then
    candidates=("$PYTHON")
else
    candidates=(python3.15 python3.14 python3.13 python3.12 python3.11 python3)
fi
for python in "${candidates[@]}"; do
    if "$python" -c 'import sys; sys.exit(sys.version_info < (3, 11))' 2>/dev/null; then
        exec "$python" - "${PANEL_HOST:-127.0.0.1}" "${PANEL_PORT:-$1}" <<'PY'
import errno
import fcntl
import os
from pathlib import Path
import socket
import subprocess
import sys
import venv

host, port = sys.argv[1:]
if not port.isascii() or not port.isdecimal() or not 1 <= int(port) <= 65535:
    sys.exit("PANEL_PORT must be an integer from 1 to 65535.")

lock = os.open(".", os.O_RDONLY)
try:
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.exit("This lab is already starting or running from this directory.")
os.set_inheritable(lock, True)

family, kind, protocol, _, address = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)[0]
with socket.socket(family, kind, protocol) as probe:
    probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        probe.bind(address)
    except OSError as error:
        if error.errno != errno.EADDRINUSE:
            raise
        sys.exit(f"Port {port} is already in use. Try PANEL_PORT=18090 ./run.sh.")

environment = Path(".venv")
executable = environment / "bin/python"
base_code = "import os, sys; print(os.path.realpath(sys._base_executable)); sys.exit(sys.version_info < (3, 11))"
try:
    matches = subprocess.check_output(
        [str(executable), "-c", base_code], text=True, stderr=subprocess.DEVNULL
    ).strip() == os.path.realpath(sys._base_executable)
except (OSError, subprocess.CalledProcessError):
    matches = False
if not matches:
    if environment.is_symlink() or (environment.exists() and not (environment / "pyvenv.cfg").is_file()):
        sys.exit(".venv exists but is not a Python environment. Move it aside and run the lab again.")
    venv.EnvBuilder(clear=True, with_pip=True).create(environment)

subprocess.run(
    [str(executable), "-m", "pip", "install", "-q", "--disable-pip-version-check", "-r", "requirements.txt"],
    check=True,
)
os.execv(executable, [str(executable), "-m", "uvicorn", "panel.main:app", "--host", host, "--port", port])
PY
    fi
done
echo "Python 3.11 or later is required. Set PYTHON to its executable or use Docker." >&2
exit 1
