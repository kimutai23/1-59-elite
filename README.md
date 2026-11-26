# 1:159 Elite

**An AI training assistant for Kenyan distance-running coaches.**

A coach manages 30–60 athletes and cannot watch everyone's form. 1:159 Elite
lets the coach film a runner on a phone, analyses the clip on a laptop, compares
it with **that athlete's own earlier sessions**, adds a simple daily training
log, and flags runners whose form or wellbeing is drifting — so the coach can
check on them *before* an injury.

> **Coach-in-the-loop.** The AI flags and explains; the coach decides. The
> system never diagnoses and never says "injury". It says *possible risk —
> coach should check*.

Built for TRAILHack, EldoHub, Eldoret, Kenya.

---

## What is in the box

| Feature | Status |
|---|---|
| Athlete management (name, age, gender, event, training group) | ✅ |
| Video upload + MediaPipe pose analysis, annotated output video | ✅ |
| 7 gait metrics (cadence, knee angle, trunk lean, overstride, asymmetry, knee L/R diff, bounce) | ✅ |
| Plain-language summary + 2–3 coaching cues, English + Swahili | ✅ |
| Personal baseline comparison (coach-marked good form or recent average) | ✅ |
| Coach dashboard with GREEN / AMBER / RED, reasons, RED first | ✅ |
| Daily training log (distance, type, effort, sleep, pain, mood) | ✅ |
| Weekly load chart + sharp-load-jump warning | ✅ |
| Progress charts per metric with the baseline line | ✅ |
| Side-by-side baseline vs latest video | ✅ |
| Seed data: 8 athletes, 4 weeks of logs and sessions | ✅ |
| USSD/SMS, on-device ML, risk model, counselling, voice notes | 📄 see `ROADMAP.md` |

Everything runs **locally on a laptop**. No paid API, no cloud, no API keys.
Chart.js is vendored in `studio/public/vendor/`, so the UI works without internet.

One system: the coach dashboard and the **Analysis Studio** (live in-browser
pose HUD) are a single web app, served by one backend with one command.

---

## Project structure

```
elite159/
├─ analysis/                 # all the sports-science logic, no web code
│  ├─ config.py              # ★ EVERY threshold lives here — tune the demo live
│  ├─ metrics.py             # pose landmarks -> gait metrics (pure geometry)
│  ├─ pipeline.py            # video -> landmarks -> metrics -> annotated video
│  ├─ assess.py              # baseline comparison, cues, traffic-light status
│  └─ cli.py                 # standalone analysis script (stage 1)
├─ backend/
│  ├─ db.py                  # SQLite (stdlib sqlite3, no ORM)
│  ├─ main.py                # FastAPI app + REST endpoints
│  └─ seed.py                # 8 fictional Kenyan athletes + 4 weeks of data
├─ data/
│  ├─ elite159.db            # SQLite database (created on first run)
│  ├─ uploads/               # uploaded clips
│  ├─ outputs/               # annotated analysis videos
│  └─ sample.mp4             # test clip (free Pexels stock footage, side view)
├─ studio/                   # THE web app (React + Vite, + Electron desktop build)
│  ├─ src/Shell.jsx          # top bar, footer, hash router: dashboard views vs #/studio
│  ├─ src/dashboard/         # coach dashboard, athlete pages, log, progress, compare
│  ├─ src/App.jsx            # Analysis Studio: live pose HUD, runner pick, trials vs best run
│  ├─ src/components/        # coach assessment, technical report, race clock, telemetry, TV HUD
│  ├─ src/utils/engine/      # JS port of analysis/ (same thresholds + Swahili cues) + API sync
│  ├─ src/styles/            # base.css (brand system) + dashboard.css; studio in src/styles.css
│  ├─ public/                # logo, favicon, vendored Chart.js
│  ├─ electron/main.cjs      # desktop wrapper (npm run build:desktop)
│  └─ dist/                  # build output, served by the backend at / (gitignored)
├─ run.py                    # single command: builds the web app if needed, starts everything
├─ requirements.txt
├─ README.md
└─ ROADMAP.md
```

---

## Setup (one time)

Requires **Python 3.10–3.12**.

```bash
cd elite159
python -m venv .venv
# Windows (Git Bash):
source .venv/Scripts/activate
# macOS / Linux:
# source .venv/bin/activate

python -m pip install -r requirements.txt
```

`mediapipe` is pinned to `0.10.x` because the analysis uses the classic
`solutions.pose` API. The code also has a fallback for the newer Tasks API if a
`pose_landmarker_full.task` model is dropped into `analysis/`.

`av` (PyAV) does the annotated-video encoding. Without it the code falls back
to OpenCV, which on some Windows builds encodes WebM/VP8 at about one frame per
second — workable, but slow.

## Start it with a double-click

| System | Double-click | Notes |
|---|---|---|
| Windows | `Start 1-159 Elite.bat` | run `Create Desktop Shortcut.bat` once for a desktop + Start-menu icon |
| macOS | `start.command` | first time: right-click → Open (Gatekeeper) |
| Linux | `start.sh` | or run `./start.sh` in a terminal |

The launcher finds Python, installs the packages on the first run, builds the
web app if needed (Node.js 18+), starts the server and opens the browser. Keep
its window open while you use the app; close it to stop. Double-clicking again
while it is running just opens the browser. Extra flags are passed through,
e.g. `start.sh --host 0.0.0.0`.

## Run the demo (one command)

```bash
python run.py
```

That seeds the demo database if it is empty, then starts the app at
**http://127.0.0.1:8000**.

Useful flags:

```bash
python run.py --seed                  # wipe and reseed the demo data
python run.py --host 0.0.0.0          # open it on a phone on the same wifi
python run.py --port 8080
```

To reseed manually at any time:

```bash
python -m backend.seed          # fresh demo data
python -m backend.seed --keep   # add demo data on top of existing rows
```

### One app, two halves

| Page | URL | What it does |
|---|---|---|
| Coach dashboard | `/#/` | squad traffic light, athlete pages, server-side clip analysis, training log, progress, compare |
| Analysis Studio | `/#/studio` | live pose HUD on a clip, click-to-pick a runner, best run vs trial, technical report + CSV, race clock, joint-angle chart, TV / LED second screen |

Both use the same look, the same GREEN / AMBER / RED engine and the same
athletes. "Open in Analysis Studio" on an athlete page opens the studio for that
athlete; studio trials are mirrored to the backend and show up on the dashboard.

`python run.py` builds the web app the first time (needs **Node.js 18+**). After
you change anything in `studio/`, rebuild with `python run.py --build`.

For front-end development with hot reload (inside `studio/`):

```bash
npm run dev:all       # backend (run.py on :8000) + Vite; /api and /media are proxied
npm test              # pure-logic self test
npm run build:desktop # Windows installer in studio/release/ (Electron)
```

The desktop build loads from `file://` and talks to the backend at
`http://127.0.0.1:8000` (override with `VITE_API_BASE`). The studio still works
with the backend off: trials are kept on the device. See `studio/.env.example`
for offline pose-model and SciChart options.

### What you should see on first load

Eight athletes, sorted RED first:

| Athlete | Event | Expected |
|---|---|---|
| Brian Kiptoo | 5000m | **RED** — overstriding + asymmetry rising, effort up, sleep down, shin pain, load jump |
| Grace Cherono | Marathon | **RED** — knee pain + form drift + poor sleep |
| Daniel Kipruto | Marathon | **AMBER** — trunk lean drifting, sleep down |
| Victor Kemboi | 10000m | **AMBER** — asymmetry rising, weekly load up ~40% |
| Faith Chepngetich | 1500m | GREEN |
| Mercy Jelagat | 3000m SC | GREEN |
| Sharon Chebet | 5000m | GREEN |
| Eliud Kiprop | Marathon | GREEN (new athlete, 2 sessions) |

**Pitch story:** open **Brian Kiptoo** → *Progress* tab → overstride and
asymmetry climbing over four weeks → *Training log* → effort rising, sleep
falling, shin pain, weekly load up → *Why this flag?* shows the exact points.
Same athlete, same camera set-up, nothing else changed.

---

## Stage 1 — test the analysis on its own

The video pipeline works without the web app:

```bash
python -m analysis.cli data/sample.mp4
```

Output: every metric with its unit, the pose-quality report, the analysis time
and the annotated video path. Add `--json out.json` to dump the raw result,
or `--no-video` to skip the overlay render.

This is the command to use when tuning `analysis/config.py`.

## Stage 2 — API smoke test

```bash
python run.py &
curl -s http://127.0.0.1:8000/api/health
curl -s http://127.0.0.1:8000/api/dashboard | head -c 600
curl -s -F "file=@data/sample.mp4" http://127.0.0.1:8000/api/athletes/1/sessions
```

The last call uploads and analyses a clip for athlete 1 and returns the
session, the feedback and the athlete's new dashboard status.

## Stage 3 — the dashboard

Open <http://127.0.0.1:8000> in Chrome (or on a phone via `--host 0.0.0.0`).

---

## How to film a good clip

1. **Side-on.** Stand 90° to the runner's path — not in front, not behind.
2. **Whole body in frame**, head to feet, for the whole clip.
3. **Phone at hip height**, 3–4 m away, held steady (or on a tripod/bottle).
4. **5–20 seconds** of steady running, about 8–12 strides.
5. **Same set-up every time.** Metrics are only comparable within the same
   camera angle and distance — that is what makes the personal baseline work.
6. Keep other people out of the shot; the pipeline tracks the most prominent
   runner.

If the analysis refuses the clip, the UI shows these same tips in English and
Swahili, plus the pose-confidence percentage.

---

## The metrics and their limitations

All metrics are **2D geometry on MediaPipe pose landmarks**, computed in
`analysis/metrics.py`. There is no trained model in this MVP — MediaPipe finds
joints, the maths does the rest. Numbers are most useful **relative to the same
athlete's earlier clips**.

| Metric | How it is computed | Honest limitations |
|---|---|---|
| **Cadence** (steps/min) | Foot strikes from ankle vertical-motion peaks; steps / clip duration × 60 | Needs ≥2 strikes; a 5 s clip is noisy. Walking/jogging below ~140 spm is outside the sanity range. |
| **Knee angle at foot strike** | Hip–knee–ankle angle at the frame the foot is lowest | Foot-strike frame is approximate (ankle lowest ≠ first contact). Pays no attention to heel vs midfoot. |
| **Trunk forward lean** | Angle of shoulder→hip line from vertical, toward running direction | Uses the camera's vertical, so a tilted phone adds error. Take the median over the clip to reduce it. |
| **Overstriding** | Horizontal ankle↔hip distance at strike ÷ hip↔ankle leg length | Normalising by leg length is a proxy; a runner with a bent knee at strike looks shorter-legged. |
| **L/R step timing asymmetry** | Difference in median step interval between feet | On a pure side view the far leg is partly hidden. Needs both feet visible. Also raised by a curved or diagonal path. |
| **L/R knee angle difference** | Knee angle at each side's own strikes | Same far-side problem; treat as a watch flag, not a measurement. |
| **Vertical oscillation** | Hip vertical range (5–95th percentile) ÷ estimated standing height (shoulder–ankle ÷ 0.82) | Height is estimated, not measured. Camera bounce inflates this. |

Additional caveats:

- Same camera angle, height and distance are required for session-to-session
  comparison.
- A phone that pans or zooms changes the numbers.
- Overlapping runners, loose clothing or dark evenings reduce pose confidence.
- **This is a screening aid, not a medical device.** It raises
  "possible risk — coach should check". It does not diagnose, predict or treat
  injury, and it does not replace a coach or a clinician.

## How the traffic light decides

Implemented in `analysis/assess.py`, thresholds in `analysis/config.py`.

1. **Baseline** = average of sessions the coach marked **good form**; if none,
   the athlete's last up-to-6 sessions (needs ≥2).
2. Each metric is compared with the baseline. A move of **≥6 %** (or the
   per-metric absolute tolerance for angles/cadence) is *amber*; **≥12 %** is
   *red*. Larger weights are given to overstriding and asymmetry.
3. The **training log** adds points: pain (+3), average sleep < 6 h (+1), high
   effort while form drifts (+1), weekly load jump ≥ 30 % (+1).
4. **RED** at score ≥ 4, or any pain combined with any form drift.
   **AMBER** at score ≥ 2. Otherwise **GREEN**.
5. The dashboard shows the one-line reason, and *Why this flag?* lists every
   contributor with its points.

Tune any of this live in `analysis/config.py` — the file is deliberately one
flat set of dictionaries so the team can explain it to judges.

## API reference

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | liveness |
| GET | `/api/config` | thresholds, options, film tips (used by the UI) |
| GET | `/api/dashboard` | all athletes + status, sorted RED first |
| GET | `/api/athletes` | list athletes |
| POST | `/api/athletes` | add athlete (JSON) |
| GET | `/api/athletes/{id}` | athlete + sessions (with per-session deltas) + logs + status |
| POST | `/api/athletes/{id}/sessions` | upload + analyse a clip (multipart `file`, optional `session_date`) |
| POST | `/api/athletes/{id}/logs` | add/update a daily training log |
| POST | `/api/sessions/{id}/good-form` | mark/unmark a baseline session |
| GET | `/api/athletes/{id}/compare?left=&right=` | two sessions for side-by-side playback |

Annotated videos are served from `/media/outputs/…`, originals from
`/media/uploads/…`.

## Analysing a live clip at the event

1. Film 10–15 s side-on with the phone.
2. Open the athlete (or add a new one), **Sessions** tab, choose the file, tap
   **Analyse video**.
3. Analysis of a 10 s clip typically takes **1–2 minutes** on a modest laptop
   (pose inference is the bottleneck; a 20 s clip takes roughly twice as long).
   The UI shows an "Analysing…" state and keeps the page open.
4. The annotated H.264 clip plays inline with the skeleton overlay and the
   session readouts, then the summary, cues and change-vs-baseline appear.

If the wait is too long for your demo machine, set
`ANALYSIS["frame_stride"] = 3` and/or `max_height = 540` in
`analysis/config.py` (faster, slightly coarser foot-strike timing).

Classroom tip: analyse the clip **before** the pitch and have the athlete page
open, so a slow laptop cannot ruin the timing.

## Demo script (3 minutes)

1. **Dashboard** — "8 athletes, 1 coach. RED first." Read Brian's reason line.
2. **Brian → Progress** — overstriding 0.18 → 0.34, asymmetry 4 % → 11 %.
3. **Brian → Training log** — effort up, sleep down, shin pain, load up 40 %.
4. **Why this flag?** — show the transparent points.
5. **Upload a live clip** — skeleton overlay + cues in English and Swahili.
6. **Compare** — baseline vs latest side by side.
7. **Roadmap** — USSD for athletes without smartphones, on-device analysis,
   longitudinal risk model.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `ModuleNotFoundError: mediapipe` | `python -m pip install -r requirements.txt` inside the venv |
| Analysis fails, "only X% of the clip had a fully visible runner" | Re-film side-on, whole body, steadier camera |
| Annotated video will not play | It is H.264 MP4 and plays in any modern browser; the original clip is linked too. If PyAV is missing, the OpenCV fallback may produce a WebM only Chrome/Edge/Firefox can open |
| Dashboard is empty | `python -m backend.seed` |
| Port in use | `python run.py --port 8010` |
| Slow analysis | set `ANALYSIS["frame_stride"]` to 3 or `model_complexity` stays 0; lower `max_height` to 540 helps a little |

## Design principles (for the judges)

1. **Coach-in-the-loop** — the AI flags and explains, the coach decides.
2. **Injury risk over speed** — the value is form/fatigue trends across sessions.
3. **Personal baseline** — no single "ideal" runner; Kenyan styles vary.
4. **Careful wording** — "possible risk — coach should check", never "predicts injury".
5. **Low-end friendly** — 720p cap, small uploads, mobile-first UI, no CDN.
6. **Plain language** — simple English, with Swahili key tips.

## Team

Built at TRAILHack, EldoHub, Eldoret, Kenya. Display name **1:159 Elite**;
package/folder slug `elite159`.
