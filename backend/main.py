"""
1:159 Elite - FastAPI backend.

Endpoints (all under /api):
    GET    /api/health
    GET    /api/config                 thresholds + UI options (transparency)
    GET    /api/dashboard              all athletes with GREEN/AMBER/RED
    GET    /api/athletes
    POST   /api/athletes
    GET    /api/athletes/{id}          athlete + sessions + logs + status
    POST   /api/athletes/{id}/sessions upload & analyse a clip (multipart file)
    POST   /api/athletes/{id}/sessions/client  store a session the desktop app
                                       already measured (JSON, no server video)
    POST   /api/athletes/{id}/logs     add/update a daily training log
    POST   /api/sessions/{id}/good-form  mark/unmark a baseline session
    GET    /api/athletes/{id}/compare  baseline session + latest session

The frontend is served from frontend/ at / and annotated videos from
/media/outputs/.
"""

from __future__ import annotations

import os
import shutil
import time
import uuid

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from analysis import config
from analysis.assess import (athlete_status, baseline_from_sessions,
                             compare_to_baseline, fmt, weekly_load,
                             session_feedback)
from analysis.metrics import AnalysisError
from analysis.pipeline import analyze_video
from backend import db

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# The whole web app (dashboard + Analysis Studio) lives in studio/ and is
# built with `npm run build` into studio/dist. run.py builds it if missing.
WEB_DIST = os.path.join(BASE_DIR, "studio", "dist")

MAX_UPLOAD_MB = 120
ALLOWED_EXT = {".mp4", ".mov", ".m4v", ".avi", ".mkv", ".webm"}

app = FastAPI(title="1:159 Elite API", version="1.0.0")

# The Electron desktop app loads from file:// (Origin: null) and is a trusted
# local client, so every origin is accepted. No cookies or credentials are used.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def _startup() -> None:
    db.init_db()


# ---------------------------------------------------------------------------
# Static files: annotated output videos (the web app is mounted at the end)
# ---------------------------------------------------------------------------
os.makedirs(db.OUTPUT_DIR, exist_ok=True)
os.makedirs(db.UPLOAD_DIR, exist_ok=True)
app.mount("/media/outputs", StaticFiles(directory=db.OUTPUT_DIR), name="outputs")
app.mount("/media/uploads", StaticFiles(directory=db.UPLOAD_DIR), name="uploads")


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _athlete_or_404(athlete_id: int) -> dict:
    athlete = db.get_athlete(athlete_id)
    if not athlete:
        raise HTTPException(status_code=404, detail="Athlete not found")
    return athlete


def _session_payload(session: dict) -> dict:
    """Session dict for the UI, with formatted values added."""
    payload = {
        "id": session["id"],
        "date": session["session_date"],
        "created_at": session["created_at"],
        "metrics": session["metrics"],
        "details": session["details"],
        "summary": session["summary"],
        "cues": session["cues"],
        "warnings": session["warnings"],
        "is_good_form": session["is_good_form"],
        "confidence": session.get("confidence"),
        "duration_s": session.get("duration_s"),
        "output_url": session.get("output_url"),
        "video_url": session.get("video_url"),
        "formatted": {
            key: fmt(key, session["metrics"].get(key))
            for key in config.METRIC_ORDER
        },
    }
    return payload


# ---------------------------------------------------------------------------
# API
# ---------------------------------------------------------------------------
@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "app": config.APP_NAME, "metrics": config.METRIC_ORDER}


@app.get("/api/config")
def get_config() -> dict:
    """Expose thresholds so the UI can explain decisions to judges."""
    return {
        "app_name": config.APP_NAME,
        "metrics": config.METRICS,
        "metric_order": config.METRIC_ORDER,
        "session_types": config.SESSION_TYPES,
        "pain_areas": config.PAIN_AREAS,
        "status_colors": config.STATUS_COLORS,
        "absolute": config.ABSOLUTE,
        "baseline": config.BASELINE,
        "status_rules": config.STATUS,
        "refilm_tips": config.REFILM_TIPS,
        "refilm_tips_sw": config.REFILM_TIPS_SW,
    }


@app.get("/api/dashboard")
def dashboard() -> dict:
    rows = db.dashboard_rows()
    counts = {"RED": 0, "AMBER": 0, "GREEN": 0, "UNKNOWN": 0}
    for row in rows:
        counts[row["status"]["status"]] = counts.get(
            row["status"]["status"], 0) + 1
    return {"athletes": rows, "counts": counts,
            "generated_at": time.strftime("%Y-%m-%d %H:%M:%S")}


@app.get("/api/athletes")
def athletes() -> list[dict]:
    return db.list_athletes()


@app.post("/api/athletes", status_code=201)
def add_athlete(payload: dict) -> dict:
    name = (payload.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=422, detail="Athlete name is required")
    age = payload.get("age")
    try:
        age = int(age) if age not in (None, "") else None
    except (TypeError, ValueError):
        raise HTTPException(status_code=422, detail="Age must be a number")
    athlete_id = db.create_athlete(
        name=name, age=age, gender=payload.get("gender"),
        event=payload.get("event"), training_group=payload.get("training_group"))
    return db.get_athlete(athlete_id)


@app.get("/api/athletes/{athlete_id}")
def athlete_detail(athlete_id: int) -> dict:
    athlete = _athlete_or_404(athlete_id)
    sessions = db.list_sessions(athlete_id)
    logs = db.list_logs(athlete_id, days=28)
    status = athlete_status(sessions, logs)
    baseline = baseline_from_sessions(sessions)
    load = weekly_load(logs)

    latest_changes = []
    if sessions:
        latest = sessions[-1]
        prior = baseline_from_sessions(sessions[:-1])
        latest_changes = compare_to_baseline(latest["metrics"], prior)

    # Each session carries its own "what changed vs the sessions before it",
    # so the coach can read any card without opening a chart.
    session_payloads = []
    for index, session in enumerate(sessions):
        payload = _session_payload(session)
        payload["changes"] = compare_to_baseline(
            session["metrics"], baseline_from_sessions(sessions[:index]))
        session_payloads.append(payload)

    return {
        "athlete": athlete,
        "status": status,
        "sessions": list(reversed(session_payloads)),
        "logs": list(reversed(logs)),
        "baseline": baseline,
        "load": load,
        "latest_changes": latest_changes,
        "counts": {"sessions": len(sessions), "logs": len(logs)},
    }


@app.post("/api/athletes/{athlete_id}/sessions")
def upload_session(athlete_id: int, file: UploadFile = File(...),
                   session_date: str | None = Form(None)) -> dict:
    """Upload a clip, analyse it on the server, store the result."""
    athlete = _athlete_or_404(athlete_id)

    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in ALLOWED_EXT:
        raise HTTPException(
            status_code=422,
            detail={"message": f"Unsupported file type '{ext or 'unknown'}'. "
                               "Please upload an mp4 or mov video.",
                    "tips": config.REFILM_TIPS,
                    "tips_sw": config.REFILM_TIPS_SW})

    os.makedirs(db.UPLOAD_DIR, exist_ok=True)
    stored_name = f"athlete{athlete_id}_{uuid.uuid4().hex[:10]}{ext}"
    upload_path = os.path.join(db.UPLOAD_DIR, stored_name)

    size = 0
    try:
        with open(upload_path, "wb") as out:
            while chunk := file.file.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_UPLOAD_MB * 1024 * 1024:
                    raise HTTPException(
                        status_code=413,
                        detail={"message": f"Video is too large "
                                           f"(limit {MAX_UPLOAD_MB} MB).",
                                "tips": config.REFILM_TIPS,
                                "tips_sw": config.REFILM_TIPS_SW})
                out.write(chunk)
    except HTTPException:
        if os.path.exists(upload_path):
            os.remove(upload_path)
        raise
    except OSError as exc:
        raise HTTPException(status_code=500,
                            detail=f"Could not save the upload: {exc}")
    finally:
        file.file.close()

    if size == 0:
        os.remove(upload_path)
        raise HTTPException(status_code=422,
                            detail={"message": "The uploaded file was empty.",
                                    "tips": config.REFILM_TIPS,
                                    "tips_sw": config.REFILM_TIPS_SW})

    try:
        analysis = analyze_video(upload_path, out_dir=db.OUTPUT_DIR,
                                 athlete_label=athlete["name"])
    except AnalysisError as exc:
        # Keep the video: the coach may want to check it.
        raise HTTPException(status_code=422,
                            detail={"message": exc.message,
                                    "tips": config.REFILM_TIPS,
                                    "tips_sw": config.REFILM_TIPS_SW})
    except Exception as exc:  # unexpected: never leak a stack trace to the UI
        raise HTTPException(
            status_code=500,
            detail={"message": f"Analysis failed unexpectedly: {exc}",
                    "tips": config.REFILM_TIPS,
                    "tips_sw": config.REFILM_TIPS_SW})

    # Compare against the athlete's own history (baseline = coach-marked good
    # form sessions, else their recent sessions).
    prior_sessions = db.list_sessions(athlete_id)
    baseline = baseline_from_sessions(prior_sessions)
    feedback = session_feedback(analysis["metrics"], baseline)

    duration = analysis["details"].get("duration_s") or 0
    if duration and not (5 <= duration <= 20):
        analysis["warnings"].append(
            f"Clip is {duration:.1f}s. 5-20s of steady running gives the most "
            "reliable numbers.")

    output_url = None
    if analysis["output_video"]:
        output_url = "/media/outputs/" + os.path.basename(
            analysis["output_video"])

    session_id = db.add_session(
        athlete_id, analysis,
        video_path=upload_path,
        video_url="/media/uploads/" + stored_name,
        output_path=analysis["output_video"],
        output_url=output_url,
        summary=feedback["summary"], cues=feedback["cues"],
        session_date=session_date or None)

    session = db.get_session(session_id)
    sessions = db.list_sessions(athlete_id)
    logs = db.list_logs(athlete_id, days=28)
    return {
        "session": _session_payload(session),
        "feedback": feedback,
        "status": athlete_status(sessions, logs),
        "elapsed_s": analysis["elapsed_s"],
        "quality": analysis["quality"],
        "warnings": analysis["warnings"],
    }


@app.post("/api/athletes/{athlete_id}/sessions/client", status_code=201)
def ingest_client_session(athlete_id: int, payload: dict) -> dict:
    """Store a session measured by the desktop app.

    The Electron build runs MediaPipe on the coach's laptop, so the metrics
    arrive already computed. We only keep the numbers the analysis layer knows
    about, then score the session against the athlete's own history exactly as
    an uploaded clip is scored.
    """
    _athlete_or_404(athlete_id)

    raw = payload.get("metrics") or {}
    metrics: dict[str, float] = {}
    for key in config.METRIC_ORDER:
        value = raw.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            metrics[key] = float(value)
    if not metrics:
        raise HTTPException(
            status_code=422,
            detail="No usable metrics in the payload (expected the analysis "
                   "metric keys, e.g. cadence_spm, trunk_lean_deg).")

    session_date = payload.get("session_date") or None
    if session_date is not None:
        try:
            time.strptime(str(session_date)[:10], "%Y-%m-%d")
        except ValueError:
            raise HTTPException(status_code=422,
                                detail="session_date must be YYYY-MM-DD")
        session_date = str(session_date)[:10]

    prior = db.list_sessions(athlete_id)
    baseline = baseline_from_sessions(prior)
    feedback = session_feedback(metrics, baseline)

    analysis = {
        "metrics": metrics,
        "details": {
            "duration_s": payload.get("duration_s"),
            "source": payload.get("source") or "desktop",
            "client_id": payload.get("client_id"),
        },
        "quality": {},
        "warnings": [],
        "elapsed_s": None,
    }
    summary = payload.get("summary") or feedback["summary"]
    cues = payload.get("cues") or feedback["cues"]

    session_id = db.add_session(
        athlete_id, analysis, video_path=None, video_url=None,
        output_path=None, output_url=None, summary=summary, cues=cues,
        session_date=session_date)

    sessions = db.list_sessions(athlete_id)
    logs = db.list_logs(athlete_id, days=28)
    return {
        "session": _session_payload(db.get_session(session_id)),
        "feedback": feedback,
        "status": athlete_status(sessions, logs),
    }


@app.get("/api/athletes/{athlete_id}/compare")
def compare(athlete_id: int, left: int | None = None,
            right: int | None = None) -> dict:
    """Two sessions to play side by side (baseline vs latest by default)."""
    _athlete_or_404(athlete_id)
    sessions = db.list_sessions(athlete_id)
    if not sessions:
        return {"left": None, "right": None}
    by_id = {s["id"]: s for s in sessions}
    left_session = by_id.get(left) if left else None
    right_session = by_id.get(right) if right else None

    if left_session is None:
        good = [s for s in sessions if s["is_good_form"]]
        left_session = good[-1] if good else sessions[0]
    if right_session is None:
        latest = sessions[-1]
        right_session = latest if latest["id"] != left_session["id"] else None

    return {
        "left": _session_payload(left_session) if left_session else None,
        "right": _session_payload(right_session) if right_session else None,
    }


@app.post("/api/athletes/{athlete_id}/logs")
def add_log(athlete_id: int, payload: dict) -> dict:
    _athlete_or_404(athlete_id)
    if not payload.get("date"):
        raise HTTPException(status_code=422, detail="A date is required")
    try:
        effort = int(payload.get("effort") or 0) or None
        mood = int(payload.get("mood") or 0) or None
        distance = float(payload.get("distance_km") or 0)
        sleep = (float(payload["sleep_hours"])
                 if payload.get("sleep_hours") not in (None, "") else None)
    except (TypeError, ValueError):
        raise HTTPException(status_code=422,
                            detail="Distance, effort, sleep and mood must be numbers")
    log_id = db.upsert_log(athlete_id, {
        "date": payload["date"],
        "distance_km": distance,
        "session_type": payload.get("session_type"),
        "effort": effort,
        "sleep_hours": sleep,
        "pain": bool(payload.get("pain")),
        "pain_location": payload.get("pain_location") if payload.get("pain") else None,
        "mood": mood,
        "notes": payload.get("notes"),
    })
    sessions = db.list_sessions(athlete_id)
    logs = db.list_logs(athlete_id, days=28)
    return {"id": log_id, "status": athlete_status(sessions, logs),
            "load": weekly_load(logs)}


@app.post("/api/sessions/{session_id}/good-form")
def mark_good_form(session_id: int, payload: dict | None = None) -> dict:
    session = db.get_session(session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    value = True if payload is None else bool(payload.get("value", True))
    db.set_good_form(session_id, value)
    sessions = db.list_sessions(session["athlete_id"])
    logs = db.list_logs(session["athlete_id"], days=28)
    return {"session": _session_payload(db.get_session(session_id)),
            "status": athlete_status(sessions, logs),
            "baseline": baseline_from_sessions(sessions)}


# Old links to the separate studio page now land in the single app.
@app.get("/studio")
@app.get("/studio/")
def studio_redirect():
    return RedirectResponse(url="/#/studio")


# The web app: dashboard and Analysis Studio in one bundle. Mounted last so it
# never shadows /api or /media; html=True serves index.html at "/".
if os.path.isdir(WEB_DIST):
    app.mount("/", StaticFiles(directory=WEB_DIST, html=True), name="web")
else:
    @app.get("/")
    def web_missing():
        return JSONResponse(
            {"message": "Web app not built. Run `python run.py` (builds it) or: "
                        "cd studio && npm install && npm run build"},
            status_code=503,
        )
