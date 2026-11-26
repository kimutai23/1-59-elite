// Ported from 1:159 Elite `analysis/assess.py` - scoring and wording.
//
// Two hard rules from the brief:
// 1. Compare the athlete to their OWN baseline, never a single "ideal" runner.
// 2. Never say "injury" or "diagnosis". We say "possible risk - coach should
//    check". The coach always makes the decision.

import { ABSOLUTE, BASELINE, CUES, METRIC_ORDER, METRICS, STATUS } from './config';

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------
export function fmt(key, value) {
  if (value == null || Number.isNaN(value)) return 'not measured';
  const spec = METRICS[key] || {};
  const dec = spec.decimals ?? 1;
  return `${Number(value).toFixed(dec)} ${spec.unit || ''}`.trim();
}

// Python formats with `f"{value:+.0f}"`, which rounds halves to even. JS toFixed
// rounds them away from zero, so 6.5% would read +7% here and +6% on the
// dashboard. Match Python so both screens word the same result identically.
export function pyRound(value, decimals = 0) {
  const factor = 10 ** decimals;
  const scaled = Number((Math.abs(Number(value)) * factor).toPrecision(15));
  const floor = Math.floor(scaled);
  const rounded = Math.abs(scaled - floor - 0.5) < 1e-9 ? (floor % 2 === 0 ? floor : floor + 1) : Math.round(scaled);
  return (Number(value) < 0 ? -rounded : rounded) / factor;
}

export function signed(value, decimals = 1) {
  const n = Number(value) || 0;
  return `${n >= 0 ? '+' : ''}${pyRound(n, decimals).toFixed(decimals)}`;
}

// 'amber' | 'red' | '' - metric-specific absolute tolerances win; percentages
// are the fallback for any metric added later.
export function deltaLevel(key, deltaAbs, deltaPct) {
  const absolute = (BASELINE.absolute_deltas || {})[key];
  if (absolute) {
    if (Math.abs(deltaAbs) >= absolute.red) return 'red';
    if (Math.abs(deltaAbs) >= absolute.amber) return 'amber';
    return '';
  }
  if (deltaPct != null) {
    if (Math.abs(deltaPct) >= BASELINE.red_pct) return 'red';
    if (Math.abs(deltaPct) >= BASELINE.amber_pct) return 'amber';
  }
  return '';
}

function isWorse(key, delta) {
  const worseHigh = (METRICS[key] || {}).worse_high;
  if (worseHigh == null) return Math.abs(delta) > 0;
  return worseHigh ? delta > 0 : delta < 0;
}

// ---------------------------------------------------------------------------
// Baseline
// ---------------------------------------------------------------------------
// Priority: sessions the coach marked as "good form". Otherwise the most recent
// sessions. Both are averages, so one bad day cannot move the line much.
export function baselineFromSessions(sessions) {
  const usable = (sessions || []).filter((s) => s && s.metrics && Object.keys(s.metrics).length);
  if (!usable.length) return null;

  const good = usable.filter((s) => s.is_good_form);
  let chosen;
  let source;
  if (good.length) {
    chosen = good.slice(-BASELINE.max_sessions);
    source = 'coach-marked good form';
  } else {
    if (usable.length < BASELINE.min_sessions) return null;
    chosen = usable.slice(-BASELINE.max_sessions);
    source = `last ${chosen.length} sessions`;
  }

  const values = {};
  METRIC_ORDER.forEach((key) => {
    const nums = chosen.map((s) => s.metrics[key]).filter((v) => typeof v === 'number' && !Number.isNaN(v));
    values[key] = nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10000) / 10000 : null;
  });

  return {
    values,
    source,
    n_sessions: chosen.length,
    session_ids: chosen.map((s) => s.id),
    last_date: String(chosen[chosen.length - 1].created_at || '').slice(0, 10),
  };
}

// Per-metric change vs the baseline, classified for the UI.
export function compareToBaseline(metrics, baseline) {
  if (!baseline || !metrics) return [];
  const changes = [];
  METRIC_ORDER.forEach((key) => {
    const current = metrics[key];
    const base = baseline.values[key];
    if (current == null || base == null || base === 0) return;
    const deltaAbs = current - base;
    const deltaPct = (deltaAbs / Math.abs(base)) * 100;
    const level = deltaLevel(key, deltaAbs, deltaPct);
    const worse = isWorse(key, deltaAbs);
    changes.push({
      key,
      label: METRICS[key].short,
      unit: METRICS[key].unit,
      baseline: Math.round(base * 100) / 100,
      current: Math.round(current * 100) / 100,
      delta_abs: Math.round(deltaAbs * 100) / 100,
      delta_pct: Math.round(deltaPct * 10) / 10,
      direction: level ? (worse ? 'worse' : 'better') : 'stable',
      level,
      decimals: METRICS[key].decimals,
    });
  });
  return changes;
}

// ---------------------------------------------------------------------------
// Per-session feedback (cues)
// ---------------------------------------------------------------------------
const cue = (name, suffix = '') => ({ ...CUES[name], id: name + suffix });

function absoluteCues(metrics) {
  const found = [];
  const a = ABSOLUTE;
  const m = metrics || {};
  if (m.overstride_ratio != null && m.overstride_ratio > a.overstride_high) found.push(cue('overstride'));
  if (m.knee_angle_deg != null && m.knee_angle_deg < a.knee_angle_low_deg) found.push(cue('knee_straight'));
  if (m.trunk_lean_deg != null) {
    if (m.trunk_lean_deg > a.trunk_lean_high_deg) found.push(cue('trunk_high'));
    else if (m.trunk_lean_deg < a.trunk_lean_low_deg) found.push(cue('trunk_back'));
  }
  if (m.cadence_spm != null && m.cadence_spm < a.cadence_low_spm) found.push(cue('cadence_low'));
  if (
    (m.asymmetry_pct != null && m.asymmetry_pct > a.asymmetry_high_pct) ||
    (m.knee_asymmetry_deg != null && m.knee_asymmetry_deg > a.knee_asymmetry_high_deg)
  ) {
    found.push(cue('asymmetry'));
  }
  if (m.vertical_oscillation_pct != null && m.vertical_oscillation_pct > a.vertical_oscillation_high_pct) {
    found.push(cue('bounce_high'));
  }
  return found;
}

// Cues raised by a change vs the athlete's own baseline.
function baselineCues(changes) {
  const found = [];
  (changes || []).forEach((change) => {
    if (!change.level || change.direction !== 'worse') return;
    const name = {
      overstride_ratio: 'overstride',
      knee_angle_deg: 'knee_straight',
      trunk_lean_deg: change.delta_abs > 0 ? 'trunk_high' : 'trunk_back',
      cadence_spm: 'cadence_low',
      asymmetry_pct: 'asymmetry',
      knee_asymmetry_deg: 'asymmetry',
      vertical_oscillation_pct: 'bounce_high',
    }[change.key];
    if (!name) return;
    const c = cue(name, '_baseline');
    c.text += ` (changed ${signed(change.delta_abs, change.decimals)} ${change.unit} vs this athlete's baseline, ${signed(change.delta_pct, 0)}%).`;
    c.delta = { value: change.delta_abs, pct: change.delta_pct, unit: change.unit, decimals: change.decimals };
    found.push(c);
  });
  return found;
}

// Short summary + up to 3 coaching cues, plain English with a Swahili tip.
export function sessionFeedback(metrics, baseline) {
  const changes = compareToBaseline(metrics, baseline);

  const cues = [];
  const seen = new Set();
  baselineCues(changes).forEach((c) => {
    const name = c.id.replace('_baseline', '');
    if (seen.has(name)) return;
    seen.add(name);
    cues.push(c);
  });
  absoluteCues(metrics).forEach((c) => {
    if (seen.has(c.id)) return;
    seen.add(c.id);
    cues.push(c);
  });

  const order = { risk: 0, watch: 1, info: 2 };
  cues.sort((a, b) => (order[a.level] ?? 3) - (order[b.level] ?? 3));
  const picked = cues.slice(0, 3);

  const fallback = () => (baseline ? cue('good') : cue('no_baseline'));

  const bits = [];
  ['cadence_spm', 'knee_angle_deg', 'overstride_ratio', 'asymmetry_pct'].forEach((key) => {
    if (metrics && metrics[key] != null) bits.push(`${METRICS[key].short.toLowerCase()} ${fmt(key, metrics[key])}`);
  });
  let head = bits.length ? `Measured ${bits.join(', ')}.` : 'Metrics were limited in this clip.';

  if (baseline) {
    const worse = changes.filter((c) => c.level && c.direction === 'worse');
    if (worse.length) {
      worse.sort((a, b) => Math.abs(b.delta_pct) - Math.abs(a.delta_pct));
      const top = worse[0];
      head += ` Compared with this athlete's baseline (${baseline.source}), ${top.label.toLowerCase()} has moved ${signed(top.delta_pct, 0)}% - possible risk, coach should check.`;
    } else {
      head += " No meaningful change from this athlete's baseline - form looks steady.";
    }
  } else {
    head += ' This is the first measured session, so it becomes the starting point for comparison.';
  }

  const risks = picked.filter((c) => c.level === 'risk' || c.level === 'watch');
  if (risks.length) head += ` Suggested check: ${risks[0].text.split(' - ')[0].replace(/\.$/, '')}`;

  return { summary: head, cues: picked.length ? picked : [fallback()], changes, baseline: baseline || null };
}

// ---------------------------------------------------------------------------
// Training log helpers
// ---------------------------------------------------------------------------
const ISO = (d) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};
const shiftDays = (d, days) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

// Kilometres per 7-day block for the last 4 weeks + jump percentage.
export function weeklyLoad(logs, today = new Date()) {
  const weeks = [];
  for (let w = 0; w < 4; w += 1) {
    const start = ISO(shiftDays(today, -(7 * (w + 1) - 1)));
    const end = ISO(shiftDays(today, -(7 * w)));
    const km = (logs || []).reduce((sum, l) => {
      const date = String(l.date || '').slice(0, 10);
      if (!l.distance_km || date < start || date > end) return sum;
      return sum + Number(l.distance_km || 0);
    }, 0);
    weeks.push({ start, end, km: Math.round(km * 10) / 10 });
  }
  weeks.reverse(); // oldest first
  const thisWeek = weeks[weeks.length - 1].km;
  const previous = weeks.slice(0, -1).map((w) => w.km).filter((km) => km > 0);
  const prevAvg = previous.length ? previous.reduce((a, b) => a + b, 0) / previous.length : 0;
  const jump = prevAvg > 0 ? ((thisWeek - prevAvg) / prevAvg) * 100 : 0;
  return {
    weeks,
    this_week_km: thisWeek,
    previous_avg_km: Math.round(prevAvg * 10) / 10,
    jump_pct: Math.round(jump * 10) / 10,
  };
}

// ---------------------------------------------------------------------------
// Dashboard traffic light
// ---------------------------------------------------------------------------
const metricWeight = (key) => Number((STATUS.weights || {})[key] ?? 1.0);

// sessions: oldest first, each { id, metrics, created_at, is_good_form }
// logs:     oldest first, each { date, distance_km, effort, sleep_hours, pain, pain_location, mood }
export function athleteStatus(sessions, logs, today = new Date()) {
  const result = {
    status: 'UNKNOWN',
    reason: 'No sessions yet - film the first run to set a baseline.',
    form_points: 0,
    log_points: 0,
    contributors: [],
    latest_session_id: null,
    baseline_source: null,
  };
  if (!sessions || !sessions.length) return result;

  const latest = sessions[sessions.length - 1];
  result.latest_session_id = latest.id;
  const baseline = baselineFromSessions(sessions.slice(0, -1));
  const metrics = latest.metrics || {};
  const changes = compareToBaseline(metrics, baseline);
  result.baseline_source = baseline ? baseline.source : null;

  let formPoints = 0;
  const contributors = [];

  changes.forEach((change) => {
    if (!change.level || change.direction !== 'worse') return;
    const points = STATUS.points[change.level] * metricWeight(change.key);
    formPoints += points;
    contributors.push({
      text: `${change.label} ${signed(change.delta_abs, change.decimals)} ${change.unit} (${signed(change.delta_pct, 0)}%) vs baseline`,
      points: Math.round(points * 10) / 10,
      key: change.key,
      source: 'form',
    });
  });

  // Absolute watch-list items also count a little, so a bad first session is
  // not silently green. A metric already flagged as drifting is not counted twice.
  const cueMetrics = {
    overstride: ['overstride_ratio'],
    knee_straight: ['knee_angle_deg'],
    trunk_high: ['trunk_lean_deg'],
    trunk_back: ['trunk_lean_deg'],
    cadence_low: ['cadence_spm'],
    asymmetry: ['asymmetry_pct', 'knee_asymmetry_deg'],
    bounce_high: ['vertical_oscillation_pct'],
  };
  const flagged = new Set(changes.filter((c) => c.level && c.direction === 'worse').map((c) => c.key));
  const seen = new Set();
  absoluteCues(metrics).forEach((c) => {
    if (seen.has(c.id)) return;
    const keys = cueMetrics[c.id] || [];
    if (keys.some((k) => flagged.has(k))) return;
    seen.add(c.id);
    const weight = { overstride: 1.0, asymmetry: 1.5, knee_straight: 1.0 }[c.id] ?? 0.5;
    const points = STATUS.points.amber * weight;
    formPoints += points;
    contributors.push({
      text: `Watch-list: ${c.text.split(' - ')[0]}`,
      points: Math.round(points * 10) / 10,
      key: null,
      source: 'form',
    });
  });

  // ---- training log ----
  let logPoints = 0;
  const weekAgo = ISO(shiftDays(today, -7));
  const recentLogs = (logs || []).filter((l) => String(l.date || '').slice(0, 10) >= weekAgo);
  const painLogs = recentLogs.filter((l) => l.pain);
  if (painLogs.length) {
    logPoints += STATUS.log_points.pain;
    contributors.push({
      text: `pain reported (${painLogs[painLogs.length - 1].pain_location || 'not stated'}) on ${painLogs[painLogs.length - 1].date}`,
      points: STATUS.log_points.pain,
      source: 'log',
    });
  }

  const sleepNums = recentLogs.map((l) => l.sleep_hours).filter((v) => v != null);
  if (sleepNums.length) {
    const avgSleep = sleepNums.reduce((a, b) => a + b, 0) / sleepNums.length;
    if (avgSleep < STATUS.log_points.sleep_low_hours) {
      logPoints += STATUS.log_points.sleep_low_points;
      contributors.push({
        text: `sleep averaging ${avgSleep.toFixed(1)}h this week`,
        points: STATUS.log_points.sleep_low_points,
        source: 'log',
      });
    }
  }

  const effortNums = recentLogs.map((l) => l.effort).filter((v) => v);
  if (effortNums.length && formPoints > 0) {
    const avgEffort = effortNums.reduce((a, b) => a + b, 0) / effortNums.length;
    if (avgEffort >= STATUS.log_points.effort_high) {
      logPoints += STATUS.log_points.effort_high_points;
      contributors.push({
        text: `high effort (${Math.round(avgEffort)}/10) while form drifts`,
        points: STATUS.log_points.effort_high_points,
        source: 'log',
      });
    }
  }

  const load = weeklyLoad(logs, today);
  if (load.jump_pct >= STATUS.log_points.load_jump_pct) {
    logPoints += STATUS.log_points.load_jump_points;
    contributors.push({
      text: `weekly load up ${Math.round(load.jump_pct)}% (${load.this_week_km} km vs ${load.previous_avg_km} km average)`,
      points: STATUS.log_points.load_jump_points,
      source: 'log',
    });
  }

  const score = formPoints + logPoints;
  contributors.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    const ia = a.key && METRIC_ORDER.includes(a.key) ? METRIC_ORDER.indexOf(a.key) : 99;
    const ib = b.key && METRIC_ORDER.includes(b.key) ? METRIC_ORDER.indexOf(b.key) : 99;
    return ia - ib;
  });

  Object.assign(result, {
    form_points: Math.round(formPoints * 10) / 10,
    log_points: Math.round(logPoints * 10) / 10,
    score: Math.round(score * 10) / 10,
    contributors,
    load,
    changes,
  });

  const painRed = STATUS.pain_with_form_drift_is_red && painLogs.length > 0 && formPoints > 0;
  if (score >= STATUS.red_score || painRed) result.status = 'RED';
  else if (score >= STATUS.amber_score) result.status = 'AMBER';
  else result.status = 'GREEN';

  if (contributors.length) {
    const top = contributors.slice(0, 2);
    result.reason = top.map((c) => c.text).join('; ');
    if (painRed && !top.some((c) => c.text.includes('pain'))) {
      const last = painLogs[painLogs.length - 1];
      result.reason += `; pain reported (${last.pain_location || 'area not stated'})`;
    }
    result.reason = `${result.reason.charAt(0).toUpperCase()}${result.reason.slice(1)} - coach should check.`;
  } else if (result.status === 'GREEN') {
    result.reason = baseline
      ? "Form stable vs this athlete's baseline; training log looks normal."
      : 'Baseline recorded. Keep filming weekly to spot changes.';
  }

  result.reason = result.reason.replace(/\.\./g, '.');
  return result;
}
