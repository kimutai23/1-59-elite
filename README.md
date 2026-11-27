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

## Quick start

**Windows:** double-click **`Start 1-159 Elite.bat`**. The first time, also
double-click `Create Desktop Shortcut.bat` to get a **1-159 Elite** icon on the
desktop and in the Start menu.

**macOS:** double-click `start.command` (first time: right-click → Open).
**Linux:** run `./start.sh`.

The launcher picks a supported Python, installs the packages on the first run,
builds the web app if needed, starts the server and opens
**http://127.0.0.1:8000** in the browser. Keep its window open while you use the
app; close it to stop. Clicking again while it runs just opens the browser.

Needs **Python 3.10–3.12** and, for the first build only, **Node.js 18+**.

Prefer a terminal? `python run.py` does the same thing (see
[Running it](#running-it)).

---

## What is in the box

One web app with two halves, served by one Python backend:

| Page | Address | For |
|---|---|---|
| **Coach dashboard** | `/#/` | the whole squad at a glance, athlete history, training logs |
| **Analysis Studio** | `/#/studio` | live, frame-by-frame look at one runner on video |

| Feature | Where | Status |
|---|---|---|
| Athlete management (name, age, gender, event, training group) | Dashboard | ✅ |
| Clip upload + MediaPipe pose analysis on the laptop, annotated output video | Dashboard | ✅ |
| 7 gait metrics (cadence, knee angle, trunk lean, overstride, asymmetry, knee L/R diff, bounce) | Dashboard | ✅ |
| Plain-language summary + 2–3 coaching cues, English + Swahili | Both | ✅ |
| Personal baseline (coach-marked good form, or recent average) | Both | ✅ |
| GREEN / AMBER / RED squad view, RED first, with *Why this flag?* | Dashboard | ✅ |
| Daily training log (distance, type, effort, sleep, pain, mood) + weekly load chart | Dashboard | ✅ |
| Progress chart per metric with the baseline line; side-by-side video compare | Dashboard | ✅ |
| Live skeleton HUD on any clip, click to pick one runner in a crowded shot | Studio | ✅ |
| Auto re-lock after broadcast camera cuts, far-range zoom for distant runners | Studio | ✅ |
| Best run vs trial: live "% of best run" while the trial plays | Studio | ✅ |
| Technical report (every frame, data-strength per value) + CSV export | Studio | ✅ |
| Race clock: mark gun / lap lines for real pace and speed | Studio | ✅ |
| Joint-angle telemetry chart (click to seek), frame stepping, slow motion | Studio | ✅ |
| Second-screen TV / LED stage HUD; `H` for HUD-only | Studio | ✅ |
| Optional Bluetooth heart-rate strap | Studio | ✅ |
| Windows desktop app (Electron installer) | Studio | ✅ |
| Seed data: 8 athletes, 4 weeks of logs and sessions | Dashboard | ✅ |
| USSD/SMS, risk model, counselling, voice notes | — | 📄 see `ROADMAP.md` |

Both halves share one look, one GREEN / AMBER / RED engine and one list of
athletes. **Open in Analysis Studio** on an athlete page opens the studio for
that athlete; trials saved in the studio appear on the dashboard.

Everything runs **locally on a laptop**: no paid API, no cloud, no API keys.
The dashboard works fully offline. The studio downloads its pose model from the
internet the first time it opens unless you set it up for offline use (see
[Offline / stage use](#offline--stage-use)).

---

## Project structure

```
1-59-elite/                  # repo root (git clone https://github.com/kimutai23/1-59-elite.git)
├─ Start 1-159 Elite.bat     # Windows: double-click to start
├─ Create Desktop Shortcut.bat  # Windows: adds the desktop + Start-menu icon
├─ start.command / start.sh  # macOS / Linux launchers
├─ run.py                    # one command: builds the web app if needed, starts everything
├─ analysis/                 # all the sports-science logic, no web code
│  ├─ config.py              # ★ EVERY threshold lives here — tune the demo live
│  ├─ metrics.py             # pose landmarks -> gait metrics (pure geometry)
│  ├─ pipeline.py            # video -> landmarks -> metrics -> annotated video
│  ├─ assess.py              # baseline comparison, cues, traffic-light status
│  └─ cli.py                 # standalone analysis script
├─ backend/
│  ├─ db.py                  # SQLite (stdlib sqlite3, no ORM)
│  ├─ main.py                # FastAPI: REST API + serves the web app at /
│  └─ seed.py                # 8 fictional Kenyan athletes + 4 weeks of data
├─ studio/                   # the web app (React + Vite; Electron for the desktop build)
│  ├─ src/Shell.jsx          # top bar, footer, routing: dashboard pages vs #/studio
│  ├─ src/dashboard/         # coach dashboard, athlete pages, log, progress, compare
│  ├─ src/App.jsx            # Analysis Studio (loaded only when opened)
│  ├─ src/components/        # coach assessment, technical report, race clock, telemetry, TV HUD
│  ├─ src/utils/             # pose geometry, tracking, gait, cadence, framing
│  ├─ src/utils/engine/      # JS copy of analysis/ rules (same thresholds + Swahili) + API sync
│  ├─ src/styles/            # base.css (brand system) + dashboard.css; studio in src/styles.css
│  ├─ public/                # logo, favicon, vendored Chart.js
│  ├─ scripts/               # dev-all, self test, offline-asset setup
│  ├─ electron/main.cjs      # desktop wrapper
│  └─ dist/                  # build output (generated, not in git)
├─ tests/smoke_test.py       # backend end-to-end test (throwaway database)
├─ launcher/elite159.ico     # icon for the desktop shortcut
├─ data/
│  ├─ elite159.db            # SQLite database (created on first run, not in git)
│  ├─ uploads/ outputs/      # uploaded and annotated clips (not in git)
│  └─ sample.mp4             # test clip (free Pexels stock footage, side view)
├─ requirements.txt
├─ README.md
└─ ROADMAP.md
```

---

## Setup (one time)

The launchers do this for you. To do it by hand:

```bash
cd 1-59-elite        # the project folder
python -m venv .venv
# Windows (Git Bash):
source .venv/Scripts/activate
# macOS / Linux:
# source .venv/bin/activate

python -m pip install -r requirements.txt
```

- **Python 3.10–3.12 only.** `mediapipe` is pinned to `0.10.x` (the analysis
  uses the classic `solutions.pose` API) and has no wheels for newer Pythons.
  If you have several versions, the Windows launcher tries `py -3.12`, `-3.11`,
  `-3.10` in that order; a `.venv` in the project folder always wins.
- `av` (PyAV) encodes the annotated video. Without it the code falls back to
  OpenCV, which on some Windows builds encodes WebM/VP8 at about one frame per
  second — workable, but slow.
- **Node.js 18+** is needed to build the web app. `python run.py` runs
  `npm install` and `npm run build` in `studio/` the first time; after that,
  Node is not needed to run the app.

---

## Running it

```bash
python run.py
```

Builds the web app if `studio/dist` is missing, seeds the demo database if it
is empty, then serves everything at **http://127.0.0.1:8000**.

| Flag | Effect |
|---|---|
| `--open` | open the browser when the server is ready (the launchers use this) |
| `--build` | rebuild the web app first — do this after changing anything in `studio/` |
| `--seed` | wipe and reseed the demo data |
| `--no-seed` | never seed |
| `--host 0.0.0.0` | reachable from a phone on the same wifi: `http://<laptop-ip>:8000` |
| `--port 8080` | use another port |

If the app is already running on that port, `run.py` says so and exits (with
`--open` it just opens the browser). If another program holds the port, it
tells you to pick a different one.

To reseed manually at any time:

```bash
python -m backend.seed          # fresh demo data
python -m backend.seed --keep   # add demo data on top of existing rows
```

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

The small dot at the right of the top bar is green when the backend answers.

**Pitch story:** open **Brian Kiptoo** → *Progress* tab → overstride and
asymmetry climbing over four weeks → *Training log* → effort rising, sleep
falling, shin pain, weekly load up → *Why this flag?* shows the exact points.
Same athlete, same camera set-up, nothing else changed.

---

## Using the dashboard

1. **Dashboard** lists every athlete with a GREEN / AMBER / RED pill and a
   one-line reason. RED is always first.
2. **+ Athlete** adds a runner.
3. On an athlete page:
   - **Sessions & analysis** — upload a clip, tap **Analyse video**. The
     laptop runs the pose analysis (1–2 minutes for a 10 s clip) and shows the
     annotated video, the metrics, the change vs baseline and the cues.
     **Mark as good-form baseline** tells the system what "normal" looks like
     for this runner.
   - **Training log** — distance, session type, effort, sleep, pain, mood;
     weekly load chart with a load-jump warning.
   - **Progress** — any metric over time against the baseline line.
   - **Compare** — two analysed videos side by side with a metric table.
   - **Why this flag?** — every point that contributed to the colour.

## Using the Analysis Studio

Open **Studio** in the top bar, or **Open in Analysis Studio** on an athlete
page (the studio then works on that athlete).

1. **Pick the athlete** in the *Training session* box — it suggests the squad
   as you type. A new name is added to the squad when its first trial is saved.
2. **Set a best run** (once per athlete): *Upload best-run video*, click the
   runner, and the studio scans the clip and stores the baseline.
   *Synthetic reference* gives a test baseline for the built-in demo runner.
3. **Analyse a trial:** *Upload trial video* (header), click the runner you
   want, and press Play. The HUD shows the skeleton, joint angles, constraints,
   cadence and — with a best run set — a live **% of best run**. The trial is
   saved when the video ends, or with *Save trial result*.
4. **Settings bar:** event profile, camera angle (leave on *Auto*), whether the
   footage itself is slow motion, auto-lock after camera cuts, far-range zoom,
   optional wearable / heart-rate strap.
5. **Technical report:** builds while the clip plays; *Full-clip scan* analyses
   every frame. Click an observation to jump to it; *Export CSV* saves it.
6. **Race clock:** scrub to the gun and each lap line and mark them to get
   real pace and speed.
7. **Stage:** *TV / LED HUD* opens a second window for the big screen; press
   `H` for HUD-only on a single screen.

Trials are kept in the browser on that device and copied to the backend when it
is running, so the dashboard and the studio share history. With the backend
off, the studio still works and says so.

---

## How to film a good clip

1. **Side-on.** Stand 90° to the runner's path — not in front, not behind.
2. **Whole body in frame**, head to feet, for the whole clip.
3. **Phone at hip height**, 3–4 m away, held steady (or on a tripod/bottle).
4. **5–20 seconds** of steady running, about 8–12 strides.
5. **Same set-up every time.** Metrics are only comparable within the same
   camera angle and distance — that is what makes the personal baseline work.
6. Keep other people out of the shot for dashboard uploads; the server pipeline
   tracks the most prominent runner. (In the studio you click the runner, so
   crowded race footage is fine.)

If the analysis refuses the clip, the UI shows these same tips in English and
Swahili, plus the pose-confidence percentage.

---

## The metrics and their limitations

All metrics are **2D geometry on MediaPipe pose landmarks**. There is no
trained model in this MVP — MediaPipe finds joints, the maths does the rest.
Numbers are most useful **relative to the same athlete's earlier clips**.

| Metric | How it is computed | Honest limitations |
|---|---|---|
| **Cadence** (steps/min) | Foot strikes from ankle vertical-motion peaks; steps / clip duration × 60 | Needs ≥2 strikes; a 5 s clip is noisy. Walking/jogging below ~140 spm is outside the sanity range. |
| **Knee angle at foot strike** | Hip–knee–ankle angle at the frame the foot is lowest | Foot-strike frame is approximate (ankle lowest ≠ first contact). Pays no attention to heel vs midfoot. |
| **Trunk forward lean** | Angle of shoulder→hip line from vertical, toward running direction | Uses the camera's vertical, so a tilted phone adds error. Take the median over the clip to reduce it. |
| **Overstriding** | Horizontal ankle↔hip distance at strike ÷ hip↔ankle leg length | Normalising by leg length is a proxy; a runner with a bent knee at strike looks shorter-legged. |
| **L/R step timing asymmetry** | Difference in median step interval between feet | On a pure side view the far leg is partly hidden. Needs both feet visible. Also raised by a curved or diagonal path. |
| **L/R knee angle difference** | Knee angle at each side's own strikes | Same far-side problem; treat as a watch flag, not a measurement. |
| **Vertical oscillation** | Hip vertical range (5–95th percentile) ÷ estimated standing height (shoulder–ankle ÷ 0.82) | Height is estimated, not measured. Camera bounce inflates this. |

The dashboard computes these in Python (`analysis/metrics.py`). The studio
measures cadence, trunk lean, knee angle, overstride and bounce in the browser;
it does not measure the two asymmetry metrics, and anything a clip cannot
support is shown as *not measured* and left out of the scoring — never
assumed normal.

Additional caveats:

- Same camera angle, height and distance are required for session-to-session
  comparison.
- A phone that pans or zooms changes the numbers.
- Overlapping runners, loose clothing or dark evenings reduce pose confidence.
- Studio flag limits are starter values, not validated against force plates or
  high-speed video.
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

The studio carries a JavaScript copy of the same rules and wording in
`studio/src/utils/engine/` so it can score trials with the backend off. If you
change `config.py`, change `engine/config.js` to match; `GET /api/config` dumps
the Python values for comparison.

---

## Testing

```bash
python tests/smoke_test.py     # backend end to end: athletes, studio trials, logs,
                               # baseline, dashboard, web app serving (20 checks)
cd studio && npm test          # studio logic: pose geometry, cadence, framing, tracking
python -m analysis.cli data/sample.mp4   # the video pipeline on its own
```

The smoke test starts the real app on a free port against a throwaway database;
it never touches `data/elite159.db`. `analysis.cli` prints every metric, the
pose-quality report and the annotated video path (`--json out.json` dumps the
raw result, `--no-video` skips the overlay). Use it when tuning
`analysis/config.py`.

By hand, against the running app:

```bash
curl -s http://127.0.0.1:8000/api/health
curl -s http://127.0.0.1:8000/api/dashboard | head -c 600
curl -s -F "file=@data/sample.mp4" http://127.0.0.1:8000/api/athletes/1/sessions
```

## API reference

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | liveness (`app: "1:159 Elite"`) |
| GET | `/api/config` | thresholds, options, film tips (used by the UI) |
| GET | `/api/dashboard` | all athletes + status, sorted RED first |
| GET | `/api/athletes` | list athletes |
| POST | `/api/athletes` | add athlete (JSON) |
| GET | `/api/athletes/{id}` | athlete + sessions (with per-session deltas) + logs + status |
| POST | `/api/athletes/{id}/sessions` | upload + analyse a clip (multipart `file`, optional `session_date`) |
| POST | `/api/athletes/{id}/sessions/client` | store a trial already measured in the studio (JSON `metrics`, optional `session_date`, `duration_s`) |
| POST | `/api/athletes/{id}/logs` | add/update a daily training log |
| POST | `/api/sessions/{id}/good-form` | mark/unmark a baseline session |
| GET | `/api/athletes/{id}/compare?left=&right=` | two sessions for side-by-side playback |

Annotated videos are served from `/media/outputs/…`, originals from
`/media/uploads/…`. The web app is served at `/`; old `/studio/` links
redirect to `/#/studio`.

---

## Developing the web app

Work inside `studio/`:

```bash
npm install
npm run dev:all       # backend (run.py on :8000) + Vite with hot reload; /api and /media proxied
npm run build         # production build -> studio/dist (or: python run.py --build)
npm test              # self test
npm run build:desktop # Windows installer in studio/release/ (Electron)
```

- Routing is by hash: `#/`, `#/add`, `#/athlete/<id>/<tab>` are dashboard
  pages (`src/dashboard/dashboard.js`); `#/studio?athlete=<name>` is the studio
  (`src/App.jsx`), loaded on demand so the dashboard stays light on phones.
- Styling: `src/styles/base.css` holds the brand tokens (ink, paper, sprint
  orange) and shared parts; dashboard rules are scoped under `.dash`, studio
  form controls under `.studio`.
- The desktop build loads from `file://` and talks to the backend at
  `http://127.0.0.1:8000`; set `VITE_API_BASE` to change that.

## Offline / stage use

The dashboard needs no internet. The studio loads the MediaPipe pose model and
the SciChart engine from public CDNs by default. Before a demo with no
internet, inside `studio/` (with internet, once):

```bash
npm run offline:pose    # downloads both pose models + copies the MediaPipe WASM into public/
npm run offline:wasm    # copies the SciChart WASM into public/
```

Then copy `studio/.env.example` to `studio/.env`, set
`VITE_MEDIAPIPE_OFFLINE=true` and `VITE_SCICHART_OFFLINE=true`, and rebuild
(`python run.py --build`). `VITE_POSE_MODEL=lite` makes the studio faster on a
slow laptop.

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
`analysis/config.py` (faster, slightly coarser foot-strike timing). For
instant feedback, use the studio instead — it analyses as the video plays.

Classroom tip: analyse the clip **before** the pitch and have the athlete page
open, so a slow laptop cannot ruin the timing.

## Demo script (3 minutes)

1. **Dashboard** — "8 athletes, 1 coach. RED first." Read Brian's reason line.
2. **Brian → Progress** — overstriding 0.18 → 0.34, asymmetry 4 % → 11 %.
3. **Brian → Training log** — effort up, sleep down, shin pain, load up 40 %.
4. **Why this flag?** — show the transparent points.
5. **Open in Analysis Studio** — load a race clip, click Brian, play it in slow
   motion with the skeleton HUD; put the *TV / LED HUD* on the big screen.
6. **Compare** — baseline vs latest side by side.
7. **Roadmap** — USSD for athletes without smartphones, longitudinal risk model.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Launcher: "No supported Python found" | Install Python 3.12 from python.org and tick *Add python.exe to PATH* |
| Launcher: "Node.js was not found" | Install Node.js 18+ from nodejs.org (only needed for the first build) |
| Browser shows an old version of the app | An older server is still running on port 8000. Close its window (or `taskkill /PID <pid> /F`), then start again |
| "Port 8000 is used by another program" | `python run.py --port 8010` |
| `ModuleNotFoundError: mediapipe` | `python -m pip install -r requirements.txt` with Python 3.10–3.12 |
| Changes in `studio/` do not show | `python run.py --build` |
| Studio says "Pose model unavailable (offline)" | No internet for the pose model — see [Offline / stage use](#offline--stage-use) |
| Top-bar dot is grey | The backend is not answering; the studio keeps trials on the device until it is back |
| Analysis fails, "only X% of the clip had a fully visible runner" | Re-film side-on, whole body, steadier camera |
| Annotated video will not play | It is H.264 MP4 and plays in any modern browser; the original clip is linked too. If PyAV is missing, the OpenCV fallback may produce a WebM only Chrome/Edge/Firefox can open |
| Dashboard is empty | `python run.py --seed` (wipes and reseeds) or `python -m backend.seed --keep` |
| Slow analysis | set `ANALYSIS["frame_stride"]` to 3; lowering `max_height` to 540 helps a little |
| Desktop shortcut stopped working | The folder moved — run `Create Desktop Shortcut.bat` again |

## Design principles (for the judges)

1. **Coach-in-the-loop** — the AI flags and explains, the coach decides.
2. **Injury risk over speed** — the value is form/fatigue trends across sessions.
3. **Personal baseline** — no single "ideal" runner; Kenyan styles vary.
4. **Careful wording** — "possible risk — coach should check", never "predicts injury".
5. **Low-end friendly** — 720p cap, small uploads, mobile-first dashboard that
   loads without the studio's heavy code, runs offline once set up.
6. **Plain language** — simple English, with Swahili key tips.

## Team

Built at TRAILHack, EldoHub, Eldoret, Kenya. Display name **1:159 Elite**;
package/folder slug `elite159`.
