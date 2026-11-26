// Running dynamics: per-frame measurements for SIDE and FRONT/REAR views, whole-clip summary,
// timestamped observation log and across-session training response.
// All values are 2D image-plane estimates. Nothing here is reported unless the shot allows it.
import { toPx, seen } from './framing';
import { cadenceFromBounce } from './motion';

// STARTER flag limits - not validated, to be set with the coach.
export const LIMITS = {
  lateralLeanDeg: 5, // |median sideways trunk lean|
  crossoverShare: 0.4, // share of stance frames with the foot on/over the midline
  armCrossShare: 0.5, // share of frames with a wrist across the body midline
  cadenceDrop: 5, // spm, start of clip vs end
  trunkDriftDeg: 4, // start of clip vs end
};

const deg = (r) => (r * 180) / Math.PI;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const quantile = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  const i = (s.length - 1) * p;
  return s[Math.floor(i)] + (s[Math.ceil(i)] - s[Math.floor(i)]) * (i - Math.floor(i));
};
const median = (a) => quantile(a, 0.5);

function interior(a, b, c) {
  const m = dist(a, b) * dist(c, b);
  if (!m) return null;
  return deg(Math.acos(Math.min(1, Math.max(-1, ((a.x - b.x) * (c.x - b.x) + (a.y - b.y) * (c.y - b.y)) / m))));
}

// ---------- one frame ----------
export function measureFrame(lm, framing, side = 'right', aspect = 16 / 9, dir = null) {
  if (!lm || !framing || framing.mode === 'none' || framing.mode === 'tiny') return null;
  if (framing.view === 'elevated') return null;
  const P = (i) => (lm[i] && seen(lm[i]) ? toPx(lm[i], aspect) : null);
  const m = {};

  if (framing.view === 'front' || framing.view === 'rear') {
    const shL = P(11), shR = P(12), hipL = P(23), hipR = P(24);
    if (!(hipL && hipR && shL && shR)) return null;
    // image direction of the RUNNER'S right (works facing towards or away from the camera)
    const right = Math.sign(hipR.x - hipL.x) || Math.sign(shR.x - shL.x) || 1;
    const hipC = mid(hipL, hipR), shC = mid(shL, shR);
    const hipW = Math.abs(hipR.x - hipL.x);
    const torso = dist(shC, hipC);
    if (!torso || hipW < 0.15 * torso) return null;
    m.pelvisTilt = deg(Math.atan2(hipR.y - hipL.y, hipW)); // + = right hip lower
    m.shoulderTilt = deg(Math.atan2(shR.y - shL.y, Math.abs(shR.x - shL.x) || 1e-6));
    m.lateralLean = deg(Math.atan2((shC.x - hipC.x) * right, hipC.y - shC.y)); // + = towards runner's right

    const aL = P(27), aR = P(28);
    if (aL && aR && Math.abs(aL.y - aR.y) > 0.12 * torso) {
      const stance = aR.y > aL.y ? 'R' : 'L'; // lower foot in the image = supporting foot
      const own = stance === 'R' ? right : -right;
      const ankle = stance === 'R' ? aR : aL;
      const knee = P(stance === 'R' ? 26 : 25);
      const hip = stance === 'R' ? hipR : hipL;
      m.stance = stance;
      m.stepOffset = ((ankle.x - hipC.x) * own) / hipW; // <= 0 means on / across the midline
      if (knee && ankle.y > hip.y) {
        const lineX = hip.x + ((knee.y - hip.y) / (ankle.y - hip.y)) * (ankle.x - hip.x);
        m.kneeIn = ((lineX - knee.x) * own) / hipW; // + = knee inside the hip-ankle line
      }
    }
    for (const [key, i, s] of [['armCrossL', 15, -1], ['armCrossR', 16, 1]]) {
      const w = P(i);
      if (w) m[key] = (w.x - shC.x) * right * s < 0 ? 1 : 0;
    }
    return m;
  }

  // side / 3-4 view
  const s = side === 'right' ? 1 : 0;
  const d = dir || framing.dir;
  const sh = P(11 + s), el = P(13 + s), wr = P(15 + s), hip = P(23 + s), knee = P(25 + s), ankle = P(27 + s), ear = P(7 + s);
  if (sh && el && wr) m.elbow = interior(sh, el, wr);
  if (d) {
    if (ear && sh && ear.y < sh.y) m.headFwd = deg(Math.atan2((ear.x - sh.x) * d, sh.y - ear.y));
    if (hip && knee) m.thigh = deg(Math.atan2((knee.x - hip.x) * d, knee.y - hip.y)); // + = knee in front of hip
    if (hip && knee && ankle) {
      const leg = dist(hip, knee) + dist(knee, ankle);
      if (leg) {
        m.footDrop = (ankle.y - hip.y) / leg;
        m.footAhead = ((ankle.x - hip.x) * d) / leg;
        m.shin = deg(Math.atan2((ankle.x - knee.x) * d, ankle.y - knee.y)); // + = foot in front of knee
      }
    }
  }
  return Object.keys(m).length ? m : null;
}

export function makeRecord(t, ev, bounce, videoHeight, m) {
  const f = ev?.framing;
  const j = ev?.joints || {};
  return {
    t, mode: f?.mode || 'none', view: f?.mode === 'none' ? null : f?.view || null,
    bodyPx: f?.bodyH ? f.bodyH * videoHeight : null,
    trunk: j.trunk?.angle ?? null, hip: j.hip?.angle ?? null, knee: j.knee?.angle ?? null, ankle: j.ankle?.angle ?? null,
    y: bounce?.y ?? null, h: bounce?.h ?? null, m: m || null,
  };
}

// Estimated touchdowns (analysed leg, side view). Anchor = the foot's furthest forward reach in each stride;
// touchdown = first frame from there (within 0.25 s) where the foot has essentially come down. Not validated
// against force plates or high-speed video, so always reported with Low confidence.
export function findTouchdowns(records, footageSpeed = 1) {
  const r = records.filter((x) => x.m && x.m.footDrop != null);
  if (r.length < 15) return [];
  const ahead = r.map((x) => x.m.footAhead);
  const reach = quantile(ahead, 0.95) - quantile(ahead, 0.05);
  const drops = r.map((x) => x.m.footDrop);
  const range = quantile(drops, 0.95) - quantile(drops, 0.05);
  if (reach < 0.2) return [];
  const real = (a, b) => (b.t - a.t) * footageSpeed;
  const out = [];
  let lastPeak = null;
  for (let i = 0; i < r.length; i++) {
    if (ahead[i] <= 0) continue;
    // must be the furthest-forward frame within +/-0.2 s, with footage on both sides
    let a = i, b = i, isPeak = true;
    while (a > 0 && real(r[a - 1], r[i]) <= 0.2) a--;
    while (b < r.length - 1 && real(r[i], r[b + 1]) <= 0.2) b++;
    if (real(r[a], r[i]) < 0.08 || real(r[i], r[b]) < 0.08) continue;
    for (let k = a; k <= b; k++) if (ahead[k] > ahead[i]) { isPeak = false; break; }
    if (!isPeak || (lastPeak && real(lastPeak, r[i]) < 0.4)) continue;
    lastPeak = r[i];
    let end = i;
    while (end < r.length - 1 && real(r[i], r[end + 1]) <= 0.25 && real(r[end], r[end + 1]) <= 0.12) end++;
    const low = Math.max(...drops.slice(i, end + 1));
    for (let k = i; k <= end; k++) if (drops[k] >= low - 0.15 * range) { out.push(r[k]); break; }
  }
  return out;
}

const round = (v, d = 0) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

export function confidenceFor(n, bodyPx, oblique = false) {
  let c = n >= 60 && bodyPx >= 250 ? 'High' : n >= 25 && bodyPx >= 130 ? 'Medium' : 'Low';
  if (oblique && c === 'High') c = 'Medium';
  return c;
}

function row(label, records, get, unit, { d = 0, minN = 8, why, cap } = {}) {
  const used = records.filter((r) => get(r) != null);
  if (used.length < minN) return { label, value: null, reason: why || 'Not visible long enough', n: used.length };
  const v = used.map(get);
  const px = median(used.map((r) => r.bodyPx || 0));
  const oblique = used.filter((r) => r.view === 'oblique').length > used.length / 2;
  let confidence = confidenceFor(used.length, px, oblique);
  if (cap === 'Medium' && confidence === 'High') confidence = 'Medium';
  if (cap === 'Low') confidence = 'Low';
  return { label, value: round(median(v), d), low: round(quantile(v, 0.1), d), high: round(quantile(v, 0.9), d), unit, n: used.length, confidence };
}

// Cadence per continuous stretch of footage; footageSpeed < 1 means the clip is slow motion.
export function cadenceOver(records, footageSpeed = 1) {
  const pts = records.filter((r) => r.y != null && r.h).map((r) => ({ t: r.t * footageSpeed, y: r.y, h: r.h }));
  return cadenceFromBounce(pts);
}

// Share of frames where a 0/1 or boolean test is true
const share = (rs, get) => {
  const v = rs.map(get).filter((x) => x != null);
  return v.length ? { s: v.filter(Boolean).length / v.length, n: v.length } : null;
};

export function frontalSummary(records) {
  const fr = records.filter((r) => r.m && r.m.pelvisTilt != null);
  if (fr.length < 8) return null;
  const R = fr.filter((r) => r.m.stance === 'R'), L = fr.filter((r) => r.m.stance === 'L');
  // Pelvic ROCK = tilt in left stance minus tilt in right stance (total of both drops). A constant camera
  // tilt cancels. One camera cannot split it into left vs right drop, so no per-side figure is given.
  const rock = R.length >= 8 && L.length >= 8 ? median(L.map((r) => r.m.pelvisTilt)) - median(R.map((r) => r.m.pelvisTilt)) : null;
  return {
    frames: fr, R, L, rock,
    crossR: share(R, (r) => r.m.stepOffset <= 0), crossL: share(L, (r) => r.m.stepOffset <= 0),
    armR: share(fr, (r) => r.m.armCrossR), armL: share(fr, (r) => r.m.armCrossL),
    lean: median(fr.map((r) => r.m.lateralLean)),
  };
}

// ---------- whole-clip report ----------
export function summarize(records, { footageSpeed = 1 } = {}) {
  const side = records.filter((r) => r.view === 'side' || r.view === 'oblique');
  const frontal = records.filter((r) => r.view === 'front' || r.view === 'rear');
  const noSide = 'Needs a side view';
  const noFront = 'Needs a front or rear view';
  const M = (k) => (r) => r.m?.[k];
  const sections = [];

  const cad = cadenceOver(records, footageSpeed);
  const bpx = records.filter((r) => r.bodyPx).map((r) => r.bodyPx);
  const dyn = [
    cad != null
      ? { label: 'Cadence', value: cad, unit: ' spm', n: records.filter((r) => r.y != null).length, confidence: confidenceFor(records.filter((r) => r.y != null).length, bpx.length ? median(bpx) : 0) }
      : { label: 'Cadence', value: null, reason: 'No steady bounce found (too short, interrupted, or slow-motion footage not declared)' },
  ];
  const td = findTouchdowns(side, footageSpeed);
  dyn.push(row('Foot ahead of hip at touchdown (% leg length)', td, (r) => r.m.footAhead * 100, '%', { minN: 3, cap: 'Low', why: side.length ? 'Fewer than 3 clear touchdowns' : noSide }));
  dyn.push(row('Shin angle at touchdown (+ = foot ahead of knee)', td, (r) => r.m.shin, '°', { minN: 3, cap: 'Low', why: side.length ? 'Fewer than 3 clear touchdowns' : noSide }));
  dyn.push({ label: 'Ground contact time / flight time', value: null, reason: 'Not reported: ordinary 25-60 fps video is too coarse. Use high-frame-rate footage or a sensor' });
  sections.push({ title: 'Running dynamics', rows: dyn });

  const why = side.length ? undefined : noSide;
  sections.push({
    title: 'Side view: posture, legs, arms',
    rows: [
      row('Trunk lean (+ = forward)', side, (r) => r.trunk, '°', { why }),
      row('Head position (ear ahead of shoulder, from vertical)', side, M('headFwd'), '°', { why }),
      row('Elbow angle', side, M('elbow'), '°', { why }),
      row('Hip angle', side, (r) => r.hip, '°', { why }),
      row('Knee angle', side, (r) => r.knee, '°', { why }),
      row('Shin-foot angle', side, (r) => r.ankle, '°', { why }),
      row('Thigh swing (+ forward / - back)', side, M('thigh'), '°', { why }),
    ],
  });

  const f = frontalSummary(frontal);
  const fwhy = frontal.length ? undefined : noFront;
  const pct = (label, x) => (x && x.n >= 8
    ? { label, value: Math.round(x.s * 100), unit: '% of frames', n: x.n, confidence: confidenceFor(x.n, median(frontal.map((r) => r.bodyPx || 0))) }
    : { label, value: null, reason: fwhy || 'Not visible long enough' });
  sections.push({
    title: 'Front / rear view: alignment and symmetry',
    rows: [
      row("Sideways trunk lean (+ = runner's right; includes camera tilt)", frontal, M('lateralLean'), '°', { d: 1, why: fwhy, cap: 'Low' }),
      row('Shoulder tilt (+ = right lower; includes camera tilt)', frontal, M('shoulderTilt'), '°', { d: 1, why: fwhy, cap: 'Low' }),
      f?.rock != null
        ? { label: 'Pelvic rock, left vs right stance (+ = opposite hip drops)', value: round(f.rock, 1), unit: '°', n: f.R.length + f.L.length, confidence: 'Low' }
        : { label: 'Pelvic rock, left vs right stance', value: null, reason: fwhy || 'Not enough clear stance frames on both legs' },
      row('Right foot distance from midline (hip widths)', frontal.filter((r) => r.m?.stance === 'R'), M('stepOffset'), '', { d: 2, why: fwhy, cap: 'Medium' }),
      row('Left foot distance from midline (hip widths)', frontal.filter((r) => r.m?.stance === 'L'), M('stepOffset'), '', { d: 2, why: fwhy, cap: 'Medium' }),
      row('Stance knee inward of hip-ankle line (hip widths)', frontal, M('kneeIn'), '', { d: 2, why: fwhy, cap: 'Low' }),
      pct('Right foot on/over midline', f?.crossR),
      pct('Left foot on/over midline', f?.crossL),
      pct('Right wrist across body', f?.armR),
      pct('Left wrist across body', f?.armL),
    ],
  });

  const usable = records.filter((r) => r.mode !== 'none').length;
  const count = (fn) => records.filter(fn).length;
  return {
    sections,
    coverage: {
      frames: records.length,
      usable,
      side: side.length,
      frontal: frontal.length,
      tiny: count((r) => r.mode === 'tiny'),
      start: records[0]?.t ?? 0,
      end: records[records.length - 1]?.t ?? 0,
    },
  };
}

// ---------- timestamped observations ----------
export function segmentShots(records, maxGap = 0.5) {
  const segs = [];
  for (const r of records) {
    const kind = r.mode === 'none' ? 'no clean view' : r.mode === 'tiny' ? 'far (pace only)' : r.view === 'oblique' ? '3/4 view' : `${r.view} view`;
    const last = segs[segs.length - 1];
    if (last && last.kind === kind && r.t - last.t1 <= maxGap) { last.t1 = r.t; last.rs.push(r); }
    else segs.push({ kind, t0: r.t, t1: r.t, rs: [r] });
  }
  return segs;
}

export function observations(records, config, { footageSpeed = 1, win = 3 } = {}) {
  const found = [];
  if (!records.length) return found;
  const end = records[records.length - 1].t;
  for (let s = records[0].t; s < end; s += win) {
    const w = records.filter((r) => r.t >= s && r.t < s + win);
    if (w.length < 10) continue;
    const add = (key, title, value, rs) => found.push({ key, title, value, t0: rs[0].t, t1: rs[rs.length - 1].t, n: rs.length, confidence: confidenceFor(rs.length, median(rs.map((r) => r.bodyPx || 0))) });
    const range = (key, label, lo, hi) => {
      const rs = w.filter((r) => r[key] != null && (r.view === 'side' || r.view === 'oblique'));
      if (rs.length < 10) return;
      const v = median(rs.map((r) => r[key]));
      if (v < lo) add(`${key}-low`, `${label} below target (${lo}-${hi}°)`, `${Math.round(v)}°`, rs);
      else if (v > hi) add(`${key}-high`, `${label} above target (${lo}-${hi}°)`, `${Math.round(v)}°`, rs);
    };
    // only trunk lean is range-checked per window: it is steady through the stride, joint angles are not
    range('trunk', 'Trunk lean', config.trunkMin, config.trunkMax);
    const f = frontalSummary(w);
    if (f) {
      if (Math.abs(f.lean) >= LIMITS.lateralLeanDeg) add(`lean-${Math.sign(f.lean)}`, `Trunk reads as leaning to runner's ${f.lean > 0 ? 'right' : 'left'} (check camera is level)`, `${Math.abs(f.lean).toFixed(1)}°`, f.frames);
      for (const [k, name, x] of [['crossR', 'Right', f.crossR], ['crossL', 'Left', f.crossL]])
        if (x && x.n >= 8 && x.s >= LIMITS.crossoverShare) add(k, `${name} foot landing on/over the midline`, `${Math.round(x.s * 100)}% of stance frames`, f.frames);
      for (const [k, name, x] of [['armR', 'Right', f.armR], ['armL', 'Left', f.armL]])
        if (x && x.n >= 10 && x.s >= LIMITS.armCrossShare) add(k, `${name} arm swinging across the body`, `${Math.round(x.s * 100)}% of frames`, f.frames);
    }
  }
  // merge neighbouring windows that show the same thing
  const merged = [];
  for (const o of found.sort((a, b) => a.key.localeCompare(b.key) || a.t0 - b.t0)) {
    const last = merged[merged.length - 1];
    if (last && last.key === o.key && o.t0 - last.t1 <= 1) {
      if (o.n > last.peakN) { last.value = o.value; last.confidence = o.confidence; last.peakN = o.n; }
      last.t1 = o.t1; last.n += o.n;
    } else merged.push({ ...o, peakN: o.n });
  }

  // drift: first third vs last third of the analysed footage
  const span = end - records[0].t;
  if (span >= 12) {
    const a = records.filter((r) => r.t < records[0].t + span / 3), b = records.filter((r) => r.t > end - span / 3);
    const drift = (key, title, va, vb, unit, test, n) => {
      if (va != null && vb != null && test(vb - va)) merged.push({ key, title, value: `${Math.round(va)}${unit} → ${Math.round(vb)}${unit}`, t0: records[0].t, t1: end, n, confidence: 'Medium' });
    };
    drift('cad-drift', 'Cadence fell during the clip', cadenceOver(a, footageSpeed), cadenceOver(b, footageSpeed), ' spm', (x) => x <= -LIMITS.cadenceDrop, a.length + b.length);
    const tm = (rs) => { const v = rs.filter((r) => r.trunk != null && r.view === 'side').map((r) => r.trunk); return v.length >= 25 ? median(v) : null; };
    drift('trunk-drift', 'Trunk lean changed during the clip (check camera angle too)', tm(a), tm(b), '°', (x) => Math.abs(x) >= LIMITS.trunkDriftDeg, a.length + b.length);
  }
  return merged.sort((a, b) => a.t0 - b.t0).map(({ peakN, ...o }) => o);
}

// ---------- training response across saved sessions ----------
// Flags "no measurable change" for the COACH to review. It cannot say why, and it is not a medical judgement.
export function trainingResponse(trials, { minSessions = 4, threshold = 0.01 } = {}) {
  const timed = (trials || []).filter((t) => t.avgSpeed > 0 && t.distance > 0);
  const latest = timed[timed.length - 1];
  const same = latest ? timed.filter((t) => Math.abs(t.distance - latest.distance) <= 0.02 * latest.distance) : [];
  const days = new Set(same.map((t) => String(t.date).slice(0, 10))).size;
  if (same.length < minSessions || days < minSessions) {
    return { status: 'insufficient', message: `Needs timed trials (Race Clock) over the same distance on ${minSessions} different days. Have ${days}.` };
  }
  const k = Math.min(3, Math.floor(same.length / 2));
  const avg = (a) => a.reduce((s, t) => s + t.avgSpeed, 0) / a.length;
  const change = avg(same.slice(-k)) / avg(same.slice(0, k)) - 1;
  const status = change > threshold ? 'improving' : change < -threshold ? 'declining' : 'flat';
  const word = { improving: 'Faster', declining: 'Slower', flat: 'No measurable change - coach review' }[status];
  return { status, change, sessions: same.length, message: `${word}: ${(change * 100).toFixed(1)}% speed, latest ${k} vs first ${k} of ${same.length} sessions over ${latest.distance} m. Compare only similar effort and conditions.` };
}

export function reportToCsv(report, obs, footageSpeed = 1) {
  const q = (v) => { let s = String(v ?? ''); if (/^[=+@]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
  const lines = [['Section', 'Measure', 'Median', 'Low (10th)', 'High (90th)', 'Unit', 'Frames', 'Data strength', 'Note']];
  report.sections.forEach((s) => s.rows.forEach((r) => lines.push([s.title, r.label, r.value, r.low, r.high, r.unit, r.n, r.confidence, r.reason])));
  lines.push([], ['Observation', 'Value', 'Video start (s)', 'Video end (s)', 'Frames', 'Confidence']);
  obs.forEach((o) => lines.push([o.title, o.value, o.t0.toFixed(2), o.t1.toFixed(2), o.n, o.confidence]));
  lines.push([], ['Footage speed', footageSpeed], ['Note', '2D video estimates. Flag limits are starter values, not validated.']);
  return lines.map((l) => l.map(q).join(',')).join('\n');
}
