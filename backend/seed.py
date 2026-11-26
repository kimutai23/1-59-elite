"""
Seed the demo database with 8 fictional Kenyan athletes, ~4 weeks of training
logs and 5 gait sessions each.

Why this exists: the dashboard must look realistic the moment judges see it -
a mix of GREEN, AMBER and RED, with one clear story athlete whose form breaks
down while effort climbs and sleep drops.

Run:  python -m backend.seed            (fresh demo data, wipes the DB)
      python -m backend.seed --keep     (adds on top of existing data)
"""

from __future__ import annotations

import json
import os
import random
import sys
from datetime import date, datetime, timedelta

from analysis import config
from backend import db

random.seed(159)  # repeatable demo data

TODAY = date.today()

# ---------------------------------------------------------------------------
# Athletes. `base` = a healthy starting point, `end` = latest session values.
# Leaving `end` empty means "stays the same" (GREEN athlete).
# ---------------------------------------------------------------------------
ATHLETES = [
    {
        "name": "Brian Kiptoo",
        "age": 24, "gender": "Male", "event": "5000m",
        "training_group": "Eldoret A",
        "story": "Form gradually breaking down: overstriding and asymmetry "
                 "climb while effort rises and sleep drops -> RED.",
        "base": {"cadence_spm": 176, "knee_angle_deg": 163,
                 "trunk_lean_deg": 6.5, "overstride_ratio": 0.18,
                 "asymmetry_pct": 4.0, "knee_asymmetry_deg": 3.0,
                 "vertical_oscillation_pct": 7.2},
        "end": {"cadence_spm": 170, "knee_angle_deg": 151,
                "trunk_lean_deg": 9.0, "overstride_ratio": 0.36,
                "asymmetry_pct": 11.5, "knee_asymmetry_deg": 10.0,
                "vertical_oscillation_pct": 8.6},
        "effort": (6, 9), "sleep": (8.0, 5.2), "pain_from_day": 3,
        "pain_location": "shin", "pain_side": "right",
        "km": (9, 52),  # weekly km start -> latest week (sharp jump)
    },
    {
        "name": "Faith Chepngetich",
        "age": 22, "gender": "Female", "event": "1500m",
        "training_group": "Eldoret A",
        "base": {"cadence_spm": 184, "knee_angle_deg": 158,
                 "trunk_lean_deg": 5.0, "overstride_ratio": 0.12,
                 "asymmetry_pct": 3.0, "knee_asymmetry_deg": 2.5,
                 "vertical_oscillation_pct": 6.0},
        "end": {"cadence_spm": 185, "knee_angle_deg": 159,
                "trunk_lean_deg": 4.8, "overstride_ratio": 0.11,
                "asymmetry_pct": 3.4, "knee_asymmetry_deg": 2.0,
                "vertical_oscillation_pct": 6.2},
        "effort": (6, 7), "sleep": (8.2, 8.0),
        "km": (38, 42),
    },
    {
        "name": "Daniel Kipruto",
        "age": 27, "gender": "Male", "event": "Marathon",
        "training_group": "Kapsabet Road",
        "base": {"cadence_spm": 172, "knee_angle_deg": 165,
                 "trunk_lean_deg": 6.0, "overstride_ratio": 0.16,
                 "asymmetry_pct": 4.5, "knee_asymmetry_deg": 3.5,
                 "vertical_oscillation_pct": 7.5},
        "end": {"cadence_spm": 171, "knee_angle_deg": 164,
                "trunk_lean_deg": 9.5, "overstride_ratio": 0.17,
                "asymmetry_pct": 7.5, "knee_asymmetry_deg": 4.2,
                "vertical_oscillation_pct": 7.6},
        "effort": (7, 7), "sleep": (7.4, 6.6),
        "km": (70, 76),
    },
    {
        "name": "Mercy Jelagat",
        "age": 19, "gender": "Female", "event": "3000m steeplechase",
        "training_group": "Eldoret B",
        "base": {"cadence_spm": 180, "knee_angle_deg": 156,
                 "trunk_lean_deg": 6.0, "overstride_ratio": 0.14,
                 "asymmetry_pct": 3.5, "knee_asymmetry_deg": 3.0,
                 "vertical_oscillation_pct": 6.8},
        "end": {"cadence_spm": 181, "knee_angle_deg": 157,
                "trunk_lean_deg": 6.2, "overstride_ratio": 0.14,
                "asymmetry_pct": 3.8, "knee_asymmetry_deg": 2.8,
                "vertical_oscillation_pct": 6.6},
        "effort": (6, 6), "sleep": (8.5, 8.3),
        "km": (40, 44),
    },
    {
        "name": "Victor Kemboi",
        "age": 29, "gender": "Male", "event": "10000m",
        "training_group": "Eldoret A",
        "base": {"cadence_spm": 174, "knee_angle_deg": 162,
                 "trunk_lean_deg": 7.0, "overstride_ratio": 0.15,
                 "asymmetry_pct": 4.0, "knee_asymmetry_deg": 2.8,
                 "vertical_oscillation_pct": 7.0},
        "end": {"cadence_spm": 173, "knee_angle_deg": 162,
                "trunk_lean_deg": 7.4, "overstride_ratio": 0.15,
                "asymmetry_pct": 8.6, "knee_asymmetry_deg": 6.0,
                "vertical_oscillation_pct": 7.1},
        # no pain, but a big jump in weekly load
        "effort": (7, 8), "sleep": (7.8, 7.2),
        "km": (68, 95),
    },
    {
        "name": "Sharon Chebet",
        "age": 21, "gender": "Female", "event": "5000m",
        "training_group": "Eldoret B",
        "base": {"cadence_spm": 182, "knee_angle_deg": 160,
                 "trunk_lean_deg": 5.5, "overstride_ratio": 0.13,
                 "asymmetry_pct": 3.0, "knee_asymmetry_deg": 2.0,
                 "vertical_oscillation_pct": 6.4},
        "end": {"cadence_spm": 183, "knee_angle_deg": 161,
                "trunk_lean_deg": 5.4, "overstride_ratio": 0.13,
                "asymmetry_pct": 3.2, "knee_asymmetry_deg": 2.4,
                "vertical_oscillation_pct": 6.5},
        "effort": (6, 7), "sleep": (8.0, 7.9),
        "km": (42, 46),
    },
    {
        "name": "Grace Cherono",
        "age": 25, "gender": "Female", "event": "Marathon",
        "training_group": "Kapsabet Road",
        "base": {"cadence_spm": 170, "knee_angle_deg": 164,
                 "trunk_lean_deg": 6.0, "overstride_ratio": 0.17,
                 "asymmetry_pct": 5.0, "knee_asymmetry_deg": 4.0,
                 "vertical_oscillation_pct": 7.8},
        "end": {"cadence_spm": 166, "knee_angle_deg": 155,
                "trunk_lean_deg": 8.2, "overstride_ratio": 0.24,
                "asymmetry_pct": 9.0, "knee_asymmetry_deg": 8.5,
                "vertical_oscillation_pct": 8.4},
        "effort": (7, 8), "sleep": (7.6, 5.8), "pain_from_day": 6,
        "pain_location": "knee", "pain_side": "left",
        "km": (62, 70),
    },
    {
        "name": "Eliud Kiprop",
        "age": 31, "gender": "Male", "event": "Marathon",
        "training_group": "Kapsabet Road",
        "base": {"cadence_spm": 168, "knee_angle_deg": 161,
                 "trunk_lean_deg": 6.8, "overstride_ratio": 0.19,
                 "asymmetry_pct": 5.5, "knee_asymmetry_deg": 4.5,
                 "vertical_oscillation_pct": 8.0},
        # only two sessions: shows the "new athlete" state on the dashboard
        "end": {"cadence_spm": 169, "knee_angle_deg": 160,
                "trunk_lean_deg": 6.9, "overstride_ratio": 0.18,
                "asymmetry_pct": 5.2, "knee_asymmetry_deg": 4.0,
                "vertical_oscillation_pct": 7.9},
        "sessions": 2,
        "effort": (7, 7), "sleep": (7.5, 7.4),
        "km": (55, 58),
    },
]

SESSION_OFFSETS = [28, 21, 14, 7, 1]  # days ago, oldest first

SUMMARIES = {
    "GREEN": "Form close to this athlete's own baseline. Keep monitoring.",
    "AMBER": "Noticeable change vs this athlete's baseline - coach should check.",
    "RED": "Significant change vs this athlete's baseline - coach should check.",
}


def _value_at(base: float, end: float, i: int, n: int, key: str) -> float:
    """Interpolate from base to end with a little realistic noise."""
    if n <= 1:
        return end
    t = i / (n - 1)
    value = base + (end - base) * t
    jitter = {"cadence_spm": 1.5, "knee_angle_deg": 1.2, "trunk_lean_deg": 0.3,
              "overstride_ratio": 0.008, "asymmetry_pct": 0.4,
              "knee_asymmetry_deg": 0.3,
              "vertical_oscillation_pct": 0.2}.get(key, 0.0)
    return value + random.uniform(-jitter, jitter)


def _cues_from_metrics(metrics: dict) -> list[dict]:
    """Minimal cues for seeded sessions (no video to analyse)."""
    from analysis.assess import _absolute_cues
    cues = _absolute_cues(metrics)[:3]
    if not cues:
        cue = dict(config.CUES["good"])
        cue["id"] = "good"
        cues = [cue]
    for cue in cues:
        cue.pop("id", None)
    return cues


def _insert_sessions(athlete_id: int, athlete: dict) -> None:
    n = int(athlete.get("sessions", len(SESSION_OFFSETS)))
    offsets = SESSION_OFFSETS[-n:]
    base, end = athlete["base"], athlete["end"]

    session_metrics = []
    for i in range(n):
        metrics = {k: round(_value_at(base[k], end[k], i, n, k), 2)
                   for k in config.METRIC_ORDER}
        session_metrics.append(metrics)

    # Insert in chronological order so baselines form naturally.
    for i, days_ago in enumerate(offsets):
        metrics = session_metrics[i]
        session_date = (TODAY - timedelta(days=days_ago)).isoformat()
        from analysis.assess import compare_to_baseline, baseline_from_sessions
        prior = [{"id": j, "metrics": m, "is_good_form": False,
                  "created_at": (TODAY - timedelta(days=offsets[j])).isoformat()}
                 for j, m in enumerate(session_metrics[:i])]
        baseline = baseline_from_sessions(prior)
        changes = compare_to_baseline(metrics, baseline)
        worst = [c for c in changes if c["level"] and c["direction"] == "worse"]
        if worst:
            worst.sort(key=lambda c: -abs(c["delta_pct"]))
            summary = (f"Measured overstriding {metrics['overstride_ratio']:.2f} "
                       f"x leg length and asymmetry "
                       f"{metrics['asymmetry_pct']:.1f}%. Compared with this "
                       f"athlete's baseline ({baseline['source'] if baseline else 'n/a'}), "
                       f"{worst[0]['label'].lower()} moved "
                       f"{worst[0]['delta_pct']:+.0f}% - possible risk, coach "
                       f"should check.")
        elif i == 0:
            summary = ("First session for this athlete. Values are stored as "
                       "the starting point for comparison - not a judgement of "
                       "form quality.")
        else:
            summary = ("Stable vs this athlete's own baseline. Cadence "
                       f"{metrics['cadence_spm']:.0f} spm, knee angle "
                       f"{metrics['knee_angle_deg']:.0f} deg, no meaningful "
                       "change.")
        analysis = {
            "metrics": metrics,
            "details": {"duration_s": 12.0, "frames_analyzed": 360,
                        "near_side": "right", "seed": True},
            "quality": {"confidence": 0.94},
            "warnings": [], "elapsed_s": 0,
        }
        session_id = db.add_session(
            athlete_id, analysis, video_path=None, video_url=None,
            output_path=None, output_url=None, summary=summary,
            cues=_cues_from_metrics(metrics), session_date=session_date)
        # Mark the first healthy session as "good form" for a couple of
        # athletes so the coach-labelled baseline path is visible in the demo.
        if i == 0 and athlete["name"] in ("Faith Chepngetich", "Daniel Kipruto"):
            db.set_good_form(session_id, True)


def _insert_logs(athlete_id: int, athlete: dict, days: int = 28) -> None:
    start_effort, end_effort = athlete["effort"]
    start_sleep, end_sleep = athlete["sleep"]
    km_start, km_end = athlete["km"]
    pain_from = athlete.get("pain_from_day")

    with db.connect() as conn:
        for d in range(days, -1, -1):
            day = TODAY - timedelta(days=d)
            progress = 1 - d / days
            if day.weekday() == 6 and random.random() < 0.7:
                session_type, km = "rest", 0.0
            else:
                r = random.random()
                if r < 0.55:
                    session_type = "easy"
                elif r < 0.75:
                    session_type = "tempo"
                elif r < 0.9:
                    session_type = "intervals"
                else:
                    session_type = "long run"
                base_km = km_start + (km_end - km_start) * progress
                km = round(base_km / 6.5 * random.uniform(0.6, 1.4), 1)
                km = max(3.0, min(34.0, km))

            effort = int(round(start_effort + (end_effort - start_effort)
                               * progress + random.uniform(-0.5, 0.5)))
            effort = max(1, min(10, effort))
            sleep = round(start_sleep + (end_sleep - start_sleep) * progress
                          + random.uniform(-0.4, 0.4), 1)
            sleep = max(3.5, min(10.0, sleep))
            mood = max(1, min(5, int(round(5 - (effort - 5) * 0.35))))

            pain = bool(pain_from is not None and d <= pain_from
                        and random.random() < 0.75)
            location = None
            if pain:
                side = athlete.get("pain_side", "left")
                location = f"{side} {athlete.get('pain_location', 'knee')}"

            conn.execute(
                """INSERT OR REPLACE INTO training_logs (athlete_id, date,
                   distance_km, session_type, effort, sleep_hours, pain,
                   pain_location, mood, notes, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (athlete_id, day.isoformat(), km, session_type, effort, sleep,
                 1 if pain else 0, location, mood, None,
                 datetime.now().isoformat(timespec="seconds")))


def seed(fresh: bool = True) -> None:
    if fresh and os.path.exists(db.DB_PATH):
        os.remove(db.DB_PATH)
        print(f"Removed old database: {db.DB_PATH}")
    db.init_db()
    print(f"Seeding {db.DB_PATH}")

    for athlete in ATHLETES:
        athlete_id = db.create_athlete(
            athlete["name"], athlete["age"], athlete["gender"],
            athlete["event"], athlete["training_group"])
        _insert_sessions(athlete_id, athlete)
        _insert_logs(athlete_id, athlete)
        print(f"  + {athlete['name']:<20} {athlete['event']:<20} "
              f"({athlete['training_group']})")

    counts = {}
    with db.connect() as conn:
        for name, sql in (
                ("athletes", "SELECT COUNT(*) FROM athletes"),
                ("sessions", "SELECT COUNT(*) FROM sessions"),
                ("training logs", "SELECT COUNT(*) FROM training_logs")):
            counts[name] = conn.execute(sql).fetchone()[0]
    print("Seeded:", ", ".join(f"{v} {k}" for k, v in counts.items()))
    print("Start the app with:  python run.py")


if __name__ == "__main__":
    seed(fresh="--keep" not in sys.argv)
