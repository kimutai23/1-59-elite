// Multi-runner helpers: pick one runner by click, then keep following that same person.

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

// Follow the chosen runner: nearest pose to the last known hip position, with a SIZE check so that a runner
// in the background (very different size) is not mistaken for the chosen one when they cross.
// anchor = { x, y, scale? }. Returns index -1 when nobody is close enough (runner lost / occluded).
export function trackPose(poses, anchor, maxJump = 0.25) {
  let best = -1;
  let bestCost = Infinity;
  poses.forEach((lm, i) => {
    const c = hipCenter(lm);
    const d = Math.hypot(c.x - anchor.x, c.y - anchor.y);
    if (d > maxJump) return;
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
  if (best < 0) return { index: -1, anchor };
  const b = poseBox(poses[best]);
  const c = hipCenter(poses[best]);
  return { index: best, anchor: { x: c.x, y: c.y, scale: b ? b.y1 - b.y0 : anchor.scale } };
}

// anchor for a freshly picked runner (click or auto-lock)
export function makeAnchor(lm) {
  const c = hipCenter(lm);
  const b = poseBox(lm);
  return { x: c.x, y: c.y, scale: b ? b.y1 - b.y0 : undefined };
}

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
