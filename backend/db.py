"""
SQLite storage for 1:159 Elite.

We use the standard library sqlite3 module (no ORM) so the demo has the fewest
possible moving parts. Three tables: athletes, sessions, training_logs.

Every session stores its metrics as JSON so the analysis layer can evolve
without migrations - handy during a hackathon.
"""

from __future__ import annotations

import json
import os
import sqlite3
from datetime import datetime

from analysis import config

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")
DB_PATH = os.environ.get("ELITE159_DB", os.path.join(DATA_DIR, "elite159.db"))
UPLOAD_DIR = os.path.join(DATA_DIR, "uploads")
OUTPUT_DIR = os.path.join(DATA_DIR, "outputs")

SCHEMA = """
CREATE TABLE IF NOT EXISTS athletes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    age INTEGER,
    gender TEXT,
    event TEXT,
    training_group TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    athlete_id INTEGER NOT NULL REFERENCES athletes(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    session_date TEXT NOT NULL,
    video_path TEXT,
    video_url TEXT,
    output_path TEXT,
    output_url TEXT,
    duration_s REAL,
    confidence REAL,
    metrics_json TEXT NOT NULL,
    details_json TEXT,
    summary TEXT,
    cues_json TEXT,
    warnings_json TEXT,
    is_good_form INTEGER DEFAULT 0,
    labelled_good_form INTEGER DEFAULT 0,
    elapsed_s REAL
);

CREATE TABLE IF NOT EXISTS training_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    athlete_id INTEGER NOT NULL REFERENCES athletes(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    distance_km REAL DEFAULT 0,
    session_type TEXT,
    effort INTEGER,
    sleep_hours REAL,
    pain INTEGER DEFAULT 0,
    pain_location TEXT,
    mood INTEGER,
    notes TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (athlete_id, date)
);

CREATE INDEX IF NOT EXISTS idx_sessions_athlete ON sessions(athlete_id, session_date);
CREATE INDEX IF NOT EXISTS idx_logs_athlete ON training_logs(athlete_id, date);
"""


class _ClosingConnection(sqlite3.Connection):
    """`with connect() as conn:` commits (or rolls back) AND closes.

    A plain sqlite3 connection only commits on `with`, leaving the file open;
    on Windows that blocks deleting the database (`python run.py --seed`).
    """

    def __exit__(self, exc_type, exc, tb):
        try:
            return super().__exit__(exc_type, exc, tb)
        finally:
            self.close()


def connect() -> sqlite3.Connection:
    os.makedirs(DATA_DIR, exist_ok=True)
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, factory=_ClosingConnection)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db() -> None:
    with connect() as conn:
        conn.executescript(SCHEMA)


# ---------------------------------------------------------------------------
# Row -> dict helpers (JSON columns are decoded here so API code stays clean)
# ---------------------------------------------------------------------------
def _json_load(value, default):
    if not value:
        return default
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return default


def session_row(row: sqlite3.Row) -> dict:
    d = dict(row)
    d["metrics"] = _json_load(d.pop("metrics_json", None), {})
    d["details"] = _json_load(d.pop("details_json", None), {})
    d["cues"] = _json_load(d.pop("cues_json", None), [])
    d["warnings"] = _json_load(d.pop("warnings_json", None), [])
    d["is_good_form"] = bool(d.get("is_good_form"))
    return d


def log_row(row: sqlite3.Row) -> dict:
    d = dict(row)
    d["pain"] = bool(d.get("pain"))
    return d


# ---------------------------------------------------------------------------
# Athletes
# ---------------------------------------------------------------------------
def create_athlete(name: str, age=None, gender=None, event=None,
                   training_group=None) -> int:
    with connect() as conn:
        cur = conn.execute(
            "INSERT INTO athletes (name, age, gender, event, training_group,"
            " created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (name.strip(), age, gender, event, training_group,
             datetime.now().isoformat(timespec="seconds")))
        return int(cur.lastrowid)


def list_athletes() -> list[dict]:
    with connect() as conn:
        rows = conn.execute("SELECT * FROM athletes ORDER BY name").fetchall()
        return [dict(r) for r in rows]


def get_athlete(athlete_id: int) -> dict | None:
    with connect() as conn:
        row = conn.execute("SELECT * FROM athletes WHERE id = ?",
                           (athlete_id,)).fetchone()
        return dict(row) if row else None


# ---------------------------------------------------------------------------
# Sessions
# ---------------------------------------------------------------------------
def add_session(athlete_id: int, analysis: dict, video_path: str | None,
                video_url: str | None, output_path: str | None,
                output_url: str | None, summary: str,
                cues: list[dict], session_date: str | None = None) -> int:
    now = datetime.now()
    session_date = session_date or now.date().isoformat()
    details = analysis.get("details", {})
    with connect() as conn:
        cur = conn.execute(
            """INSERT INTO sessions (athlete_id, created_at, session_date,
                video_path, video_url, output_path, output_url, duration_s,
                confidence, metrics_json, details_json, summary, cues_json,
                warnings_json, elapsed_s)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (athlete_id, now.isoformat(timespec="seconds"), session_date,
             video_path, video_url, output_path, output_url,
             details.get("duration_s"), analysis.get("quality", {}).get(
                 "confidence"),
             json.dumps(analysis.get("metrics", {})),
             json.dumps(details),
             summary, json.dumps(cues),
             json.dumps(analysis.get("warnings", [])),
             analysis.get("elapsed_s")))
        return int(cur.lastrowid)


def get_session(session_id: int) -> dict | None:
    with connect() as conn:
        row = conn.execute("SELECT * FROM sessions WHERE id = ?",
                           (session_id,)).fetchone()
        return session_row(row) if row else None


def list_sessions(athlete_id: int) -> list[dict]:
    """Oldest first: the analysis layer expects chronological order."""
    with connect() as conn:
        rows = conn.execute(
            "SELECT * FROM sessions WHERE athlete_id = ? "
            "ORDER BY session_date, id", (athlete_id,)).fetchall()
        return [session_row(r) for r in rows]


def set_good_form(session_id: int, value: bool) -> None:
    with connect() as conn:
        conn.execute("UPDATE sessions SET is_good_form = ?, "
                     "labelled_good_form = 1 WHERE id = ?",
                     (1 if value else 0, session_id))


def count_sessions(athlete_id: int) -> int:
    with connect() as conn:
        return int(conn.execute(
            "SELECT COUNT(*) FROM sessions WHERE athlete_id = ?",
            (athlete_id,)).fetchone()[0])


# ---------------------------------------------------------------------------
# Training logs
# ---------------------------------------------------------------------------
def upsert_log(athlete_id: int, payload: dict) -> int:
    fields = ("date", "distance_km", "session_type", "effort",
              "sleep_hours", "pain", "pain_location", "mood", "notes")
    values = [payload.get(f) for f in fields]
    values[5] = 1 if payload.get("pain") else 0
    with connect() as conn:
        conn.execute(
            """INSERT INTO training_logs (athlete_id, date, distance_km,
                session_type, effort, sleep_hours, pain, pain_location, mood,
                notes, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(athlete_id, date) DO UPDATE SET
                distance_km=excluded.distance_km,
                session_type=excluded.session_type,
                effort=excluded.effort,
                sleep_hours=excluded.sleep_hours,
                pain=excluded.pain,
                pain_location=excluded.pain_location,
                mood=excluded.mood,
                notes=excluded.notes""",
            (athlete_id, *values,
             datetime.now().isoformat(timespec="seconds")))
        row = conn.execute(
            "SELECT id FROM training_logs WHERE athlete_id = ? AND date = ?",
            (athlete_id, payload.get("date"))).fetchone()
        return int(row["id"])


def list_logs(athlete_id: int, days: int | None = 28) -> list[dict]:
    sql = "SELECT * FROM training_logs WHERE athlete_id = ?"
    params: list = [athlete_id]
    if days:
        sql += " AND date >= date('now', ?)"
        params.append(f"-{int(days)} days")
    sql += " ORDER BY date, id"
    with connect() as conn:
        rows = conn.execute(sql, params).fetchall()
        return [log_row(r) for r in rows]


# ---------------------------------------------------------------------------
# Dashboard
# ---------------------------------------------------------------------------
def dashboard_rows() -> list[dict]:
    """Every athlete with their sessions and last 28 days of logs."""
    from analysis.assess import athlete_status

    out = []
    for athlete in list_athletes():
        sessions = list_sessions(athlete["id"])
        logs = list_logs(athlete["id"], days=28)
        status = athlete_status(sessions, logs)
        latest = sessions[-1] if sessions else None
        out.append({
            **athlete,
            "status": status,
            "session_count": len(sessions),
            "latest_session": {
                "id": latest["id"],
                "date": latest["session_date"],
                "metrics": latest["metrics"],
                "summary": latest["summary"],
                "cues": latest["cues"],
                "output_url": latest["output_url"],
            } if latest else None,
            "recent_metrics": [
                {"date": s["session_date"], "metrics": s["metrics"],
                 "is_good_form": s["is_good_form"]}
                for s in sessions[-6:]
            ],
            "logs": logs,
        })

    order = {"RED": 0, "AMBER": 1, "GREEN": 2, "UNKNOWN": 3}
    out.sort(key=lambda a: (order.get(a["status"]["status"], 3), a["name"]))
    return out


def db_exists_with_data() -> bool:
    if not os.path.exists(DB_PATH):
        return False
    try:
        with connect() as conn:
            n = conn.execute("SELECT COUNT(*) FROM athletes").fetchone()[0]
        return int(n) > 0
    except sqlite3.Error:
        return False


def _unused_config_reference() -> None:
    """Keeps the import meaningful for linters / readers."""
    _ = config.APP_NAME
