#!/usr/bin/env python3
"""End-to-end smoke test of the 1:159 Elite backend and web app serving.

    python tests/smoke_test.py

Starts the real FastAPI app on a free local port against a throwaway SQLite
database (your data/elite159.db is never touched), then walks the coach flow
the web app uses: add an athlete, save a studio trial, log training, mark a
baseline, read the dashboard. Standard library only - no pytest needed.
Exit code 0 = all checks passed.
"""

from __future__ import annotations

import json
import os
import socket
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

# Must be set before the backend is imported: db.py reads it at import time.
TMP = tempfile.mkdtemp(prefix="elite159-test-")
os.environ["ELITE159_DB"] = os.path.join(TMP, "test.db")

import uvicorn  # noqa: E402

from backend.main import app  # noqa: E402

failures = 0


def check(name: str, cond: bool, extra: str = "") -> None:
    global failures
    if not cond:
        failures += 1
    print(f"{'PASS' if cond else 'FAIL'}  {name}{('  ' + extra) if extra else ''}")


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


PORT = free_port()
BASE = f"http://127.0.0.1:{PORT}"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):  # noqa: D401 - keep 3xx visible
        return None


OPENER = urllib.request.build_opener(NoRedirect)


def call(method: str, path: str, body: dict | None = None):
    """(status, parsed JSON or text, headers)."""
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method,
                                 headers={"Content-Type": "application/json"} if data else {})
    try:
        res = OPENER.open(req, timeout=10)
        status, raw, headers = res.status, res.read(), res.headers
    except urllib.error.HTTPError as err:
        status, raw, headers = err.code, err.read(), err.headers
    text = raw.decode("utf-8", "replace")
    try:
        return status, json.loads(text), headers
    except ValueError:
        return status, text, headers


def start_server() -> uvicorn.Server:
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=PORT, log_level="warning"))
    threading.Thread(target=server.run, daemon=True).start()
    for _ in range(100):
        if server.started:
            return server
        time.sleep(0.1)
    sys.exit("server did not start")


def main() -> int:
    server = start_server()
    try:
        status, body, _ = call("GET", "/api/health")
        check("health answers", status == 200 and body.get("status") == "ok")
        check("health names the app", body.get("app") == "1:159 Elite")

        status, cfg, _ = call("GET", "/api/config")
        check("config lists the metrics", status == 200 and "cadence_spm" in cfg.get("metric_order", []))
        check("config has traffic-light rules", "red_score" in cfg.get("status_rules", {}))

        status, athlete, _ = call("POST", "/api/athletes", {"name": "Test Runner", "event": "5000m"})
        check("add athlete", status == 201 and athlete.get("id"), f"status {status}")
        aid = athlete["id"]

        status, body, _ = call("POST", "/api/athletes", {"name": ""})
        check("athlete without a name is rejected", status in (400, 422), f"status {status}")

        # Two studio trials: the second drifts, so it is scored against the first.
        trial = {"metrics": {"cadence_spm": 178, "trunk_lean_deg": 8.0, "overstride_ratio": 0.20},
                 "session_date": "2026-11-20", "duration_s": 12.5, "source": "studio"}
        status, first, _ = call("POST", f"/api/athletes/{aid}/sessions/client", trial)
        check("save studio trial", status == 201 and first.get("session", {}).get("id"), f"status {status}")
        drift = {"metrics": {"cadence_spm": 160, "trunk_lean_deg": 16.0, "overstride_ratio": 0.34},
                 "session_date": "2026-11-25", "source": "studio"}
        status, second, _ = call("POST", f"/api/athletes/{aid}/sessions/client", drift)
        check("save drifting trial", status == 201)
        check("drift produces coaching cues", len(second.get("feedback", {}).get("cues", [])) > 0)

        status, body, _ = call("POST", f"/api/athletes/{aid}/sessions/client", {"metrics": {"bogus": 1}})
        check("trial without known metrics is rejected", status == 422, f"status {status}")
        status, body, _ = call("POST", f"/api/athletes/{aid}/sessions/client",
                               {"metrics": {"cadence_spm": 170}, "session_date": "26/11/2026"})
        check("bad session date is rejected", status == 422, f"status {status}")

        status, log, _ = call("POST", f"/api/athletes/{aid}/logs",
                              {"date": "2026-11-25", "distance_km": 12, "effort": 8,
                               "sleep_hours": 5, "pain": True, "pain_location": "Knee", "mood": 2})
        check("save training log", status == 200, f"status {status}")

        status, detail, _ = call("GET", f"/api/athletes/{aid}")
        check("athlete detail has both sessions", status == 200 and len(detail.get("sessions", [])) == 2)
        check("athlete detail has the log", len(detail.get("logs", [])) == 1)
        st = detail.get("status", {}).get("status")
        check("pain + drift is flagged (not GREEN)", st in ("AMBER", "RED"), f"status {st}")

        sid = first["session"]["id"]
        status, body, _ = call("POST", f"/api/sessions/{sid}/good-form", {"value": True})
        check("mark good-form baseline", status == 200 and body.get("session", {}).get("is_good_form"))

        status, dash, _ = call("GET", "/api/dashboard")
        names = [a.get("name") for a in dash.get("athletes", [])]
        check("dashboard lists the athlete", status == 200 and "Test Runner" in names)

        status, body, _ = call("GET", "/api/athletes/99999")
        check("unknown athlete is 404", status == 404, f"status {status}")

        # Web app serving (only when studio/dist has been built).
        if os.path.isfile(os.path.join(ROOT, "studio", "dist", "index.html")):
            status, page, _ = call("GET", "/")
            check("web app served at /", status == 200 and '<div id="root">' in str(page))
            status, _, headers = call("GET", "/studio/")
            check("old /studio link redirects into the app",
                  status in (301, 302, 307, 308) and headers.get("location", "").endswith("/#/studio"))
        else:
            print("SKIP  web app checks (studio/dist not built - run: python run.py --build)")
    finally:
        server.should_exit = True
        time.sleep(0.3)

    print()
    print("All checks passed" if not failures else f"{failures} check(s) FAILED")
    return 0 if not failures else 1


if __name__ == "__main__":
    raise SystemExit(main())
