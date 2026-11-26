// Bridges the desktop app's own measurements into the coach engine's metric
// keys (the names used by the coach dashboard / SQLite backend).
//
// Only what this build actually measures is filled in. Anything the clip or the
// 2D pipeline cannot support stays null, and the engine skips it - we never
// invent a number to make a green light look complete.
import { findTouchdowns, quantile } from '../gait';

const median = (arr) => quantile(arr, 0.5);
const round = (v, d = 1) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
const num = (v) => (typeof v === 'number' && !Number.isNaN(v) ? v : null);

// Which engine metrics this build feeds, and from where.
export const SOURCE_NOTES = {
  cadence_spm: 'bounce / knee-peak cadence estimate',
  trunk_lean_deg: 'mean trunk lean, side view',
  knee_angle_deg: 'median knee angle at detected touchdowns',
  overstride_ratio: 'median foot-ahead-of-hip at touchdown (x leg length)',
  vertical_oscillation_pct: 'vertical bounce amplitude as % of body height',
  asymmetry_pct: 'not measured by this build (needs left/right step timing)',
  knee_asymmetry_deg: 'not measured by this build (needs both legs tracked)',
};

export function engineMetricsFrom({ wm, samples, records, footageSpeed = 1 }) {
  const metrics = {
    cadence_spm: num(wm?.cadence),
    trunk_lean_deg: round(num(wm?.trunk), 1),
    knee_angle_deg: null,
    overstride_ratio: null,
    asymmetry_pct: null,
    knee_asymmetry_deg: null,
    vertical_oscillation_pct: null,
  };

  // Foot strike angles: only from frames the gait layer classified as touchdowns.
  const sideRecords = (records || []).filter((r) => r.view === 'side' || r.view === 'oblique');
  const touchdowns = findTouchdowns(sideRecords, footageSpeed);
  if (touchdowns.length >= 3) {
    const knees = touchdowns.map((r) => r.knee).filter((v) => v != null);
    if (knees.length >= 3) metrics.knee_angle_deg = Math.round(median(knees));

    const ahead = touchdowns.map((r) => r.m?.footAhead).filter((v) => v != null);
    if (ahead.length >= 3) metrics.overstride_ratio = round(median(ahead), 2);
  }

  // Vertical oscillation: peak-to-peak bounce as a share of body height.
  const bounce = (samples || []).filter((s) => s.y != null && s.h);
  if (bounce.length >= 12) {
    const heights = bounce.map((s) => s.h).filter((v) => v > 0);
    const ys = bounce.map((s) => s.y);
    const h = median(heights);
    if (h > 0) {
      const amplitude = quantile(ys, 0.9) - quantile(ys, 0.1);
      metrics.vertical_oscillation_pct = round((amplitude / h) * 100, 1);
    }
  }

  const missing = Object.keys(metrics).filter((k) => metrics[k] == null);
  return { metrics, missing };
}

// One engine "session": the coach engine expects { id, metrics, created_at,
// is_good_form }. Trials mirror that shape so a baseline can be built from
// them exactly like the dashboard does.
export function sessionFromTrial(trial) {
  return {
    id: trial.remoteId ?? trial.id,
    remote_id: trial.remoteId ?? null,
    created_at: trial.date || new Date(trial.id || Date.now()).toISOString(),
    session_date: String(trial.date || new Date(trial.id || Date.now()).toISOString()).slice(0, 10),
    metrics: trial.metrics || {},
    is_good_form: !!trial.isGoodForm,
    source: trial.source || 'video',
  };
}
