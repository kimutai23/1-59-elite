"""
Scoring and wording: turns raw metrics into coach-facing feedback and turns
sessions + training logs into the GREEN / AMBER / RED dashboard status.

Two hard rules from the brief:
1. Compare the athlete to their OWN baseline, never a single "ideal" runner.
2. Never say "injury" or "diagnosis". We say "possible risk - coach should
   check". The coach always makes the decision.
"""

from __future__ import annotations

import math
from datetime import date, timedelta

from . import config

METRICS = config.METRICS


# ---------------------------------------------------------------------------
# Formatting helpers
# ---------------------------------------------------------------------------
def fmt(key: str, value) -> str:
    """Human readable metric value, e.g. '168 steps/min'."""
    if value is None:
        return "not measured"
    spec = METRICS.get(key, {})
    dec = spec.get("decimals", 1)
    return f"{value:.{dec}f} {spec.get('unit', '')}".strip()


def _delta_level(key: str, delta_abs: float, delta_pct: float) -> str:
    """Classify a change vs baseline as 'amber', 'red' or ''.

    Metric-specific absolute tolerances win when defined (see config.BASELINE);
    percentages are a fallback for any new metric added later.
    """
    absolute = config.BASELINE["absolute_deltas"].get(key)
    if absolute:
        if abs(delta_abs) >= absolute["red"]:
            return "red"
        if abs(delta_abs) >= absolute["amber"]:
            return "amber"
        return ""
    if delta_pct is not None:
        if abs(delta_pct) >= config.BASELINE["red_pct"]:
            return "red"
        if abs(delta_pct) >= config.BASELINE["amber_pct"]:
            return "amber"
    return ""


def _is_worse(key: str, delta: float) -> bool:
    """Is this signed change in the worrying direction?"""
    worse_high = METRICS.get(key, {}).get("worse_high")
    if worse_high is None:
        return abs(delta) > 0
    return delta > 0 if worse_high else delta < 0


# ---------------------------------------------------------------------------
# Baseline
# ---------------------------------------------------------------------------
def baseline_from_sessions(sessions: list[dict]) -> dict | None:
    """Build the athlete's personal baseline.

    Priority: sessions the coach marked as "good form". Otherwise the most
    recent sessions (oldest first). Both are averages, so one bad day cannot
    move the line much.
    """
    usable = [s for s in sessions if s.get("metrics")]
    if not usable:
        return None

    good = [s for s in usable if s.get("is_good_form")]
    if good:
        chosen = good[-config.BASELINE["max_sessions"]:]
        source = "coach-marked good form"
    else:
        if len(usable) < config.BASELINE["min_sessions"]:
            return None
        chosen = usable[-config.BASELINE["max_sessions"]:]
        source = f"last {len(chosen)} sessions"

    values = {}
    for key in config.METRIC_ORDER:
        nums = [s["metrics"].get(key) for s in chosen
                if isinstance(s["metrics"].get(key), (int, float))]
        values[key] = round(sum(nums) / len(nums), 4) if nums else None

    return {
        "values": values,
        "source": source,
        "n_sessions": len(chosen),
        "session_ids": [s["id"] for s in chosen],
        "last_date": chosen[-1].get("created_at", "")[:10],
    }


def compare_to_baseline(metrics: dict, baseline: dict | None) -> list[dict]:
    """Per-metric change vs the baseline, classified for the UI."""
    if not baseline:
        return []
    changes = []
    for key in config.METRIC_ORDER:
        current = metrics.get(key)
        base = baseline["values"].get(key)
        if current is None or base is None or base == 0:
            continue
        delta_abs = current - base
        delta_pct = delta_abs / abs(base) * 100
        level = _delta_level(key, delta_abs, delta_pct)
        worse = _is_worse(key, delta_abs)
        changes.append({
            "key": key,
            "label": METRICS[key]["short"],
            "unit": METRICS[key]["unit"],
            "baseline": round(base, 2),
            "current": round(current, 2),
            "delta_abs": round(delta_abs, 2),
            "delta_pct": round(delta_pct, 1),
            "direction": ("worse" if worse else "better") if level else "stable",
            "level": level,
            "decimals": METRICS[key]["decimals"],
        })
    return changes


# ---------------------------------------------------------------------------
# Per-session feedback (cues)
# ---------------------------------------------------------------------------
def _absolute_cues(metrics: dict) -> list[dict]:
    """Broad absolute watch-list rules, used before/alongside a baseline."""
    found = []
    a = config.ABSOLUTE
    m = metrics

    def add(name):
        cue = dict(config.CUES[name])
        cue["id"] = name
        found.append(cue)

    if m.get("overstride_ratio") is not None and \
            m["overstride_ratio"] > a["overstride_high"]:
        add("overstride")
    if m.get("knee_angle_deg") is not None and \
            m["knee_angle_deg"] < a["knee_angle_low_deg"]:
        add("knee_straight")
    if m.get("trunk_lean_deg") is not None:
        if m["trunk_lean_deg"] > a["trunk_lean_high_deg"]:
            add("trunk_high")
        elif m["trunk_lean_deg"] < a["trunk_lean_low_deg"]:
            add("trunk_back")
    if m.get("cadence_spm") is not None and \
            m["cadence_spm"] < a["cadence_low_spm"]:
        add("cadence_low")
    if (m.get("asymmetry_pct") is not None and
            m["asymmetry_pct"] > a["asymmetry_high_pct"]) or \
            (m.get("knee_asymmetry_deg") is not None and
             m["knee_asymmetry_deg"] > a["knee_asymmetry_high_deg"]):
        add("asymmetry")
    if m.get("vertical_oscillation_pct") is not None and \
            m["vertical_oscillation_pct"] > a["vertical_oscillation_high_pct"]:
        add("bounce_high")
    return found


def _baseline_cues(changes: list[dict]) -> list[dict]:
    """Cues raised by a change vs the athlete's own baseline."""
    found = []
    for change in changes:
        if not change["level"] or change["direction"] != "worse":
            continue
        key = change["key"]
        name = None
        if key == "overstride_ratio":
            name = "overstride"
        elif key == "knee_angle_deg":
            name = "knee_straight"
        elif key == "trunk_lean_deg":
            name = "trunk_high" if change["delta_abs"] > 0 else "trunk_back"
        elif key == "cadence_spm":
            name = "cadence_low"
        elif key in ("asymmetry_pct", "knee_asymmetry_deg"):
            name = "asymmetry"
        elif key == "vertical_oscillation_pct":
            name = "bounce_high"
        if not name:
            continue
        cue = dict(config.CUES[name])
        cue["id"] = name + "_baseline"
        value_str = f"{change['delta_abs']:+.{change['decimals']}f}".replace("+", "+")
        pct = change["delta_pct"]
        cue["text"] += (f" (changed {value_str} {change['unit']} vs this "
                        f"athlete's baseline, {pct:+.0f}%).")
        found.append(cue)
    return found


def session_feedback(metrics: dict, baseline: dict | None) -> dict:
    """Short summary + 2-3 coaching cues, plain English with Swahili."""
    changes = compare_to_baseline(metrics, baseline)

    cues = []
    seen = set()
    # Baseline drift first: that is the product's real signal.
    for cue in _baseline_cues(changes):
        base_name = cue["id"].replace("_baseline", "")
        if base_name not in seen:
            seen.add(base_name)
            cues.append(cue)
    for cue in _absolute_cues(metrics):
        if cue["id"] not in seen:
            seen.add(cue["id"])
            cues.append(cue)

    # Risk-level cues first so the coach sees them.
    order = {"risk": 0, "watch": 1, "info": 2}
    cues.sort(key=lambda c: order.get(c["level"], 3))
    cues = cues[:3]

    if not cues:
        fallback = dict(config.CUES["good"])
        fallback["id"] = "good"
        cues = [fallback]
        if not baseline:
            fallback = dict(config.CUES["no_baseline"])
            fallback["id"] = "no_baseline"
            cues = [fallback]

    # ---- summary ----
    bits = []
    for key in ("cadence_spm", "knee_angle_deg", "overstride_ratio",
                "asymmetry_pct"):
        if metrics.get(key) is not None:
            bits.append(f"{METRICS[key]['short'].lower()} {fmt(key, metrics[key])}")
    head = "Measured " + ", ".join(bits) + "." if bits else \
        "Metrics were limited in this clip."

    if baseline:
        worse = [c for c in changes
                 if c["level"] and c["direction"] == "worse"]
        if worse:
            worse.sort(key=lambda c: abs(c["delta_pct"]), reverse=True)
            top = worse[0]
            head += (f" Compared with this athlete's baseline "
                     f"({baseline['source']}), {top['label'].lower()} has "
                     f"moved {top['delta_pct']:+.0f}% - possible risk, coach "
                     f"should check.")
        else:
            head += (" No meaningful change from this athlete's baseline - "
                     "form looks steady.")
    else:
        head += (" This is the first measured session, so it becomes the "
                 "starting point for comparison.")

    risks = [c for c in cues if c["level"] in ("risk", "watch")]
    if risks:
        head += " Suggested check: " + risks[0]["text"].split(" - ")[0].rstrip(".")

    return {
        "summary": head,
        "cues": cues,
        "changes": changes,
        "baseline": baseline,
    }


# ---------------------------------------------------------------------------
# Training log helpers
# ---------------------------------------------------------------------------
def weekly_load(logs: list[dict], today: date | None = None) -> dict:
    """Kilometres per 7-day block for the last 4 weeks + jump percentage."""
    today = today or date.today()
    weeks = []
    for w in range(4):
        start = today - timedelta(days=7 * (w + 1) - 1)
        end = today - timedelta(days=7 * w)
        km = sum(float(l["distance_km"] or 0) for l in logs
                 if l.get("distance_km") and start.isoformat() <= l["date"]
                 <= end.isoformat())
        weeks.append({"start": start.isoformat(), "end": end.isoformat(),
                      "km": round(km, 1)})
    weeks.reverse()  # oldest first
    this_week = weeks[-1]["km"]
    previous = [w["km"] for w in weeks[:-1] if w["km"] > 0]
    prev_avg = sum(previous) / len(previous) if previous else 0
    jump = ((this_week - prev_avg) / prev_avg * 100) if prev_avg > 0 else 0
    return {"weeks": weeks, "this_week_km": this_week,
            "previous_avg_km": round(prev_avg, 1), "jump_pct": round(jump, 1)}


# ---------------------------------------------------------------------------
# Dashboard traffic light
# ---------------------------------------------------------------------------
def _metric_weight(key: str) -> float:
    weights = config.STATUS.get("weights", {})
    return float(weights.get(key, 1.0))


def athlete_status(sessions: list[dict], logs: list[dict],
                   today: date | None = None) -> dict:
    """Compute the traffic light for one athlete.

    sessions: newest last (each with 'metrics' dict and 'created_at')
    logs:     training logs newest last (dicts with date, distance_km, effort,
              sleep_hours, pain, pain_location, mood)

    Returns status, a one-line reason, and the numbers behind it so the UI can
    show its work (judges always ask "how does it decide?").
    """
    today = today or date.today()
    result = {
        "status": "UNKNOWN",
        "reason": "No sessions yet - film the first run to set a baseline.",
        "form_points": 0.0,
        "log_points": 0.0,
        "contributors": [],
        "latest_session_id": None,
        "baseline_source": None,
    }
    if not sessions:
        return result

    latest = sessions[-1]
    result["latest_session_id"] = latest["id"]
    baseline = baseline_from_sessions(sessions[:-1])
    metrics = latest.get("metrics") or {}
    changes = compare_to_baseline(metrics, baseline)
    result["baseline_source"] = baseline["source"] if baseline else None

    form_points = 0.0
    contributors = []
    for change in changes:
        if not change["level"] or change["direction"] != "worse":
            continue
        weight = _metric_weight(change["key"])
        points = config.STATUS["points"][change["level"]] * weight
        form_points += points
        contributors.append({
            "text": f"{change['label']} {change['delta_abs']:+.{change['decimals']}f} "
                    f"{change['unit']} ({change['delta_pct']:+.0f}%) vs baseline",
            "points": round(points, 1),
            "key": change["key"],
            "source": "form",
        })

    # Absolute watch-list items also count a little, so a bad first session
    # is not silently green. A metric already flagged as drifting is not
    # counted twice.
    cue_metrics = {
        "overstride": ["overstride_ratio"],
        "knee_straight": ["knee_angle_deg"],
        "trunk_high": ["trunk_lean_deg"],
        "trunk_back": ["trunk_lean_deg"],
        "cadence_low": ["cadence_spm"],
        "asymmetry": ["asymmetry_pct", "knee_asymmetry_deg"],
        "bounce_high": ["vertical_oscillation_pct"],
    }
    flagged = {c["key"] for c in changes
               if c["level"] and c["direction"] == "worse"}
    seen = set()
    for cue in _absolute_cues(metrics):
        name = cue["id"]
        if name in seen:
            continue
        if any(k in flagged for k in cue_metrics.get(name, [])):
            continue
        seen.add(name)
        weight = {"overstride": 1.0, "asymmetry": 1.5,
                  "knee_straight": 1.0}.get(name, 0.5)
        points = config.STATUS["points"]["amber"] * weight
        form_points += points
        contributors.append({"text": "Watch-list: " + cue["text"].split(" - ")[0],
                             "points": round(points, 1), "key": None,
                             "source": "form"})

    # ---- training log ----
    log_points = 0.0
    recent_logs = [l for l in logs
                   if l["date"] >= (today - timedelta(days=7)).isoformat()]
    pain_logs = [l for l in recent_logs if l.get("pain")]
    if pain_logs:
        log_points += config.STATUS["log_points"]["pain"]
        area = pain_logs[-1].get("pain_location") or "not stated"
        contributors.append({
            "text": f"pain reported ({area}) on {pain_logs[-1]['date']}",
            "points": config.STATUS["log_points"]["pain"], "source": "log"})

    sleep_nums = [l["sleep_hours"] for l in recent_logs
                  if l.get("sleep_hours") is not None]
    if sleep_nums:
        avg_sleep = sum(sleep_nums) / len(sleep_nums)
        if avg_sleep < config.STATUS["log_points"]["sleep_low_hours"]:
            pts = config.STATUS["log_points"]["sleep_low_points"]
            log_points += pts
            contributors.append({
                "text": f"sleep averaging {avg_sleep:.1f}h this week",
                "points": pts, "source": "log"})

    effort_nums = [l["effort"] for l in recent_logs if l.get("effort")]
    if effort_nums and form_points > 0:
        avg_effort = sum(effort_nums) / len(effort_nums)
        if avg_effort >= config.STATUS["log_points"]["effort_high"]:
            pts = config.STATUS["log_points"]["effort_high_points"]
            log_points += pts
            contributors.append({
                "text": f"high effort ({avg_effort:.0f}/10) while form drifts",
                "points": pts, "source": "log"})

    load = weekly_load(logs, today)
    if load["jump_pct"] >= config.STATUS["log_points"]["load_jump_pct"]:
        pts = config.STATUS["log_points"]["load_jump_points"]
        log_points += pts
        contributors.append({
            "text": f"weekly load up {load['jump_pct']:.0f}% "
                    f"({load['this_week_km']} km vs "
                    f"{load['previous_avg_km']} km average)",
            "points": pts, "source": "log"})

    score = form_points + log_points
    # Highest points first; ties follow the canonical metric order so the
    # headline is stable and the main gait signals lead.
    contributors = sorted(
        contributors,
        key=lambda c: (-c["points"],
                       config.METRIC_ORDER.index(c["key"])
                       if c.get("key") in config.METRIC_ORDER else 99))
    result.update({
        "form_points": round(form_points, 1),
        "log_points": round(log_points, 1),
        "score": round(score, 1),
        "contributors": contributors,
        "load": load,
    })

    pain_red = (config.STATUS["pain_with_form_drift_is_red"] and pain_logs
                and form_points > 0)
    if score >= config.STATUS["red_score"] or pain_red:
        result["status"] = "RED"
    elif score >= config.STATUS["amber_score"]:
        result["status"] = "AMBER"
    elif baseline:
        result["status"] = "GREEN"
    else:
        result["status"] = "GREEN"
        result["reason"] = ("Baseline recorded. Keep filming weekly to spot "
                            "changes.")

    if contributors:
        top = contributors[:2]
        result["reason"] = "; ".join(c["text"] for c in top)
        if pain_logs and pain_red and not any(
                "pain" in c["text"] for c in top):
            result["reason"] += f"; pain reported ({pain_logs[-1].get('pain_location') or 'area not stated'})"
        result["reason"] = result["reason"][0].upper() + result["reason"][1:] + \
            " - coach should check."
    elif result["status"] == "GREEN":
        result["reason"] = ("Form stable vs this athlete's baseline; training "
                            "log looks normal.")

    result["reason"] = result["reason"].replace("..", ".")
    return result
