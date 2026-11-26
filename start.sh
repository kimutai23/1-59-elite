#!/usr/bin/env bash
# 1:159 Elite - start script for macOS / Linux.
# Checks Python and its packages, builds the web app the first time,
# starts the server and opens the browser. Ctrl+C (or close the window) stops it.
set -e
cd "$(dirname "$0")"

echo
echo "  1:159 Elite - AI training assistant for coaches"
echo "  ------------------------------------------------"

if [ -x ".venv/bin/python" ]; then PY=".venv/bin/python"
elif command -v python3 >/dev/null 2>&1; then PY="python3"
elif command -v python >/dev/null 2>&1; then PY="python"
else
  echo "  Python was not found. Install Python 3.12 from https://www.python.org/downloads/"
  read -r -p "  Press Enter to close." _; exit 1
fi

if ! "$PY" -c "import fastapi, uvicorn, multipart, cv2, mediapipe, numpy" >/dev/null 2>&1; then
  echo "  Installing Python packages - first run only, this takes a few minutes..."
  "$PY" -m pip install -r requirements.txt
fi

if [ ! -f studio/dist/index.html ] && ! command -v npm >/dev/null 2>&1; then
  echo "  The web app is not built yet and Node.js was not found."
  echo "  Install Node.js 18 or newer from https://nodejs.org/ and try again."
  read -r -p "  Press Enter to close." _; exit 1
fi

echo "  Starting... the browser opens by itself when it is ready."
echo "  Keep this window open while you use the app."
echo
exec "$PY" run.py --open "$@"
