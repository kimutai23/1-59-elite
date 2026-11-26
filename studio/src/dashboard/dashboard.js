/* 1:159 Elite - coach dashboard views, rendered inside the React shell.
 *
 * Routes (the shell sends every hash except #/studio here):
 *   #/                    dashboard (all athletes, RED first)
 *   #/add                 add an athlete
 *   #/athlete/<id>        athlete detail, sessions tab
 *   #/athlete/<id>/<tab>  sessions | log | charts | compare
 *
 * Chart.js 4.4.1 is loaded as a classic script (public/vendor) -> window.Chart.
 */
import { API_BASE } from '../utils/engine/sync';

// '' when served by the backend; 'http://127.0.0.1:8000' in Electron (file://).
const ORIGIN = API_BASE.replace(/\/api$/, '');
const abs = (url) => (url && url.startsWith('/') ? ORIGIN + url : url);

const state = {
  config: null,
  charts: [],
  lastDetail: null,
  el: null,       // the element the shell gave us
  token: 0,       // bumps on every navigation so stale renders are dropped
};

const $ = (sel) => document.querySelector(sel);

/* ------------------------------------------------------------------ */
/* tiny helpers                                                        */
/* ------------------------------------------------------------------ */
function esc(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function api(path, options = {}) {
  const res = await fetch(ORIGIN + path, options);
  let body = null;
  try { body = await res.json(); } catch (e) { body = null; }
  if (!res.ok) {
    const err = new Error((body && body.detail && body.detail.message) ||
      (body && body.detail) || `Request failed (${res.status})`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, 3200);
}

function destroyCharts() {
  state.charts.forEach((c) => { try { c.destroy(); } catch (e) { /* noop */ } });
  state.charts = [];
}

function pill(status) {
  const cls = ["GREEN", "AMBER", "RED"].includes(status) ? status : "UNKNOWN";
  return `<span class="pill ${cls}"><span class="dot"></span>${esc(status)}</span>`;
}

function fmtDate(iso) {
  if (!iso) return "";
  const d = new Date(iso.length <= 10 ? iso + "T12:00:00" : iso);
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function fmtStamp(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d)) return String(iso);
  return d.toLocaleString(undefined, {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  });
}

/* "Brian Kiptoo" -> "BK" — the little black monogram tiles. */
function initials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  const first = parts[0][0] || "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (first + last).toUpperCase();
}

function metricSpec(key) {
  return (state.config && state.config.metrics[key]) || { label: key, unit: "", decimals: 1 };
}

function metricValue(key, value) {
  if (value == null) return "—";
  const spec = metricSpec(key);
  return Number(value).toFixed(spec.decimals ?? 1);
}

function deltaText(change) {
  if (!change) return "";
  const sign = change.delta_abs > 0 ? "+" : "";
  const pct = change.delta_pct > 0 ? "+" : "";
  return `${sign}${change.delta_abs.toFixed(change.decimals)} (${pct}${change.delta_pct.toFixed(0)}%)`;
}

function setActiveNav() { /* the React top bar highlights the active link */ }

/* ------------------------------------------------------------------ */
/* router                                                              */
/* ------------------------------------------------------------------ */
/** Render the current hash route into `el`. Called by the React shell. */
export async function showDashboard(el) {
  state.el = el;
  if (!state.config) {
    el.innerHTML = `<div class="loading">Loading 1:159 Elite…</div>`;
    try {
      state.config = await api("/api/config");
    } catch (e) {
      el.innerHTML = `<div class="notice error"><strong>Could not reach the coach backend.</strong>
        Start it with <code>python run.py</code> and reload.
        The Analysis Studio still works offline.<br><small>${esc(e.message)}</small></div>`;
      return;
    }
  }
  await router();
}

/** Tear down charts when the shell leaves the dashboard. */
export function leaveDashboard() {
  state.token += 1;
  destroyCharts();
}

function parseRoute() {
  const hash = location.hash.replace(/^#\/?/, "").split("?")[0];
  const parts = hash.split("/").filter(Boolean);
  if (parts[0] === "add") return { view: "add" };
  if (parts[0] === "athlete" && parts[1]) {
    return { view: "athlete", id: Number(parts[1]), tab: parts[2] || "sessions" };
  }
  return { view: "dashboard" };
}

async function router() {
  destroyCharts();
  const route = parseRoute();
  const app = state.el;
  if (!app) return;
  try {
    if (route.view === "add") {
      setActiveNav("add");
      renderAddAthlete(app);
      return;
    }
    if (route.view === "athlete") {
      setActiveNav("dashboard");
      app.innerHTML = `<div class="loading">Loading athlete…</div>`;
      await renderAthlete(app, route);
      return;
    }
    setActiveNav("dashboard");
    app.innerHTML = `<div class="loading">Loading dashboard…</div>`;
    await renderDashboard(app);
  } catch (e) {
    app.innerHTML = `<div class="notice error">Something went wrong:
      ${esc(e.message)}</div>`;
  }
}

/* ------------------------------------------------------------------ */
/* dashboard                                                           */
/* ------------------------------------------------------------------ */
async function renderDashboard(app) {
  const data = await api("/api/dashboard");
  const counts = data.counts || {};
  const athletes = data.athletes || [];

  const cards = athletes.map((a) => {
    const st = a.status || {};
    const latest = a.latest_session;
    const meta = [a.event, a.training_group, a.age ? `${a.age}y` : null]
      .filter(Boolean).join(" · ");
    return `
      <a class="card athlete-row ${esc(st.status)}" href="#/athlete/${a.id}">
        <span class="avatar" aria-hidden="true">${esc(initials(a.name))}</span>
        <div class="row-main">
          <div class="row-top">
            <div class="who">
              <span class="name">${esc(a.name)}</span>
              <span class="meta">${esc(meta)}</span>
            </div>
            ${pill(st.status)}
          </div>
          <div class="reason">${esc(st.reason || "")}</div>
          <div class="scores">
            ${latest ? `Last filmed ${esc(fmtDate(latest.date))}` : "No sessions yet"}
            · ${a.session_count} session${a.session_count === 1 ? "" : "s"}
            ${st.score != null ? ` · flag score ${st.score}` : ""}
          </div>
        </div>
        <span class="chev" aria-hidden="true">›</span>
      </a>`;
  }).join("");

  app.innerHTML = `
    <section class="hero">
      <div class="hero-head">
        <div>
          <div class="eyebrow">1:159 Elite · squad</div>
          <h1>Coach dashboard</h1>
          <div class="hero-sub">Sorted by risk · updated ${esc(fmtStamp(data.generated_at))}</div>
        </div>
        <a class="btn small" href="#/add">+ Athlete</a>
      </div>
      <div class="counts">
        <div class="count-box RED"><b>${counts.RED || 0}</b><span>Red</span></div>
        <div class="count-box AMBER"><b>${counts.AMBER || 0}</b><span>Amber</span></div>
        <div class="count-box GREEN"><b>${counts.GREEN || 0}</b><span>Green</span></div>
        <div class="count-box"><b>${athletes.length}</b><span>Athletes</span></div>
      </div>
    </section>

    <div class="notice small">
      <strong>How to read this:</strong> the AI compares each runner with their
      own earlier sessions and their training log. It only flags
      <em>possible risk — the coach should check</em>. It never diagnoses.
    </div>

    <div class="section-head">
      <h3>Watch list</h3>
      <span class="muted small">Red first</span>
    </div>

    ${cards || `<div class="card center muted">No athletes yet.
      <div class="btn-row" style="justify-content:center;margin-top:10px">
        <a class="btn" href="#/add">Add your first athlete</a></div></div>`}
  `;
}

/* ------------------------------------------------------------------ */
/* add athlete                                                         */
/* ------------------------------------------------------------------ */
function renderAddAthlete(app) {
  app.innerHTML = `
    <a class="back" href="#/">← Dashboard</a>
    <h1>Add athlete</h1>
    <form class="card" id="add-form">
      <label for="name">Full name *</label>
      <input id="name" name="name" type="text" required placeholder="e.g. Brian Kiptoo" />
      <div class="grid2">
        <div>
          <label for="age">Age</label>
          <input id="age" name="age" type="number" min="10" max="80" placeholder="24" />
        </div>
        <div>
          <label for="gender">Gender</label>
          <select id="gender" name="gender">
            <option value="">—</option>
            <option>Female</option>
            <option>Male</option>
            <option>Other / prefer not to say</option>
          </select>
        </div>
      </div>
      <div class="grid2">
        <div>
          <label for="event">Event</label>
          <input id="event" name="event" type="text" placeholder="5000m, marathon…" list="events" />
          <datalist id="events">
            <option>800m</option><option>1500m</option><option>3000m steeplechase</option>
            <option>5000m</option><option>10000m</option><option>Half marathon</option>
            <option>Marathon</option>
          </datalist>
        </div>
        <div>
          <label for="training_group">Training group</label>
          <input id="training_group" name="training_group" type="text" placeholder="Eldoret A" />
        </div>
      </div>
      <button type="submit" id="add-btn">Save athlete</button>
    </form>
  `;

  $("#add-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const btn = $("#add-btn");
    btn.disabled = true;
    btn.textContent = "Saving…";
    try {
      const athlete = await api("/api/athletes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: $("#name").value,
          age: $("#age").value,
          gender: $("#gender").value,
          event: $("#event").value,
          training_group: $("#training_group").value,
        }),
      });
      toast("Athlete added");
      location.hash = `#/athlete/${athlete.id}`;
    } catch (e) {
      toast(e.message);
      btn.disabled = false;
      btn.textContent = "Save athlete";
    }
  });
}

/* ------------------------------------------------------------------ */
/* athlete detail                                                      */
/* ------------------------------------------------------------------ */
async function renderAthlete(app, route) {
  const detail = await api(`/api/athletes/${route.id}`);
  state.lastDetail = detail;
  const a = detail.athlete;
  const st = detail.status || {};
  const tabs = [
    ["sessions", "Sessions & analysis"],
    ["log", "Training log"],
    ["charts", "Progress"],
    ["compare", "Compare"],
  ];
  const tabLinks = tabs.map(([key, label]) =>
    `<a href="#/athlete/${a.id}/${key}" class="${route.tab === key ? "active" : ""}">${label}</a>`
  ).join("");

  const chips = [a.age ? a.age + "y" : null, a.gender, a.event, a.training_group]
    .filter(Boolean)
    .map((c) => `<span class="chip">${esc(c)}</span>`)
    .join("");

  app.innerHTML = `
    <a class="back" href="#/">← Dashboard</a>
    <div class="card">
      <div class="athlete-head">
        <span class="avatar lg" aria-hidden="true">${esc(initials(a.name))}</span>
        <div class="grow">
          <div class="row-top" style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px">
            <h1>${esc(a.name)}</h1>
            ${pill(st.status)}
          </div>
          <div class="chips">${chips}</div>
        </div>
      </div>
      <div class="summary" style="margin-top:12px">${esc(st.reason || "")}</div>
      ${renderScoreBreakdown(st)}
      <div class="btn-row" style="margin-top:12px">
        <a class="btn small" href="#/studio?athlete=${encodeURIComponent(a.name)}">Open in Analysis Studio →</a>
      </div>
    </div>
    <div class="tabs">${tabLinks}</div>
    <div id="tab-body"></div>
  `;

  const body = $("#tab-body");
  if (route.tab === "log") return renderLogTab(body, detail);
  if (route.tab === "charts") return renderChartsTab(body, detail);
  if (route.tab === "compare") return renderCompareTab(body, detail);
  return renderSessionsTab(body, detail);
}

function renderScoreBreakdown(st) {
  if (!st || (!st.form_points && !st.log_points)) return "";
  const list = (st.contributors || []).map((c) =>
    `<li>${esc(c.text)} <span class="muted">(+${c.points})</span></li>`).join("");
  return `
    <details style="margin-top:10px">
      <summary>Why this flag? (${esc(st.status)} · score ${esc(st.score)})</summary>
      <div class="small muted">Flag score = form drift (${esc(st.form_points)}) +
        training log (${esc(st.log_points)}). Red at
        ${esc(state.config.status_rules.red_score)}, amber at
        ${esc(state.config.status_rules.amber_score)}.</div>
      <ul class="small">${list || "<li>No individual contributors</li>"}</ul>
    </details>`;
}

/* -------------------------- sessions tab -------------------------- */
function renderSessionsTab(body, detail) {
  const sessions = detail.sessions || [];
  const uploadCard = `
    <form class="card upload-box" id="upload-form">
      <h2>Film a run</h2>
      <p class="hint">
        Side-on, whole body in frame, phone at hip height, 3–4 m away,
        5–20 seconds. Analysis runs on this laptop — no internet needed after load.
      </p>
      <input type="file" id="video-file" accept="video/*,.mp4,.mov" required />
      <div class="grid2">
        <div>
          <label for="session-date">Session date (optional)</label>
          <input type="date" id="session-date" />
        </div>
        <div style="display:flex;align-items:flex-end;padding-bottom:10px">
          <button type="submit" id="upload-btn" style="width:100%">Analyse video</button>
        </div>
      </div>
      <div id="upload-status"></div>
      <details>
        <summary>How to film a good clip</summary>
        <ul class="small muted">
          ${state.config.refilm_tips.map((t) => `<li>${esc(t)}</li>`).join("")}
        </ul>
      </details>
    </form>`;

  const sessionCards = sessions.map((s) => renderSessionCard(s, detail)).join("");

  body.innerHTML = `
    ${uploadCard}
    <div class="section-head"><h3>Sessions (${sessions.length})</h3></div>
    ${sessionCards || `<div class="card center muted">No sessions yet. Upload the
      first clip to set this athlete's baseline.</div>`}
  `;

  $("#upload-form").addEventListener("submit", (ev) => handleUpload(ev, detail));

  // Coach decides which session is the baseline: one delegated handler for
  // every session card's "mark good form" button.
  body.onclick = async (ev) => {
    const btn = ev.target.closest("[data-goodform]");
    if (!btn) return;
    btn.disabled = true;
    try {
      await api(`/api/sessions/${btn.dataset.goodform}/good-form`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value: btn.dataset.value === "1" }),
      });
      toast("Baseline updated");
      destroyCharts();
      await router();
    } catch (e) {
      toast(e.message);
      btn.disabled = false;
    }
  };
}

function renderSessionCard(s, detail) {
  const changes = s.changes || [];
  const changeByKey = {};
  changes.forEach((c) => { changeByKey[c.key] = c; });

  const metricCells = state.config.metric_order.map((key) => {
    const spec = metricSpec(key);
    const change = changeByKey[key];
    const delta = change && change.level
      ? `<div class="d ${esc(change.direction)}">${esc(deltaText(change))} vs baseline</div>`
      : "";
    return `
      <div class="metric">
        <div class="k">${esc(spec.short || spec.label)}</div>
        <div class="v">${metricValue(key, s.metrics[key])}<span class="u">${esc(spec.unit)}</span></div>
        ${delta}
      </div>`;
  }).join("");

  const cues = (s.cues || []).map((c) => `
    <div class="cue ${esc(c.level || "info")}">
      <div class="en">${esc(c.text)}</div>
      <div class="sw">${esc(c.sw || "")}</div>
    </div>`).join("");

  const warnings = (s.warnings || []).length
    ? `<div class="notice small">${s.warnings.map(esc).join("<br>")}</div>` : "";

  const video = s.output_url
    ? `<video controls playsinline preload="metadata" src="${esc(abs(s.output_url))}"></video>
       <div class="small muted" style="margin-top:6px">
         Skeleton overlay · <a href="${esc(abs(s.output_url))}" download>download analysis video</a>
         ${s.video_url ? ` · <a href="${esc(abs(s.video_url))}" target="_blank" rel="noopener">original</a>` : ""}
       </div>`
    : `<div class="notice small">Seeded demo session — no video file. Metrics and
       trend data are real rows in the database.</div>`;

  const isLatest = detail.sessions && detail.sessions[0] && detail.sessions[0].id === s.id;

  return `
    <div class="card" id="session-${s.id}">
      <div class="row-top" style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <div>
          <strong>${esc(fmtDate(s.date))}</strong>
          <span class="muted small"> · ${s.confidence != null
            ? `confidence ${Math.round(s.confidence * 100)}%` : "seeded"}
            ${s.duration_s ? ` · ${Number(s.duration_s).toFixed(1)}s clip` : ""}</span>
        </div>
        <div class="btn-row">
          ${s.is_good_form ? `<span class="badge">Good-form baseline</span>` : ""}
          ${isLatest ? `<span class="badge grey">Latest</span>` : ""}
        </div>
      </div>

      <div class="summary" style="margin:8px 0 10px">${esc(s.summary || "")}</div>
      ${video}
      ${warnings}
      <div class="metric-grid" style="margin:10px 0">${metricCells}</div>
      ${cues ? `<h3>Coaching cues</h3>${cues}` : ""}

      <div class="btn-row" style="margin-top:8px">
        <button class="ghost small" data-goodform="${s.id}" data-value="${s.is_good_form ? "0" : "1"}">
          ${s.is_good_form ? "Unmark good-form baseline" : "Mark as good-form baseline"}
        </button>
        <a class="btn ghost small" href="#/athlete/${detail.athlete.id}/compare?left=${s.id}">Compare</a>
      </div>
    </div>`;
}

async function handleUpload(ev, detail) {
  ev.preventDefault();
  const file = $("#video-file").files[0];
  const status = $("#upload-status");
  const btn = $("#upload-btn");
  if (!file) return;

  const started = Date.now();
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span> Analysing…`;
  status.innerHTML = `<div class="notice small">Uploading and analysing on the
    server. This usually takes one to two minutes on a modest laptop.
    Keep this page open.</div>`;

  const form = new FormData();
  form.append("file", file);
  const dateValue = $("#session-date").value;
  if (dateValue) form.append("session_date", dateValue);

  try {
    const result = await api(`/api/athletes/${detail.athlete.id}/sessions`, {
      method: "POST", body: form,
    });
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    status.innerHTML = `<div class="notice ok small">Analysis finished in
      ${secs}s. New dashboard status: ${esc(result.status.status)}.</div>`;
    toast(`Analysed in ${secs}s · status ${result.status.status}`);
    destroyCharts();
    await router();
    const card = document.getElementById(`session-${result.session.id}`);
    if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) {
    const tips = (e.body && e.body.detail && e.body.detail.tips) || state.config.refilm_tips;
    const tipsSw = (e.body && e.body.detail && e.body.detail.tips_sw) || state.config.refilm_tips_sw;
    status.innerHTML = `
      <div class="notice error small">
        <strong>Could not measure this clip.</strong><br>${esc(e.message)}
        <div style="margin-top:8px"><strong>How to re-film:</strong>
          <ul>${tips.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
          <em>${tipsSw.map((t) => esc(t)).join(" ")}</em>
        </div>
      </div>`;
    btn.disabled = false;
    btn.textContent = "Analyse video";
  }
}

/* ---------------------------- log tab ----------------------------- */
function renderLogTab(body, detail) {
  const logs = detail.logs || [];  // newest first from API
  const load = detail.load || {};
  const painValue = (l) => (l.pain ? (l.pain_location || "yes") : "no");

  const rows = logs.map((l) => `
    <tr>
      <td>${esc(fmtDate(l.date))}</td>
      <td class="num">${l.distance_km ?? 0}</td>
      <td>${esc(l.session_type || "")}</td>
      <td class="num">${l.effort ?? "—"}</td>
      <td class="num">${l.sleep_hours ?? "—"}</td>
      <td>${esc(painValue(l))}</td>
      <td class="num">${l.mood ?? "—"}</td>
    </tr>`).join("");

  const jump = load.jump_pct >= (state.config.status_rules.log_points.load_jump_pct || 30);
  body.innerHTML = `
    <form class="card" id="log-form">
      <h2>Daily training log</h2>
      <div class="grid2">
        <div>
          <label for="log-date">Date</label>
          <input type="date" id="log-date" required />
        </div>
        <div>
          <label for="log-km">Distance (km)</label>
          <input type="number" id="log-km" step="0.1" min="0" max="60" value="0" />
        </div>
      </div>
      <div class="grid2">
        <div>
          <label for="log-type">Session type</label>
          <select id="log-type">
            ${state.config.session_types.map((t) => `<option>${esc(t)}</option>`).join("")}
          </select>
        </div>
        <div>
          <label for="log-effort">Effort (1–10)</label>
          <input type="number" id="log-effort" min="1" max="10" value="5" />
        </div>
      </div>
      <div class="grid3">
        <div>
          <label for="log-sleep">Sleep (h)</label>
          <input type="number" id="log-sleep" step="0.1" min="0" max="14" value="8" />
        </div>
        <div>
          <label for="log-mood">Mood (1–5)</label>
          <input type="number" id="log-mood" min="1" max="5" value="3" />
        </div>
        <div>
          <label for="log-pain-loc">Pain area</label>
          <select id="log-pain-loc">
            ${state.config.pain_areas.map((p) => `<option>${esc(p)}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="checkline">
        <input type="checkbox" id="log-pain" />
        <label for="log-pain">Any pain today</label>
      </div>
      <label for="log-notes">Notes</label>
      <textarea id="log-notes" placeholder="Anything the coach should know"></textarea>
      <button type="submit" id="log-btn">Save log</button>
    </form>

    <div class="card">
      <div class="row-top" style="display:flex;justify-content:space-between">
        <div><h2 style="margin:0">Weekly load</h2>
          <div class="muted small">This week ${load.this_week_km ?? 0} km ·
            previous average ${load.previous_avg_km ?? 0} km</div></div>
        ${jump ? `<span class="pill AMBER"><span class="dot"></span>LOAD JUMP</span>` : ""}
      </div>
      ${jump ? `<div class="notice small" style="margin-top:10px">
        Weekly load is up ${load.jump_pct}% on the previous weeks. Sharp jumps are a
        known risk factor — coach should check the plan.</div>` : ""}
      <div class="chart-box" style="margin-top:10px"><canvas id="load-chart"></canvas></div>
    </div>

    <div class="card">
      <h3>Last ${logs.length} days</h3>
      <div style="overflow-x:auto">
        <table class="metrics">
          <thead><tr><th>Date</th><th class="num">km</th><th>Type</th>
            <th class="num">Effort</th><th class="num">Sleep</th><th>Pain</th>
            <th class="num">Mood</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="7" class="muted">No logs yet.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;

  $("#log-date").value = new Date().toISOString().slice(0, 10);
  $("#log-form").addEventListener("submit", (ev) => handleLogSubmit(ev, detail));
  drawLoadChart(logs);
}

async function handleLogSubmit(ev, detail) {
  ev.preventDefault();
  const btn = $("#log-btn");
  btn.disabled = true;
  try {
    const res = await api(`/api/athletes/${detail.athlete.id}/logs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        date: $("#log-date").value,
        distance_km: $("#log-km").value,
        session_type: $("#log-type").value,
        effort: $("#log-effort").value,
        sleep_hours: $("#log-sleep").value,
        pain: $("#log-pain").checked,
        pain_location: $("#log-pain").checked ? $("#log-pain-loc").value : null,
        mood: $("#log-mood").value,
        notes: $("#log-notes").value,
      }),
    });
    toast(`Log saved · status ${res.status.status}`);
    destroyCharts();
    await router();
  } catch (e) {
    toast(e.message);
    btn.disabled = false;
  }
}

function drawLoadChart(logsNewestFirst) {
  const logs = [...logsNewestFirst].reverse();
  const canvas = document.getElementById("load-chart");
  if (!canvas) return;
  const chart = new window.Chart(canvas, {
    type: "bar",
    data: {
      labels: logs.map((l) => fmtDate(l.date)),
      datasets: [{
        label: "km",
        data: logs.map((l) => l.distance_km || 0),
        backgroundColor: logs.map((l) => (l.pain ? "#c0392b" : "#16181c")),
        borderRadius: 4,
      }],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { ticks: { maxTicksLimit: 8, font: { size: 10 } }, grid: { display: false } },
        y: { beginAtZero: true, title: { display: true, text: "km" }, font: { size: 10 },
             grid: { color: "#eeece8" } },
      },
    },
  });
  state.charts.push(chart);
}

/* --------------------------- charts tab --------------------------- */
function renderChartsTab(body, detail) {
  const sessions = [...(detail.sessions || [])].reverse(); // oldest first
  const baseline = detail.baseline;
  const selected = detail._metric || "overstride_ratio";

  body.innerHTML = `
    <div class="card">
      <div class="row-top" style="display:flex;justify-content:space-between;gap:10px;align-items:center">
        <h2 style="margin:0">Metric over time</h2>
        <select id="metric-select" style="max-width:190px;margin:0">
          ${state.config.metric_order.map((key) => {
            const spec = metricSpec(key);
            return `<option value="${key}" ${key === selected ? "selected" : ""}>
              ${esc(spec.short || spec.label)}</option>`;
          }).join("")}
        </select>
      </div>
      <div class="muted small" style="margin:8px 0">
        ${baseline
          ? `Baseline: ${esc(baseline.source)} (${baseline.n_sessions} sessions), dashed line.`
          : "No baseline yet — film at least two sessions."}
      </div>
      <div class="chart-box tall"><canvas id="metric-chart"></canvas></div>
    </div>
    <div class="card">
      <h3>All sessions</h3>
      <div style="overflow-x:auto">
        <table class="metrics">
          <thead><tr><th>Date</th>
            ${state.config.metric_order.map((k) => `<th class="num">${esc(metricSpec(k).short || k)}</th>`).join("")}
          </tr></thead>
          <tbody>
            ${sessions.map((s) => `<tr>
              <td>${esc(fmtDate(s.date))}${s.is_good_form ? ' <span class="badge">GF</span>' : ""}</td>
              ${state.config.metric_order.map((k) => `<td class="num">${metricValue(k, s.metrics[k])}</td>`).join("")}
            </tr>`).join("") || `<tr><td colspan="8" class="muted">No sessions yet.</td></tr>`}
            ${baseline ? `<tr><td><strong>Baseline</strong></td>
              ${state.config.metric_order.map((k) => `<td class="num"><strong>${metricValue(k, baseline.values[k])}</strong></td>`).join("")}
            </tr>` : ""}
          </tbody>
        </table>
      </div>
    </div>`;

  $("#metric-select").addEventListener("change", (ev) => {
    detail._metric = ev.target.value;
    destroyCharts();
    renderChartsTab(body, detail);
  });
  drawMetricChart(sessions, baseline, selected);
}

function drawMetricChart(sessions, baseline, key) {
  const canvas = document.getElementById("metric-chart");
  if (!canvas) return;
  const spec = metricSpec(key);
  const labels = sessions.map((s) => fmtDate(s.date));
  const values = sessions.map((s) => (s.metrics[key] == null ? null : s.metrics[key]));
  const baseValue = baseline ? baseline.values[key] : null;

  const chart = new window.Chart(canvas, {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: spec.short || key,
          data: values,
          borderColor: "#ff6702",
          backgroundColor: "rgba(255,103,2,.12)",
          pointBackgroundColor: "#ff6702",
          pointBorderColor: "#fff",
          pointBorderWidth: 2,
          fill: true,
          tension: 0.25,
          pointRadius: 4,
          spanGaps: true,
        },
        ...(baseValue != null ? [{
          label: "Personal baseline",
          data: labels.map(() => baseValue),
          borderColor: "#16181c",
          borderDash: [6, 5],
          borderWidth: 1.5,
          pointRadius: 0,
          fill: false,
        }] : []),
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { labels: { boxWidth: 12, font: { size: 11 } } },
        tooltip: { callbacks: {
          label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y} ${spec.unit}`,
        } },
      },
      scales: {
        x: { grid: { display: false }, ticks: { font: { size: 10 } } },
        y: { title: { display: true, text: spec.unit, font: { size: 10 } },
             ticks: { font: { size: 10 } }, grid: { color: "#eeece8" } },
      },
    },
  });
  state.charts.push(chart);
}

/* -------------------------- compare tab --------------------------- */
async function renderCompareTab(body, detail) {
  const sessions = (detail.sessions || []).filter((s) => s.output_url);
  const all = detail.sessions || [];
  const params = new URLSearchParams(location.hash.split("?")[1] || "");

  if (!sessions.length) {
    body.innerHTML = `<div class="card center muted">
      Side-by-side comparison needs two analysed videos with files.
      Seeded demo sessions have metrics but no video.<br><br>
      Film a run on the <a href="#/athlete/${detail.athlete.id}/sessions">Sessions</a>
      tab, then compare it with the baseline clip.</div>`;
    return;
  }

  const options = all.map((s) =>
    `<option value="${s.id}" ${s.output_url ? "" : "disabled"}>
      ${esc(fmtDate(s.date))} · ${s.is_good_form ? "good form" : "session " + s.id}
      ${s.output_url ? "" : " (no video)"}
    </option>`).join("");

  body.innerHTML = `
    <div class="card">
      <h2>Baseline vs latest</h2>
      <div class="grid2">
        <div><label>Left video</label><select id="cmp-left">${options}</select></div>
        <div><label>Right video</label><select id="cmp-right">${options}</select></div>
      </div>
      <div class="videos" id="cmp-videos"></div>
    </div>`;

  const leftSel = $("#cmp-left");
  const rightSel = $("#cmp-right");
  const preset = params.get("left");
  if (preset) leftSel.value = preset;
  const defaultCompare = await api(`/api/athletes/${detail.athlete.id}/compare`);
  if (!preset && defaultCompare.left) leftSel.value = defaultCompare.left.id;
  if (!preset && defaultCompare.right) rightSel.value = defaultCompare.right.id;
  if (!preset && !defaultCompare.right) rightSel.value = sessions[0].id;

  const refresh = async () => {
    const data = await api(`/api/athletes/${detail.athlete.id}/compare?left=${leftSel.value}&right=${rightSel.value}`);
    const changeRows = state.config.metric_order.map((key) => {
      const a = data.left && data.left.metrics[key];
      const b = data.right && data.right.metrics[key];
      const diff = (a != null && b != null) ? (b - a) : null;
      const dec = metricSpec(key).decimals;
      return `<tr><td>${esc(metricSpec(key).short)}</td>
        <td class="num">${metricValue(key, a)}</td>
        <td class="num">${metricValue(key, b)}</td>
        <td class="num">${diff == null ? "—"
          : (diff > 0 ? "+" : "") + Number(diff).toFixed(dec)}</td></tr>`;
    }).join("");
    const leftPanel = data.left ? `
      <div>
        <div class="small" style="margin-bottom:6px"><strong>Baseline / left</strong>
          · ${esc(fmtDate(data.left.date))}</div>
        <video controls playsinline preload="metadata" src="${esc(abs(data.left.output_url))}"></video>
      </div>` : `<div class="muted small">No left session</div>`;
    const rightPanel = data.right ? `
      <div>
        <div class="small" style="margin-bottom:6px"><strong>Compare / right</strong>
          · ${esc(fmtDate(data.right.date))}</div>
        <video controls playsinline preload="metadata" src="${esc(abs(data.right.output_url))}"></video>
      </div>` : `<div class="muted small">No right session</div>`;

    $("#cmp-videos").innerHTML = leftPanel + rightPanel + `
      <div style="grid-column:1/-1">
        <h3 style="margin-top:16px">Metric comparison</h3>
        <div style="overflow-x:auto">
          <table class="metrics">
            <thead><tr><th>Metric</th><th class="num">Left</th><th class="num">Right</th><th class="num">Δ</th></tr></thead>
            <tbody>${changeRows}</tbody>
          </table>
        </div>
      </div>`;
  };

  leftSel.addEventListener("change", refresh);
  rightSel.addEventListener("change", refresh);
  await refresh();
}
