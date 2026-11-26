"""
1:159 Elite - single config file for all tunable thresholds.

Every number the coaching logic uses lives here so the team can tune the
system live at the hackathon without touching code.

Wording rule: we flag "possible risk - coach should check".
We never say "injury", "diagnosis" or "will get hurt".
"""

# ---------------------------------------------------------------------------
# Display
# ---------------------------------------------------------------------------
APP_NAME = "1:159 Elite"  # shown in the UI
SLUG = "elite159"         # used for folders / urls (colons break paths)

# ---------------------------------------------------------------------------
# Video analysis
# ---------------------------------------------------------------------------
ANALYSIS = {
    # Frames are resized so the height is at most this (720p friendly).
    "max_height": 720,
    # Analyse every Nth frame. 2 keeps cadence accurate (timestamps are real)
    # and roughly halves the wait on a modest laptop. Set to 1 for maximum
    # temporal detail on a fast machine.
    "frame_stride": 2,
    # MediaPipe model complexity: 0 = lite/fast, 1 = full/accurate, 2 = heavy.
    # 0 is the default because a 10 s clip must finish while the coach waits.
    "model_complexity": 0,
    # Hard cap so a long clip can never hang the demo.
    "max_frames": 900,
    # Minimum MediaPipe visibility for a landmark to be trusted.
    "min_visibility": 0.5,
    # Fraction of frames that must contain a fully visible body.
    "min_valid_frame_ratio": 0.55,
    # Landmark smoothing window (frames). Side-view gait is noisy.
    "smooth_window": 5,
}

# How to re-film when analysis fails - shown to the coach on error.
REFILM_TIPS = [
    "Film side-on (90 degrees to the runner), not from the front or back.",
    "Keep the whole body in frame - head to feet, for the whole clip.",
    "Hold the phone at hip height, about 3-4 m away, and keep it steady.",
    "Film 5-20 seconds of steady running (about 8-12 strides).",
    "Avoid people walking between the camera and the athlete.",
]
REFILM_TIPS_SW = [
    "Piga video kwa pembeni (digrii 90), si mbele wala nyuma.",
    "Hakikisha mwili wote unaonekana - kichwa hadi miguu.",
    "Shika simu kwa urefu wa kiuno, mita 3-4 mbali, na usishtue.",
    "Piga sekunde 5-20 za kukimbia kwa utulivu (hatua 8-12).",
    "Epuka watu wanaopita kati ya kamera na mwanariadha.",
]

# ---------------------------------------------------------------------------
# Metric definitions
# key -> label / unit / which direction is worrying
# "worse_high": True  -> values going UP are the concern
# "worse_high": False -> values going DOWN are the concern
# ---------------------------------------------------------------------------
METRICS = {
    "cadence_spm": {
        "label": "Cadence",
        "unit": "steps/min",
        "short": "Cadence",
        "worse_high": None,  # both very high and very low matter; handled below
        "decimals": 0,
    },
    "knee_angle_deg": {
        "label": "Knee angle at foot strike",
        "unit": "deg",
        "short": "Knee angle",
        "worse_high": False,  # straighter leg at strike = more loading
        "decimals": 0,
    },
    "trunk_lean_deg": {
        "label": "Trunk forward lean",
        "unit": "deg",
        "short": "Trunk lean",
        "worse_high": True,
        "decimals": 1,
    },
    "overstride_ratio": {
        "label": "Overstriding (foot ahead of hip / leg length)",
        "unit": "x leg length",
        "short": "Overstride",
        "worse_high": True,
        "decimals": 2,
    },
    "asymmetry_pct": {
        "label": "Left-right step timing asymmetry",
        "unit": "%",
        "short": "Asymmetry",
        "worse_high": True,
        "decimals": 1,
    },
    "knee_asymmetry_deg": {
        "label": "Left-right knee angle difference",
        "unit": "deg",
        "short": "Knee L/R diff",
        "worse_high": True,
        "decimals": 1,
    },
    "vertical_oscillation_pct": {
        "label": "Vertical oscillation (of body height)",
        "unit": "%",
        "short": "Bounce",
        "worse_high": True,
        "decimals": 1,
    },
}

# Order used in charts and tables.
METRIC_ORDER = [
    "cadence_spm",
    "knee_angle_deg",
    "trunk_lean_deg",
    "overstride_ratio",
    "asymmetry_pct",
    "knee_asymmetry_deg",
    "vertical_oscillation_pct",
]

# ---------------------------------------------------------------------------
# Absolute "watch list" thresholds (used when the athlete has no baseline yet).
# These are broad ranges, not targets: Kenyan runners vary a lot in style.
# ---------------------------------------------------------------------------
ABSOLUTE = {
    "cadence_low_spm": 160,          # below this, possible heavy landing
    "knee_angle_low_deg": 150,       # leg too straight at strike
    "trunk_lean_high_deg": 14,       # upper body leaning too far forward
    "trunk_lean_low_deg": 1,         # leaning backwards
    "overstride_high": 0.25,         # foot landing well ahead of the hip
    "asymmetry_high_pct": 8,
    "knee_asymmetry_high_deg": 8,
    "vertical_oscillation_high_pct": 9,
}

# ---------------------------------------------------------------------------
# Baseline comparison
# How much a metric must move away from the athlete's own baseline before we
# call it out. Percent change for most metrics, absolute for angles.
# ---------------------------------------------------------------------------
BASELINE = {
    "max_sessions": 6,        # how many previous sessions form the baseline
    "amber_pct": 6,           # fallback if a metric has no absolute tolerance
    "red_pct": 12,
    "min_sessions": 2,        # need at least this many to show a comparison
    # Meaningful-change tolerances, per metric, in the metric's own unit.
    # We gate on these rather than on percentages: a 2 degree trunk-lean
    # wobble is 30% of a small baseline but is still just noise, while a
    # 0.09 change in overstride ratio is a real gait change.
    "absolute_deltas": {
        "cadence_spm": {"amber": 4, "red": 8},
        "knee_angle_deg": {"amber": 4, "red": 8},
        "trunk_lean_deg": {"amber": 2, "red": 5},
        "overstride_ratio": {"amber": 0.04, "red": 0.09},
        "asymmetry_pct": {"amber": 2.5, "red": 5},
        "knee_asymmetry_deg": {"amber": 3, "red": 6},
        "vertical_oscillation_pct": {"amber": 0.8, "red": 2},
    },
}

# ---------------------------------------------------------------------------
# Traffic light weights
# "form_points" come from how far the session has drifted from baseline.
# ---------------------------------------------------------------------------
STATUS = {
    "amber_score": 2,
    "red_score": 4,
    # Some metrics matter more for injury risk than others.
    "weights": {
        "overstride_ratio": 1.5,
        "asymmetry_pct": 1.5,
        "knee_asymmetry_deg": 1.5,
        "knee_angle_deg": 1.0,
        "trunk_lean_deg": 1.0,
        "cadence_spm": 0.5,
        "vertical_oscillation_pct": 0.5,
    },
    # Points per metric level.
    "points": {"amber": 1, "red": 2},
    # Extra points from the daily training log.
    "log_points": {
        "pain": 3,             # any reported pain
        "sleep_low_hours": 6,  # sleep strictly below this
        "sleep_low_points": 1,
        "effort_high": 8,      # effort at/above this, while form is drifting
        "effort_high_points": 1,
        "load_jump_pct": 30,   # this week's km vs previous 3-week average
        "load_jump_points": 1,
    },
    # Pain + any form drift is already a red flag for the coach.
    "pain_with_form_drift_is_red": True,
}

# ---------------------------------------------------------------------------
# Coaching cues: rule-based, plain English + Swahili key tip.
# level: "info" | "watch" | "risk"
# ---------------------------------------------------------------------------
CUES = {
    "overstride": {
        "text": "Foot is landing ahead of the hip - possible overstriding. "
                "Coach should check landing position.",
        "sw": "Mguu unatua mbele ya kiuno - huenda anakanyaga kwa nguvu. "
              "Kocha achunguze mahali pa kutua.",
        "level": "risk",
    },
    "knee_straight": {
        "text": "Knee is quite straight when the foot lands - higher loading "
                "through the leg. Coach should check.",
        "sw": "Goti linakuwa wima mno wakati mguu unatua - mzigo mkubwa "
              "kwenye mguu. Kocha achunguze.",
        "level": "watch",
    },
    "trunk_high": {
        "text": "Upper body is leaning far forward - may be fatigue or "
                "reaching. Coach should check.",
        "sw": "Mwili unainama sana mbele - huenda ni uchovu. Kocha achunguze.",
        "level": "watch",
    },
    "trunk_back": {
        "text": "Torso looks upright or slightly back - check posture as the "
                "run gets harder.",
        "sw": "Mwili umesimama au umeinama nyuma kidogo - kocha achunguze "
              "mkao.",
        "level": "info",
    },
    "cadence_low": {
        "text": "Cadence is on the low side - longer, heavier steps. "
                "Coach should check.",
        "sw": "Hatua ni chache - hatua ndefu na nzito. Kocha achunguze.",
        "level": "watch",
    },
    "asymmetry": {
        "text": "Left and right sides are moving differently - possible "
                "compensation. Coach should check.",
        "sw": "Kushoto na kulia zinatofautiana - huenda analia kwa upande "
              "mmoja. Kocha achunguze.",
        "level": "risk",
    },
    "bounce_high": {
        "text": "Lots of vertical bounce - energy going up instead of "
                "forward. Coach should check.",
        "sw": "Anaruka juu sana - nguvu inapotea badala ya kwenda mbele. "
              "Kocha achunguze.",
        "level": "watch",
    },
    "good": {
        "text": "Form looks steady and close to this athlete's own baseline. "
                "Keep monitoring.",
        "sw": "Mkao ni mzuri na unafanana na kawaida yake. Endelea kufuatilia.",
        "level": "info",
    },
    "no_baseline": {
        "text": "First session recorded - this becomes the starting point for "
                "comparison.",
        "sw": "Hii ni kikao cha kwanza - itakuwa kipimo cha kulinganisha.",
        "level": "info",
    },
}

# ---------------------------------------------------------------------------
# Training log options (used by the API and the UI)
# ---------------------------------------------------------------------------
SESSION_TYPES = ["easy", "tempo", "intervals", "long run", "rest"]
PAIN_AREAS = ["none", "knee", "shin", "achilles", "calf", "foot", "hip",
              "hamstring", "lower back", "other"]

# ---------------------------------------------------------------------------
# Status colours / wording used everywhere
# ---------------------------------------------------------------------------
STATUS_COLORS = {
    "GREEN": "#1f9d55",
    "AMBER": "#e0a800",
    "RED": "#d64545",
    "UNKNOWN": "#8a8a8a",
}
