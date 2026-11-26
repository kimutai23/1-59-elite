#!/usr/bin/env python3
"""
One command to run 1:159 Elite for the demo.

    python run.py                # seeds demo data if the DB is empty, starts app
    python run.py --seed         # wipe and reseed demo data, then start
    python run.py --no-seed      # never seed, just start
    python run.py --host 0.0.0.0 --port 8000   # reachable from a phone on wifi

On Windows the seed step also runs; the app runs at http://127.0.0.1:8000
"""

from __future__ import annotations

import argparse
import os
import sys

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE_DIR)


def main() -> int:
    parser = argparse.ArgumentParser(description="Run the 1:159 Elite demo.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--seed", action="store_true",
                        help="wipe and reseed the demo database")
    parser.add_argument("--no-seed", action="store_true",
                        help="do not seed even if the database is empty")
    args = parser.parse_args()

    import uvicorn

    from backend import db
    from backend.seed import seed

    db.init_db()
    if args.seed:
        seed(fresh=True)
    elif not args.no_seed and not db.db_exists_with_data():
        seed(fresh=False)

    print(f"\n  1:159 Elite running at http://{args.host}:{args.port}")
    if args.host == "0.0.0.0":
        print("  On your phone: connect to the same wifi and open "
              f"http://<laptop-ip>:{args.port}")
    print("  Press Ctrl+C to stop.\n")

    uvicorn.run("backend.main:app", host=args.host, port=args.port,
                reload=False, log_level="info")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
