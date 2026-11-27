// Canvas overlay for the Analysis Studio and the TV HUD.
//
// Style: broadcast telestrator, not neon. White bones with a thin dark outline
// so they read on any footage; the analysed (near) side solid, the far side
// lighter for depth; angle arcs at the measured joints coloured by status.
// Everything is sized from the runner's height on screen, so a distant runner
// gets fine lines and a close-up gets bold ones.
import { poseBox } from './tracking';

const STATUS = { ok: '#5fd7a0', warn: '#ffc357', alert: '#ff6b5e', info: '#ff9a55' };
const BRAND = '#ff6702';
const INK = 'rgba(10, 12, 14, 0.72)';
const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, sans-serif';

const vis = (p, min = 0.5) => p && Number.isFinite(p.x) && Number.isFinite(p.y) &&
  (p.visibility === undefined || p.visibility >= min);
// held joints (briefly hidden, see tracking.createPoseFilter) are drawn, dimmed
const drawable = (p) => vis(p, 0.3);

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Bones per side, MediaPipe indices: odd = the runner's left, even = right.
const LEFT = [[11, 13], [13, 15], [11, 23], [23, 25], [25, 27], [27, 29], [29, 31], [27, 31]];
const RIGHT = [[12, 14], [14, 16], [12, 24], [24, 26], [26, 28], [28, 30], [30, 32], [28, 32]];
const JOINTS_LEFT = [11, 13, 15, 23, 25, 27, 31];
const JOINTS_RIGHT = [12, 14, 16, 24, 26, 28, 32];

/** Sizes for this runner: line width, joint radius, label font. */
function metrics(lm, width, height) {
  const b = poseBox(lm, 0);
  const bodyPx = b ? (b.y1 - b.y0) * height : height * 0.5;
  return {
    line: clamp(bodyPx * 0.012, 1.5, 7),
    joint: clamp(bodyPx * 0.012, 2, 7),
    // the canvas is the video's own resolution but usually shown at about half
    // size, so labels are drawn larger to land near 12-14 px on screen
    font: clamp(height * 0.03, 14, 40),
  };
}

function bone(ctx, a, b, w, h, color, lineW, alpha = 1) {
  const ax = a.x * w, ay = a.y * h, bx = b.x * w, by = b.y * h;
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = INK;
  ctx.lineWidth = lineW + Math.max(2, lineW * 0.7);
  ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineW;
  ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
  ctx.globalAlpha = 1;
}

function dot(ctx, p, w, h, r, fill, alpha = 1) {
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.arc(p.x * w, p.y * h, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, r * 0.45);
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** A label tag: dark box, coloured rule on the left. Returns its box. */
function tag(ctx, text, x, y, color, fontPx, { align = 'left', maxX = Infinity } = {}) {
  ctx.font = `600 ${fontPx}px ${FONT}`;
  const padX = fontPx * 0.55;
  const boxH = fontPx * 1.6;
  const boxW = ctx.measureText(text).width + padX * 2 + 3;
  let bx = align === 'left' ? x : x - boxW;
  bx = Math.min(Math.max(2, bx), maxX - boxW - 2);
  const by = y - boxH / 2;
  ctx.fillStyle = 'rgba(10, 12, 14, 0.82)';
  ctx.beginPath();
  ctx.roundRect(bx, by, boxW, boxH, 3);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillRect(bx, by, 3, boxH);
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, bx + 3 + padX, by + boxH / 2 + 0.5);
  ctx.textBaseline = 'alphabetic';
  return { x: bx, y: by, w: boxW, h: boxH };
}

/** Arc at `at` between the bones towards `a` and `b`, filled faintly. */
function angleArc(ctx, a, at, b, w, h, radius, color) {
  const cx = at.x * w, cy = at.y * h;
  let a1 = Math.atan2(a.y * h - cy, a.x * w - cx);
  let a2 = Math.atan2(b.y * h - cy, b.x * w - cx);
  // always the inner (< 180°) angle
  let d = a2 - a1;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  a2 = a1 + d;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, radius, a1, a2, d < 0);
  ctx.closePath();
  ctx.globalAlpha = 0.22;
  ctx.fillStyle = color;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, a1, a2, d < 0);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, radius * 0.07);
  ctx.stroke();
  ctx.restore();
  return (a1 + d / 2); // bisector, for placing the label
}

function drawFullPose(ctx, width, height, lm, analyzedSide, m) {
  const near = analyzedSide === 'right' ? RIGHT : LEFT;
  const far = analyzedSide === 'right' ? LEFT : RIGHT;
  const nearJ = analyzedSide === 'right' ? JOINTS_RIGHT : JOINTS_LEFT;
  const farJ = analyzedSide === 'right' ? JOINTS_LEFT : JOINTS_RIGHT;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // torso: faint panel + outline (shoulders and hips)
  if ([11, 12, 24, 23].every((i) => drawable(lm[i]))) {
    ctx.beginPath();
    [11, 12, 24, 23].forEach((i, k) => (k ? ctx.lineTo : ctx.moveTo).call(ctx, lm[i].x * width, lm[i].y * height));
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
    ctx.fill();
  }
  if (drawable(lm[11]) && drawable(lm[12])) bone(ctx, lm[11], lm[12], width, height, '#ffffff', m.line * 0.75, 0.7);
  if (drawable(lm[23]) && drawable(lm[24])) bone(ctx, lm[23], lm[24], width, height, '#ffffff', m.line * 0.75, 0.7);

  // far side first (behind), then near side on top
  for (const [a, b] of far) {
    if (!drawable(lm[a]) || !drawable(lm[b])) continue;
    bone(ctx, lm[a], lm[b], width, height, '#d9dde2', m.line * 0.7, 0.55);
  }
  for (const [a, b] of near) {
    if (!drawable(lm[a]) || !drawable(lm[b])) continue;
    const held = lm[a].held || lm[b].held;
    bone(ctx, lm[a], lm[b], width, height, '#ffffff', m.line, held ? 0.5 : 0.95);
  }

  // head: a ring through the ears, centred between ears and nose
  const ears = [7, 8].filter((i) => drawable(lm[i]));
  if (drawable(lm[0]) && ears.length) {
    const ex = ears.reduce((s, i) => s + lm[i].x, 0) / ears.length;
    const ey = ears.reduce((s, i) => s + lm[i].y, 0) / ears.length;
    const cx = ((ex + lm[0].x) / 2) * width;
    const cy = ((ey + lm[0].y) / 2) * height;
    const r = clamp(Math.hypot((lm[0].x - ex) * width, (lm[0].y - ey) * height) * 1.15, m.joint * 2, m.joint * 9);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.lineWidth = m.line * 0.75 + 2;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.lineWidth = m.line * 0.75;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.stroke();
  }

  for (const i of farJ) if (drawable(lm[i])) dot(ctx, lm[i], width, height, m.joint * 0.75, '#d9dde2', 0.55);
  for (const i of nearJ) if (drawable(lm[i])) dot(ctx, lm[i], width, height, m.joint, '#ffffff', lm[i].held ? 0.5 : 1);
  ctx.restore();
}

function drawDemoTrack(ctx, width, height, time) {
  // a plain running track under the synthetic runner
  const ground = height * 0.84;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
  ctx.fillRect(0, ground, width, height - ground);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, ground); ctx.lineTo(width, ground); ctx.stroke();
  const flow = (time * 260) % 160;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 3;
  for (let x = -flow; x < width; x += 160) {
    ctx.beginPath();
    ctx.moveTo(x, ground + (height - ground) * 0.45);
    ctx.lineTo(x + 60, ground + (height - ground) * 0.45);
    ctx.stroke();
  }
  ctx.font = `600 ${clamp(height * 0.026, 13, 32)}px ${FONT}`;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.textAlign = 'right';
  ctx.fillText('Demo runner', width - 16, height - 14);
  ctx.textAlign = 'start';
}

export function drawBiomechHUD(ctx, width, height, lm, evalData, showDemoGrid = false) {
  ctx.clearRect(0, 0, width, height);
  if (showDemoGrid) drawDemoTrack(ctx, width, height, evalData?.timeSec || 0);
  if (!lm || !evalData) return;

  const m = metrics(lm, width, height);
  const toPx = (p) => ({ x: p.x * width, y: p.y * height });
  const { joints = {}, pts = {}, constraint, framing } = evalData;

  // Front / rear view: draw the alignment lines that are actually measured
  if (framing && framing.mode === 'front') {
    if ([11, 12, 23, 24].every((i) => vis(lm[i]))) {
      ctx.save();
      ctx.lineCap = 'round';
      const mid = (a, b) => ({ x: (lm[a].x + lm[b].x) / 2, y: (lm[a].y + lm[b].y) / 2 });
      const hips = mid(23, 24), shs = mid(11, 12);
      for (const [h, k, a] of [[23, 25, 27], [24, 26, 28]]) {
        if (vis(lm[k])) bone(ctx, lm[h], lm[k], width, height, '#d9dde2', m.line * 0.8, 0.7);
        if (vis(lm[k]) && vis(lm[a])) bone(ctx, lm[k], lm[a], width, height, '#d9dde2', m.line * 0.8, 0.7);
      }
      bone(ctx, lm[11], lm[12], width, height, '#ffffff', m.line);
      bone(ctx, lm[23], lm[24], width, height, BRAND, m.line);
      bone(ctx, hips, shs, width, height, STATUS.ok, m.line);
      ctx.setLineDash([m.line * 2, m.line * 2]);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = Math.max(1, m.line * 0.5);
      ctx.beginPath();
      ctx.moveTo(hips.x * width, hips.y * height);
      ctx.lineTo(hips.x * width, Math.min(0.99, hips.y + (hips.y - shs.y) * 1.8) * height);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
      tag(ctx, framing.label, shs.x * width + m.joint * 4, shs.y * height - m.font * 2.2, STATUS.info, m.font, { maxX: width });
    }
    return;
  }

  // Wide / elevated / unusable shot: no skeleton (it would be noise) - mark the runner and say why.
  if (framing && (framing.mode === 'tiny' || framing.mode === 'elevated' || framing.mode === 'none')) {
    const b = poseBox(lm, 0.01);
    if (b && framing.mode !== 'none') {
      const x = b.x0 * width, y = b.y0 * height, w = (b.x1 - b.x0) * width, h = (b.y1 - b.y0) * height;
      brackets(ctx, x, y, w, h, BRAND, 2.5);
      tag(ctx, framing.label, x, y - m.font * 1.3, STATUS.info, m.font, { maxX: width });
    }
    return;
  }

  drawFullPose(ctx, width, height, lm, evalData.side, m);

  // Measured joints: status-coloured arc + angle tag
  const colorOf = (item) => STATUS[item.level] || STATUS.ok;
  const arcR = clamp(m.line * 7, 14, 56);
  const placed = [];
  const order = ['trunk', 'hip', 'knee', 'ankle'];
  for (const key of order) {
    const item = joints[key];
    if (!item?.pt) continue;
    const color = colorOf(item);
    const at = item.pt;
    let bis = null;
    if (key === 'knee' && vis(pts.hip) && vis(pts.ankle)) bis = angleArc(ctx, pts.hip, at, pts.ankle, width, height, arcR, color);
    if (key === 'hip' && vis(pts.sh) && vis(pts.knee)) bis = angleArc(ctx, pts.sh, at, pts.knee, width, height, arcR, color);
    if (key === 'ankle' && vis(pts.knee) && vis(pts.toe)) bis = angleArc(ctx, pts.knee, at, pts.toe, width, height, arcR * 0.8, color);
    if (key === 'trunk' && vis(pts.hip)) {
      // trunk lean: dashed vertical from the hip, arc to the trunk line
      const hp = toPx(pts.hip);
      const up = { x: pts.hip.x, y: pts.hip.y - (pts.hip.y - at.y) };
      ctx.save();
      ctx.setLineDash([m.line * 1.5, m.line * 1.5]);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = Math.max(1, m.line * 0.45);
      ctx.beginPath(); ctx.moveTo(hp.x, hp.y); ctx.lineTo(up.x * width, up.y * height); ctx.stroke();
      ctx.restore();
      angleArc(ctx, up, pts.hip, at, width, height, arcR * 1.4, color);
    }

    // the ring on the joint itself
    const p = toPx(at);
    ctx.save();
    ctx.beginPath();
    ctx.arc(p.x, p.y, m.joint * 1.25, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = Math.max(2, m.joint * 0.6);
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.restore();

    // tag beside the joint, nudged clear of earlier tags
    const approx = framing?.approx ? '~' : '';
    const name = key === 'ankle' ? 'Shin–foot' : key === 'trunk' ? 'Trunk lean' : key[0].toUpperCase() + key.slice(1);
    const text = `${name} ${approx}${item.angle}°`;
    const dir = bis == null ? 0 : Math.cos(bis) > 0 ? -1 : 1; // put the tag opposite the arc
    let tx = dir < 0 ? p.x - arcR - 8 : p.x + arcR + 8;
    let ty = p.y;
    for (const r of placed) if (Math.abs(ty - r) < m.font * 1.8) ty = r + m.font * 1.8;
    placed.push(ty);
    tag(ctx, text, tx, ty, color, m.font, { align: dir < 0 ? 'right' : 'left', maxX: width });

    // dashed target ring on the joint the current constraint is about
    if (constraint && constraint.jointKey === key && constraint.level !== 'ok') {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, arcR * 1.25, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Constraint call-out: leader line to a tag above the joint
  if (constraint && ['warn', 'alert'].includes(constraint.level) && constraint.jointKey) {
    const joint = joints[constraint.jointKey];
    if (joint?.pt) {
      const { x, y } = toPx(joint.pt);
      const color = STATUS[constraint.level];
      const label = constraint.shortTitle || constraint.title;
      ctx.save();
      ctx.globalAlpha = constraint.opacity ?? 1;
      const lx = x + arcR * 1.6 < width * 0.7 ? x + arcR * 1.6 : x - arcR * 1.6;
      const ly = Math.max(m.font * 1.5, y - arcR * 2.2);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(lx, ly);
      ctx.stroke();
      tag(ctx, label, lx, ly, color, m.font * 1.05, { align: lx < x ? 'right' : 'left', maxX: width });
      ctx.restore();
    }
  }
}

/** Corner brackets around a box (broadcast-style target). */
function brackets(ctx, x, y, w, h, color, lw) {
  const k = Math.min(w, h) * 0.22;
  ctx.save();
  ctx.strokeStyle = 'rgba(10, 12, 14, 0.6)';
  ctx.lineWidth = lw + 2;
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(x, y + k); ctx.lineTo(x, y); ctx.lineTo(x + k, y);
    ctx.moveTo(x + w - k, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + k);
    ctx.moveTo(x + w, y + h - k); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - k, y + h);
    ctx.moveTo(x + k, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - k);
  };
  path(); ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  path(); ctx.stroke();
  ctx.restore();
}

// Every detected runner: orange brackets + "Click to analyse" while picking,
// faint brackets for the others once one is chosen.
export function drawCandidates(ctx, width, height, poses, { selectedIdx, pickMode }) {
  const fontPx = clamp(height * 0.03, 14, 40);
  poses.forEach((lm, i) => {
    if (!pickMode && i === selectedIdx) return; // chosen runner is drawn by the main HUD
    const b = poseBox(lm);
    if (!b) return;
    const x = b.x0 * width;
    const y = b.y0 * height;
    const w = (b.x1 - b.x0) * width;
    const h = (b.y1 - b.y0) * height;
    if (pickMode) {
      brackets(ctx, x, y, w, h, BRAND, 3);
      tag(ctx, 'Click to analyse', x, Math.max(fontPx, y - fontPx * 1.3), BRAND, fontPx, { maxX: width });
    } else {
      brackets(ctx, x, y, w, h, 'rgba(255, 255, 255, 0.35)', 1.5);
    }
  });
}
