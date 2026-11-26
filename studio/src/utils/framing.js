// Adaptive framing: decide what can honestly be measured in the CURRENT shot.
// Broadcast / phone footage zooms in and out, so every frame is classified before any angle is trusted.
//
//   mode  'full'    all four joints of the analysed side are visible
//         'upper'   shoulders/hips only (zoomed on the torso)  -> trunk lean (+ hip) + cadence
//         'lower'   hips/knees/feet only (zoomed on the legs)  -> knee / shin-foot + cadence
//         'partial' some other combination of joints
//         'front'   runner facing (front) or leaving (rear)     -> no side-plane angles; alignment + cadence
//         'elevated' high / top camera (coach override)        -> cadence + pace only
//         'tiny'    runner too small in frame                  -> pace / speed only
//         'none'    nobody usable in this frame

export const VIS_MIN = 0.5; // MediaPipe landmark visibility needed before a joint is trusted
export const TINY_BODY_H = 0.14; // body height (fraction of frame height) below which joint angles are noise
export const FRONT_RATIO = 0.65; // shoulder width / torso length above this = facing the camera
export const OBLIQUE_RATIO = 0.45; // between OBLIQUE and FRONT = 3/4 view (angles flagged approximate)

// Anthropometric segment lengths as a fraction of standing height (Winter, Biomechanics of Human Movement)
const TORSO_FRAC = 0.288; // shoulder -> hip joint
const THIGH_FRAC = 0.245; // hip -> knee
const SHIN_FRAC = 0.246; // knee -> ankle
const SHOULDER_W_FRAC = 0.259;

const visOf = (p) => (p ? (p.visibility === undefined ? 1 : p.visibility) : 0);
export const seen = (p) => visOf(p) >= VIS_MIN;

// landmarks are normalised 0..1 on BOTH axes, so x must be scaled by the frame aspect (w/h) before any
// distance or angle is computed, otherwise every angle on 16:9 footage is skewed.
export const toPx = (p, aspect) => ({ x: p.x * aspect, y: p.y });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function chooseSide(lm) {
  // fallback helper: whichever side of the body is more visible
  const score = (s) => [11, 23, 25, 27].reduce((acc, i) => acc + visOf(lm[i + s]), 0);
  return score(1) >= score(0) ? 'right' : 'left';
}

// Which way is the runner facing? Signed score: + = towards the right of the frame.
// Votes from BOTH feet (ankle -> toe), heel -> toe and nose vs shoulders; one foot alone flips with leg phase.
export function facingScore(lm) {
  let score = 0;
  for (const s of [0, 1]) {
    const toe = lm[31 + s], ankle = lm[27 + s], heel = lm[29 + s], sh = lm[11 + s];
    if (toe && ankle && seen(toe) && seen(ankle)) score += toe.x - ankle.x;
    if (toe && heel && seen(toe) && seen(heel)) score += 0.5 * (toe.x - heel.x);
    if (lm[0] && sh && seen(lm[0]) && seen(sh)) score += 0.75 * (lm[0].x - sh.x);
  }
  return score;
}

export function facingDirection(lm) {
  const sc = facingScore(lm);
  return Math.abs(sc) > 0.01 ? (sc > 0 ? 1 : -1) : null; // null = unknown
}

// Temporal smoothing so the sign of trunk lean does not flicker (call once per analysed frame; reset on camera cuts).
export function createDirTracker(decay = 0.9) {
  let acc = 0;
  return {
    update(lm) { acc = decay * acc + facingScore(lm); return Math.abs(acc) > 0.02 ? (acc > 0 ? 1 : -1) : null; },
    value() { return Math.abs(acc) > 0.02 ? (acc > 0 ? 1 : -1) : null; },
    reset() { acc = 0; },
  };
}

// Front or rear? Facing the camera, the runner's LEFT side appears on the image RIGHT.
export function frontOrRear(lm) {
  let v = 0;
  for (const [l, r] of [[11, 12], [23, 24]]) if (lm[l] && lm[r]) v += lm[l].x - lm[r].x;
  return v > 0 ? 'front' : 'rear';
}

// opts.cameraView: 'auto' | 'side' | 'front' | 'rear' | 'elevated' (coach override)
// opts.minBodyH: lower size limit used after the far-range zoom pass
export function assessFraming(lm, side = 'right', aspect = 16 / 9, opts = {}) {
  const forced = opts.cameraView && opts.cameraView !== 'auto' ? opts.cameraView : null;
  const empty = {
    mode: 'none',
    label: 'NO RUNNER',
    view: null,
    bodyH: null,
    available: { trunk: false, hip: false, knee: false, ankle: false },
    plausible: false,
    dir: null,
    approx: false,
  };
  if (!lm) return empty;

  const s = side === 'right' ? 1 : 0;
  const P = (i) => (lm[i] && seen(lm[i]) ? toPx(lm[i], aspect) : null);
  const sh = P(11 + s), hip = P(23 + s), knee = P(25 + s), ankle = P(27 + s), toe = P(31 + s);
  const shL = P(11), shR = P(12), hipL = P(23), hipR = P(24);

  const available = {
    trunk: !!(sh && hip),
    hip: !!(sh && hip && knee),
    knee: !!(hip && knee && ankle),
    ankle: !!(knee && ankle && toe),
  };
  const nAvail = Object.values(available).filter(Boolean).length;

  // ---- body height estimate (fraction of frame height) from whatever segments are visible ----
  const torsoMid =
    shL && shR && hipL && hipR
      ? dist({ x: (shL.x + shR.x) / 2, y: (shL.y + shR.y) / 2 }, { x: (hipL.x + hipR.x) / 2, y: (hipL.y + hipR.y) / 2 })
      : sh && hip
      ? dist(sh, hip)
      : null;
  const thigh = hip && knee ? dist(hip, knee) : null;
  const shin = knee && ankle ? dist(knee, ankle) : null;
  const shoulderW = shL && shR ? dist(shL, shR) : null;

  let bodyH = null;
  if (torsoMid) bodyH = torsoMid / TORSO_FRAC;
  else if (thigh) bodyH = thigh / THIGH_FRAC;
  else if (shin) bodyH = shin / SHIN_FRAC;
  else if (shoulderW) bodyH = shoulderW / SHOULDER_W_FRAC;

  // ---- viewing angle: shoulder width relative to torso length ----
  let view = 'side';
  if (shoulderW && torsoMid) {
    const ratio = shoulderW / torsoMid;
    view = ratio >= FRONT_RATIO ? frontOrRear(lm) : ratio >= OBLIQUE_RATIO ? 'oblique' : 'side';
  }
  if (forced) view = forced;
  const frontal = view === 'front' || view === 'rear';

  // ---- plausibility: reject skeletons fitted to tents, signs, partial bodies ----
  let plausible = true;
  // head-on, a lifted knee or heel is strongly foreshortened, so leg ratios only apply to other views
  if (thigh && shin && !frontal && view !== 'elevated') {
    const r = thigh / shin;
    if (r < 0.5 || r > 2.0) plausible = false;
  }
  if (torsoMid && thigh && !frontal && view !== 'elevated') {
    const r = torsoMid / thigh;
    if (r < 0.7 || r > 3.4) plausible = false;
  }
  if (nAvail === 0 && !bodyH) plausible = false;
  // running posture: shoulders must sit clearly above the hips and the torso cannot be near-horizontal.
  // (rejects people bent over, sitting, walking in groups, or skeletons fitted to non-runners)
  if (sh && hip) {
    const dy = hip.y - sh.y;
    const dx = Math.abs(hip.x - sh.x);
    const len = Math.hypot(dx, dy);
    if (len > 0 && (dy < 0.6 * len || Math.atan2(dx, Math.max(dy, 1e-6)) * 57.2958 > 55)) plausible = false;
  }

  const dir = facingDirection(lm);
  const base = { view, bodyH, available, plausible, dir, approx: view === 'oblique' };

  if (!plausible) return { ...base, mode: 'none', label: 'NO CLEAN RUNNER' };
  if (bodyH != null && bodyH < (opts.minBodyH ?? TINY_BODY_H)) return { ...base, mode: 'tiny', label: 'WIDE SHOT — PACE ONLY' };
  const noAngles = { trunk: false, hip: false, knee: false, ankle: false };
  // mode 'front' = head-on family: no side-plane angles, but alignment IS measured (see gait.js)
  if (frontal) return { ...base, mode: 'front', label: `${view.toUpperCase()} VIEW — ALIGNMENT`, available: noAngles };
  if (view === 'elevated') return { ...base, mode: 'elevated', label: 'ELEVATED VIEW — CADENCE / PACE ONLY', available: noAngles };

  let mode = 'partial';
  let label = 'PARTIAL BODY';
  if (nAvail === 4) {
    mode = 'full';
    label = view === 'oblique' ? 'FULL BODY (3/4 VIEW — APPROX)' : 'FULL BODY';
  } else if ((available.trunk || available.hip) && !(available.knee || available.ankle)) {
    mode = 'upper';
    label = 'UPPER BODY — TRUNK FOCUS';
  } else if (!available.trunk && (available.knee || available.ankle)) {
    mode = 'lower';
    label = 'LEG FOCUS — KNEE / FOOT';
  } else if (nAvail === 0) {
    mode = 'none';
    label = 'NO CLEAN RUNNER';
  }
  return { ...base, mode, label };
}

// Which of the detected people should be auto-locked after a camera cut? Largest clean, side-ish runner near centre.
export function pickBestRunner(poses, side, aspect) {
  let best = -1;
  let bestScore = -Infinity;
  poses.forEach((lm, i) => {
    const f = assessFraming(lm, side, aspect);
    if (f.mode === 'none' || f.mode === 'tiny') return;
    const hips = lm[side === 'right' ? 24 : 23];
    const cx = hips ? Math.abs(hips.x - 0.5) : 0.5;
    const score = (f.bodyH || 0) - 0.15 * cx + (f.mode === 'full' ? 0.05 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}
