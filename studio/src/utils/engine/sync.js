// Optional link to the 1:159 Elite SQLite backend (elite159/backend, FastAPI).
//
// The desktop app stays fully usable on a stage laptop with no server: every
// trial is saved to localStorage first, and this module mirrors it to the
// backend when `http://127.0.0.1:8000` answers. If the backend is down, the
// calls resolve as "offline" and nothing breaks.
// Served over http(s) - by the backend, or by Vite which proxies /api and
// /media to it - the API is same-origin. Electron loads from file://, so it
// talks to the local backend on :8000. VITE_API_BASE overrides both.
const SAME_ORIGIN = typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol);
const DEFAULT_BASE = SAME_ORIGIN ? '/api' : 'http://127.0.0.1:8000/api';
export const API_BASE = (import.meta.env.VITE_API_BASE || DEFAULT_BASE).replace(/\/$/, '');

// Generous: while the pose model loads, the page can be busy for seconds and a
// short timeout would wrongly report the backend as offline.
const TIMEOUT_MS = 6000;

async function request(path, { method = 'GET', body, timeout = TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`${res.status} ${text.slice(0, 160)}`);
    }
    if (res.status === 204) return null;
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// Cached so we do not probe on every render.
let probe = { at: 0, online: false, app: null, metrics: [] };

export async function health({ force = false } = {}) {
  if (!force && Date.now() - probe.at < 15000) return probe;
  try {
    const data = await request('/health', { timeout: 4000 });
    probe = { at: Date.now(), online: data?.status === 'ok', app: data?.app || null, metrics: data?.metrics || [] };
  } catch {
    probe = { at: Date.now(), online: false, app: null, metrics: [] };
  }
  return probe;
}

// Looks the athlete up by name. Only saving data (`create: true`) may add a new
// athlete to the squad - just opening the studio or typing a name must not.
async function athleteId(name, { create = false } = {}) {
  const wanted = String(name || '').trim();
  if (!wanted) throw new Error('athlete name required');
  const list = await request('/athletes');
  const hit = (list || []).find((a) => String(a.name).trim().toLowerCase() === wanted.toLowerCase());
  if (hit) return hit.id;
  if (!create) return null;
  const created = await request('/athletes', { method: 'POST', body: { name: wanted } });
  return created.id;
}

// The squad on the server, for the studio's athlete picker. [] when offline.
export async function listAthletes() {
  try {
    const list = await request('/athletes');
    return (list || []).map((a) => ({ id: a.id, name: a.name, event: a.event || '' }));
  } catch {
    return [];
  }
}

// Push one saved trial. Returns { online, remoteId }.
export async function mirrorSession(athleteName, session) {
  try {
    const id = await athleteId(athleteName, { create: true });
    const saved = await request(`/athletes/${id}/sessions/client`, {
      method: 'POST',
      body: {
        metrics: session.metrics || {},
        summary: session.summary || '',
        cues: session.cues || [],
        session_date: session.session_date,
        duration_s: session.duration_s ?? null,
        source: session.source || 'desktop',
        client_id: session.id,
      },
    });
    return { online: true, remoteId: saved?.session?.id ?? null };
  } catch {
    return { online: false, remoteId: null };
  }
}

// Sessions + logs already on the server for this athlete (read side).
export async function pullAthlete(athleteName) {
  try {
    const id = await athleteId(athleteName);
    if (id == null) {
      // backend is up, this name is just not in the squad (yet)
      return { online: true, athleteId: null, sessions: [], logs: [], status: null, load: null };
    }
    const detail = await request(`/athletes/${id}`);
    return {
      online: true,
      athleteId: id,
      sessions: detail?.sessions || [],
      logs: detail?.logs || [],
      status: detail?.status || null,
      load: detail?.load || null,
    };
  } catch {
    return { online: false, athleteId: null, sessions: [], logs: [], status: null, load: null };
  }
}

export async function pushLog(athleteName, log) {
  try {
    const id = await athleteId(athleteName, { create: true });
    return { online: true, result: await request(`/athletes/${id}/logs`, { method: 'POST', body: log }) };
  } catch {
    return { online: false, result: null };
  }
}

export async function setGoodForm(remoteId, value) {
  try {
    return { online: true, result: await request(`/sessions/${remoteId}/good-form`, { method: 'POST', body: { value } }) };
  } catch {
    return { online: false, result: null };
  }
}

// Turn a backend session into the trial shape the app already stores.
export function trialFromRemote(session) {
  return {
    id: `remote-${session.id}`,
    remoteId: session.id,
    label: `Session ${String(session.session_date || session.created_at || '').slice(0, 10)}`,
    date: session.created_at,
    index: null,
    rows: [],
    duration: session.duration_s ?? 0,
    metrics: session.metrics || {},
    isGoodForm: !!session.is_good_form,
    summary: session.summary || '',
    source: 'server',
  };
}
