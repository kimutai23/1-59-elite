#!/usr/bin/env python3
"""
One command to run 1:159 Elite: coach dashboard, Analysis Studio and API.

    python run.py                # builds the web app if needed, seeds demo data
                                 # if the DB is empty, starts everything
    python run.py --build        # rebuild the web app first (after editing studio/)
    python run.py --seed         # wipe and reseed demo data, then start
    python run.py --no-seed      # never seed, just start
    python run.py --host 0.0.0.0 --port 8000   # reachable from a phone on wifi
    python run.py --open         # open the browser when ready (the launchers use this)

Double-click launchers: "Start 1-159 Elite.bat" (Windows), start.command (macOS),
start.sh (Linux).

On Windows the seed step also runs; the app runs at http://127.0.0.1:8000
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE_DIR)

# The web app (dashboard + Analysis Studio, React/Vite) and its build output.
WEB_DIR = os.path.join(BASE_DIR, "studio")
WEB_DIST = os.path.join(WEB_DIR, "dist")


def build_web(force: bool) -> None:
    """Build studio/ into studio/dist, which the backend serves at /."""
    if os.path.isfile(os.path.join(WEB_DIST, "index.html")) and not force:
        return
    npm = shutil.which("npm")
    if not npm:
        print("  ! Node.js/npm not found, so the web app cannot be built.")
        print("    Install Node 18+, then run: cd studio && npm install && npm run build")
        return
    if not os.path.isdir(os.path.join(WEB_DIR, "node_modules")):
        print("  Installing web app dependencies (first run only)...")
        subprocess.run([npm, "install"], cwd=WEB_DIR, check=True)
    print("  Building the web app (dashboard + Analysis Studio)...")
    subprocess.run([npm, "run", "build"], cwd=WEB_DIR, check=True)


def port_state(host: str, port: int) -> str:
    """'free', 'elite' (this app already answers there) or 'busy' (something else)."""
    try:
        with socket.create_connection((host, port), timeout=0.5):
            pass
    except OSError:
        return "free"
    try:
        with urllib.request.urlopen(f"http://{host}:{port}/api/health", timeout=2) as res:
            if json.load(res).get("app") == "1:159 Elite":
                return "elite"
    except Exception:  # noqa: BLE001 - anything else on the port is "busy"
        pass
    return "busy"


def open_when_ready(url: str) -> None:
    """Open the browser as soon as the server answers (background thread)."""
    def wait_and_open() -> None:
        for _ in range(120):
            try:
                urllib.request.urlopen(f"{url}/api/health", timeout=1).close()
                webbrowser.open(url)
                return
            except Exception:  # noqa: BLE001 - not up yet
                time.sleep(0.5)
    threading.Thread(target=wait_and_open, daemon=True).start()


def main() -> int:
    parser = argparse.ArgumentParser(description="Run 1:159 Elite.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--seed", action="store_true",
                        help="wipe and reseed the demo database")
    parser.add_argument("--no-seed", action="store_true",
                        help="do not seed even if the database is empty")
    parser.add_argument("--build", action="store_true",
                        help="rebuild the web app (studio/) before starting")
    parser.add_argument("--open", action="store_true",
                        help="open the app in the browser once it is up")
    args = parser.parse_args()

    browse_host = "127.0.0.1" if args.host in ("0.0.0.0", "") else args.host
    url = f"http://{browse_host}:{args.port}"

    # Already running (e.g. the launcher was double-clicked twice)? Just open it.
    state = port_state(browse_host, args.port)
    if state == "elite":
        print(f"\n  1:159 Elite is already running at {url}")
        if args.open:
            webbrowser.open(url)
        return 0
    if state == "busy":
        print(f"\n  ! Port {args.port} is used by another program.")
        print(f"    Close it, or start on another port: python run.py --port {args.port + 1}")
        return 1

    build_web(force=args.build)
    if args.open:
        open_when_ready(url)

    import uvicorn

    from backend import db
    from backend.seed import seed

    db.init_db()
    if args.seed:
        seed(fresh=True)
    elif not args.no_seed and not db.db_exists_with_data():
        seed(fresh=False)

    print(f"\n  1:159 Elite running at http://{args.host}:{args.port}")
    print(f"  Analysis Studio:      http://{args.host}:{args.port}/#/studio")
    if args.host == "0.0.0.0":
        print("  On your phone: connect to the same wifi and open "
              f"http://<laptop-ip>:{args.port}")
    print("  Press Ctrl+C to stop.\n")

    uvicorn.run("backend.main:app", host=args.host, port=args.port,
                reload=False, log_level="info")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
