// Multi-runner helpers: pick one runner by click, keep following that same
// person, and clean up the raw MediaPipe landmarks for that runner.
//
//   pickPoseAt      which detected pose did the coach click?
//   trackPose       follow the chosen runner frame to frame (motion-predicted)
//   createPoseFilter  per-runner landmark cleanup:
//                     - near/far leg (and arm) label swaps are undone
//                     - One Euro smoothing relative to the hips, in body units:
//                       still joints stop jittering, fast feet do not lag
//                     - a joint hidden for a moment holds its place briefly

export function hipCenter(lm) {
  const a = lm[23];
  const b = lm[24];
  if (a && b) return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const box = poseBox(lm);
  return box ? { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 } : { x: 0.5, y: 0.5 };
}

// Normalised bounding box (0..1) around the visible landmarks of one pose
export function poseBox(lm, pad = 0.02) {
  const pts = lm.filter((p) => p && (p.visibility === undefined || p.visibility > 0.3));
  if (pts.length < 4) return null;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return {
    x0: Math.min(...xs) - pad,
    y0: Math.min(...ys) - pad,
    x1: Math.max(...xs) + pad,
    y1: Math.max(...ys) + pad,
  };
}

// Which detected runner did the coach click? (normalised click position)
export function pickPoseAt(poses, nx, ny) {
  let best = -1;
  let bestArea = Infinity;
  poses.forEach((lm, i) => {
    const b = poseBox(lm);
    if (!b) return;
    if (nx >= b.x0 && nx <= b.x1 && ny >= b.y0 && ny <= b.y1) {
      const area = (b.x1 - b.x0) * (b.y1 - b.y0);
      if (area < bestArea) {
        bestArea = area;
        best = i;
      }
    }
  });
  if (best >= 0) return best;

  // fall back to the nearest runner if the click was just outside a box
  let bestD = 0.15;
  poses.forEach((lm, i) => {
    const c = hipCenter(lm);
    const d = Math.hypot(c.x - nx, c.y - ny);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

// ---------------------------------------------------------------------------
// Following the chosen runner
// ---------------------------------------------------------------------------

// anchor for a freshly picked runner (click or auto-lock)
export function makeAnchor(lm) {
  const c = hipCenter(lm);
  const b = poseBox(lm);
  return { x: c.x, y: c.y, scale: b ? b.y1 - b.y0 : undefined, vx: 0, vy: 0 };
}

// Move an existing anchor onto `lm`, keeping a smoothed per-frame velocity so
// the next frame can be predicted (runners move steadily across the shot).
export function followAnchor(anchor, lm) {
  const next = makeAnchor(lm);
  if (!anchor) return next;
  const k = 0.4;
  next.vx = (anchor.vx || 0) * (1 - k) + (next.x - anchor.x) * k;
  next.vy = (anchor.vy || 0) * (1 - k) + (next.y - anchor.y) * k;
  // a jump far beyond the usual step (seek, re-acquire) is not velocity
  if (Math.hypot(next.vx, next.vy) > 0.08) { next.vx = 0; next.vy = 0; }
  return next;
}

// Follow the chosen runner: the pose nearest to where the runner should be now
// (last position + velocity), within a search radius that scales with the
// runner's size, with a SIZE check so a runner in the background (very
// different size) is not mistaken for the chosen one when they cross.
// Returns index -1 when nobody is close enough (runner lost / occluded).
export function trackPose(poses, anchor, maxJump = 0.25) {
  const px = anchor.x + (anchor.vx || 0);
  const py = anchor.y + (anchor.vy || 0);
  // ~1.2 body heights per frame at most, never more than maxJump
  const gate = Number.isFinite(maxJump) && anchor.scale
    ? Math.min(maxJump, Math.max(0.05, anchor.scale * 1.2))
    : maxJump;
  let best = -1;
  let bestCost = Infinity;
  poses.forEach((lm, i) => {
    const c = hipCenter(lm);
    const d = Math.hypot(c.x - px, c.y - py);
    if (d > gate) return;
    let cost = d;
    if (anchor.scale) {
      const b = poseBox(lm);
      const sc = b ? b.y1 - b.y0 : null;
      if (sc) {
        const ratio = sc / anchor.scale;
        if (ratio < 0.5 || ratio > 2) return; // wildly different size = different person
        cost += 0.1 * Math.abs(Math.log(ratio));
      }
    }
    if (cost < bestCost) {
      bestCost = cost;
      best = i;
    }
  });
  if (best < 0) {
    // keep coasting on the predicted position for a moment
    return { index: -1, anchor: { ...anchor, x: px, y: py, vx: (anchor.vx || 0) * 0.8, vy: (anchor.vy || 0) * 0.8 } };
  }
  return { index: best, anchor: followAnchor(anchor, poses[best]) };
}

// ---------------------------------------------------------------------------
// Landmark cleanup for the tracked runner
// ---------------------------------------------------------------------------

// Kept for callers that want a plain fixed-weight blend.
export function smoothLandmarks(previous, current, alpha = 0.65) {
  if (!previous || !current) return current;
  const weight = Math.max(0, Math.min(1, alpha));
  return current.map((point, index) => {
    const old = previous[index];
    if (!point || !old || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
        !Number.isFinite(old.x) || !Number.isFinite(old.y)) return point;

    const oldVisibility = old.visibility ?? 1;
    const newVisibility = point.visibility ?? 1;
    if (oldVisibility < 0.3 || newVisibility < 0.3) return point;

    const visibility = point.visibility === undefined && old.visibility === undefined
      ? undefined
      : oldVisibility + (newVisibility - oldVisibility) * weight;
    return {
      ...point,
      x: old.x + (point.x - old.x) * weight,
      y: old.y + (point.y - old.y) * weight,
      ...(visibility === undefined ? {} : { visibility }),
    };
  });
}

const seen = (p, min = 0.3) => p && Number.isFinite(p.x) && Number.isFinite(p.y) &&
  (p.visibility === undefined || p.visibility >= min);

// Left/right landmark pairs. The whole lower body swaps together (MediaPipe
// mislabels the near and far leg as a unit); arms are judged separately.
const LEG_SWAP = [[23, 24], [25, 26], [27, 28], [29, 30], [31, 32]];
const LEG_JUDGE = [[25, 26], [27, 28], [29, 30], [31, 32]]; // hips overlap side-on: no signal
const ARM_SWAP = [[13, 14], [15, 16]];

// Relative to the hip centre, so the runner moving across the frame does not count.
function swapCost(cur, ref, curC, refC, pairs, swapped) {
  let cost = 0;
  let n = 0;
  for (const [a, b] of pairs) {
    for (const [i, j] of [[a, b], [b, a]]) {
      const src = cur[swapped ? j : i];
      const dst = ref[i];
      if (!seen(src) || !seen(dst)) continue;
      cost += Math.hypot((src.x - curC.x) - (dst.x - refC.x), (src.y - curC.y) - (dst.y - refC.y));
      n += 1;
    }
  }
  return n >= 2 ? cost / n : null;
}

/** Undo near/far label swaps against the previous cleaned pose. */
export function fixSideSwaps(cur, ref) {
  if (!cur || !ref) return { pose: cur, swappedLegs: false, swappedArms: false };
  const out = cur.slice();
  const c0 = hipCenter(cur);
  const c1 = hipCenter(ref);
  const decide = (judge, swapPairs) => {
    const straight = swapCost(cur, ref, c0, c1, judge, false);
    const crossed = swapCost(cur, ref, c0, c1, judge, true);
    // only swap on a clear win, so a genuine leg crossing (mid-stance) is left alone
    if (straight == null || crossed == null || crossed >= straight * 0.6) return false;
    for (const [a, b] of swapPairs) {
      out[a] = cur[b];
      out[b] = cur[a];
    }
    return true;
  };
  const swappedLegs = decide(LEG_JUDGE, LEG_SWAP);
  const swappedArms = decide(ARM_SWAP, ARM_SWAP);
  return { pose: out, swappedLegs, swappedArms };
}

// One Euro filter (Casiez, Roussel & Vogel, CHI 2012): a low-pass whose cutoff
// rises with speed - heavy smoothing when still, almost none when moving fast.
const alphaFor = (cutoff, dt) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

function oneEuro(state, x, dt, minCutoff, beta, dCutoff = 1.0) {
  if (!state.init) {
    state.init = true;
    state.x = x;
    state.dx = 0;
    return x;
  }
  const dx = (x - state.x) / dt;
  state.dx += alphaFor(dCutoff, dt) * (dx - state.dx);
  const cutoff = minCutoff + beta * Math.abs(state.dx);
  state.x += alphaFor(cutoff, dt) * (x - state.x);
  return state.x;
}

function torsoLength(lm) {
  if (![11, 12, 23, 24].every((i) => seen(lm[i]))) return null;
  const sx = (lm[11].x + lm[12].x) / 2;
  const sy = (lm[11].y + lm[12].y) / 2;
  const hx = (lm[23].x + lm[24].x) / 2;
  const hy = (lm[23].y + lm[24].y) / 2;
  const d = Math.hypot(sx - hx, sy - hy);
  return d > 1e-3 ? d : null;
}

/**
 * Per-runner landmark cleanup. Call `apply(rawLandmarks, timeSeconds)` once per
 * new frame; call `reset()` after a seek, a camera cut or a new runner.
 * Speeds are measured in torso lengths per second, so the same settings work
 * for a close-up and a distant runner.
 */
export function createPoseFilter({
  // Tuned on real side-on running footage (data/sample.mp4, MediaPipe Pose):
  // 30% less frame-to-frame shake than raw, and 9% closer to a two-sided
  // smoothed reference than raw - i.e. no added lag. Heavier settings looked
  // calmer but trailed the swinging foot.
  minCutoff = 6.0,   // Hz when a joint is still (lower = smoother, laggier)
  beta = 2.0,        // how fast the cutoff opens with speed (per torso length / s)
  dCutoff = 1.0,     // Hz for the speed estimate
  holdS = 0.25,      // keep a briefly hidden joint this long
} = {}) {
  let last = null;      // last output pose (smoothed)
  let lastFixed = null; // last swap-corrected RAW pose - the swap check compares
                        // against this, never the smoothed output (its lag would
                        // look like a swap and lock the legs crossed)
  let lastT = null;
  let scale = null;
  let joints = [];
  let seenAt = [];      // last time each joint was really visible
  const stats = { legSwaps: 0, armSwaps: 0 };

  const reset = () => {
    last = null; lastFixed = null; lastT = null; scale = null;
    joints = [];
    seenAt = [];
  };
  reset();

  const apply = (raw, t) => {
    if (!raw) return last;
    let dt = lastT == null ? null : t - lastT;
    if (dt != null && (dt < -1e-3 || dt > 0.5)) { reset(); dt = null; } // seek / long gap
    if (dt != null && dt <= 1e-4) dt = 1 / 30;                        // same frame again (zoom pass)
    lastT = t;

    // 1. undo near/far swaps against the previous (corrected) raw frame
    const fixed = fixSideSwaps(raw, lastFixed);
    if (fixed.swappedLegs) stats.legSwaps += 1;
    if (fixed.swappedArms) stats.armSwaps += 1;
    const lm = fixed.pose;
    lastFixed = lm;

    // 2. body scale: converts speed to torso lengths per second, so the same
    // settings suit a close-up and a distant runner.
    const tl = torsoLength(lm);
    if (tl) scale = scale == null ? tl : scale + 0.1 * (tl - scale);
    const s = scale || 0.15;
    const step = dt ?? 1 / 30;

    // 3. each joint on its own, in screen coordinates. A planted foot or a
    // steady torso is smoothed hard; a swinging foot passes almost unfiltered.
    const out = lm.map((p, i) => {
      const prev = last?.[i];
      if (!seen(p)) {
        // hidden for a moment (e.g. behind the other leg): hold it.
        // Visibility 0.45 keeps it below the 0.5 the measurements trust
        // (framing.VIS_MIN), so a held joint is drawn but never measured.
        if (prev && seenAt[i] != null && t - seenAt[i] <= holdS) {
          return { ...prev, visibility: 0.45, held: true };
        }
        joints[i] = undefined;
        return p;
      }
      seenAt[i] = t;
      const st = joints[i] || (joints[i] = { x: {}, y: {} });
      return {
        ...p,
        x: oneEuro(st.x, p.x, step, minCutoff, beta / s, dCutoff),
        y: oneEuro(st.y, p.y, step, minCutoff, beta / s, dCutoff),
      };
    });
    last = out;
    return out;
  };

  return { apply, reset, stats, get last() { return last; } };
}
