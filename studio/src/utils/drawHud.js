import { poseBox } from './tracking';

const GREY = '#94a3b8';

const POSE_BONES = [
  [11, 12, '#7dd3fc'],
  [11, 13, '#38bdf8'], [13, 15, '#38bdf8'],
  [12, 14, '#22d3ee'], [14, 16, '#22d3ee'],
  [11, 23, '#7dd3fc'], [12, 24, '#7dd3fc'], [23, 24, '#a78bfa'],
  [23, 25, '#a78bfa'], [25, 27, '#a78bfa'], [27, 29, '#a78bfa'], [27, 31, '#a78bfa'],
  [24, 26, '#c4b5fd'], [26, 28, '#c4b5fd'], [28, 30, '#c4b5fd'], [28, 32, '#c4b5fd'],
  [7, 11, '#7dd3fc'], [8, 12, '#7dd3fc'], [7, 0, '#7dd3fc'], [0, 8, '#7dd3fc'],
];

function drawFullPose(ctx, width, height, landmarks, analyzedSide) {
  const visible = (index) => {
    const point = landmarks[index];
    return point && Number.isFinite(point.x) && Number.isFinite(point.y) &&
      (point.visibility === undefined || point.visibility >= 0.5);
  };
  const lineWidth = Math.max(2, Math.min(width, height) * 0.006);
  const radius = Math.max(2.5, Math.min(width, height) * 0.007);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [a, b, color] of POSE_BONES) {
    if (!visible(a) || !visible(b)) continue;
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.78;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    ctx.moveTo(landmarks[a].x * width, landmarks[a].y * height);
    ctx.lineTo(landmarks[b].x * width, landmarks[b].y * height);
    ctx.stroke();
  }

  const joints = [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];
  for (const index of joints) {
    if (!visible(index)) continue;
    const point = landmarks[index];
    ctx.beginPath();
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = index === (analyzedSide === 'right' ? 12 : 11) ? '#f8fafc' : '#0b1220';
    ctx.strokeStyle = '#7dd3fc';
    ctx.lineWidth = Math.max(1.5, lineWidth * 0.45);
    ctx.arc(point.x * width, point.y * height, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

export function drawBiomechHUD(ctx, width, height, lm, evalData, showDemoGrid = false) {
  ctx.clearRect(0, 0, width, height);

  if (showDemoGrid) {
    // Subtle horizon grid when using the synthetic demo preview
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 0; x < width; x += 48) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
    }
    for (let y = 0; y < height; y += 48) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.beginPath();
    ctx.moveTo(0, height * 0.84);
    ctx.lineTo(width, height * 0.84);
    ctx.stroke();
    const time = evalData?.timeSec || 0;
    const flow = (time * 110) % 120;
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.34)';
    ctx.lineWidth = 2;
    for (let x = -flow; x < width; x += 120) {
      ctx.beginPath();
      ctx.moveTo(x, height * 0.84 + 12);
      ctx.lineTo(x + 24, height * 0.84 + 12);
      ctx.stroke();
    }
    ctx.font = '700 12px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText('FORWARD RUN  →', width / 2, 34);
    ctx.textAlign = 'start';
  }

  if (!lm || !evalData) return;

  const toPx = (p) => ({ x: p.x * width, y: p.y * height });
  const { joints = {}, pts = {}, constraint, framing } = evalData;

  if (!framing || !['tiny', 'elevated', 'none'].includes(framing.mode)) {
    drawFullPose(ctx, width, height, lm, evalData.side);
  }

  // Front / rear view: draw the alignment lines that are actually measured
  if (framing && framing.mode === 'front') {
    const ok = (i) => lm[i] && (lm[i].visibility === undefined || lm[i].visibility >= 0.5);
    if ([11, 12, 23, 24].every(ok)) {
      const line = (a, b, color, dash = []) => {
        ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.setLineDash(dash);
        ctx.beginPath(); ctx.moveTo(a.x * width, a.y * height); ctx.lineTo(b.x * width, b.y * height); ctx.stroke(); ctx.restore();
      };
      const m = (a, b) => ({ x: (lm[a].x + lm[b].x) / 2, y: (lm[a].y + lm[b].y) / 2 });
      const hips = m(23, 24), shs = m(11, 12);
      line(lm[11], lm[12], '#38bdf8');
      line(lm[23], lm[24], '#f59e0b');
      line(hips, shs, '#22c55e');
      line(hips, { x: hips.x, y: Math.min(0.99, hips.y + (hips.y - shs.y) * 1.8) }, 'rgba(248,250,252,0.6)', [6, 5]);
      for (const [h, k, a] of [[23, 25, 27], [24, 26, 28]]) {
        if (ok(k)) line(lm[h], lm[k], 'rgba(148,163,184,0.8)');
        if (ok(k) && ok(a)) line(lm[k], lm[a], 'rgba(148,163,184,0.8)');
      }
      ctx.font = '700 13px Inter, sans-serif'; ctx.fillStyle = '#f8fafc';
      ctx.fillText(framing.label, Math.max(4, shs.x * width - 90), Math.max(16, shs.y * height - 40));
    }
    return;
  }

  // Wide / elevated / unusable shot: no skeleton (it would be noise) — just mark the runner and say why.
  if (framing && (framing.mode === 'tiny' || framing.mode === 'elevated' || framing.mode === 'none')) {
    const b = poseBox(lm, 0.01);
    if (b && framing.mode !== 'none') {
      const x = b.x0 * width, y = b.y0 * height, w = (b.x1 - b.x0) * width, h = (b.y1 - b.y0) * height;
      const cx = x + w / 2, cy = y + h / 2;
      const r = Math.max(26, Math.max(w, h) * 0.75);
      ctx.save();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '700 12px Inter, sans-serif';
      const label = framing.label;
      const tw = ctx.measureText(label).width + 16;
      const lx = Math.min(Math.max(4, cx - tw / 2), width - tw - 4);
      const ly = Math.max(4, cy - r - 28);
      ctx.fillStyle = 'rgba(255, 103, 2, 0.92)';
      ctx.beginPath();
      ctx.roundRect(lx, ly, tw, 22, 6);
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(label, lx + 8, ly + 15);
      ctx.restore();
    }
    return;
  }

  const drawSeg = (p1, p2, color, widthPx = 4) => {
    if (!p1 || !p2) return;
    const a = toPx(p1);
    const b = toPx(p2);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = widthPx;
    ctx.lineCap = 'round';
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
  };

  const vis = (p) => p && (p.visibility === undefined || p.visibility >= 0.5);

  // Faint opposite leg so the full runner silhouette is visible (only if both joints are visible)
  const o = evalData.side === 'right' ? 0 : 1;
  if (vis(lm[23 + o]) && vis(lm[25 + o]) && vis(lm[27 + o])) {
    drawSeg(lm[23 + o], lm[25 + o], 'rgba(148, 163, 184, 0.45)', 2);
    drawSeg(lm[25 + o], lm[27 + o], 'rgba(148, 163, 184, 0.45)', 2);
  }

  // Primary analyzed side — only segments whose end points are visible in this shot
  const sh = vis(pts.sh) ? pts.sh : null;
  const hip = vis(pts.hip) ? pts.hip : null;
  const knee = vis(pts.knee) ? pts.knee : null;
  const ankle = vis(pts.ankle) ? pts.ankle : null;
  drawSeg(sh, hip, joints.trunk?.color || GREY);
  drawSeg(hip, knee, joints.knee?.color || joints.hip?.color || GREY);
  drawSeg(knee, ankle, joints.ankle?.color || joints.knee?.color || GREY);

  // Floating joint rings + angle pills (only for joints that were measured)
  Object.entries(joints).forEach(([key, item]) => {
    const { x, y } = toPx(item.pt);

    // Target reticle on the constrained joint
    if (constraint && constraint.jointKey === key && constraint.level !== 'ok') {
      ctx.save();
      ctx.strokeStyle = item.color;
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(x, y, 18, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.fillStyle = '#090f1e';
    ctx.strokeStyle = item.color;
    ctx.lineWidth = 3;
    ctx.shadowColor = item.color;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    const approx = framing?.approx ? '~' : '';
    const label = `${key === 'ankle' ? 'SHIN–FOOT' : key.toUpperCase()} ${approx}${item.angle}°`;
    ctx.font = '700 12px Inter, sans-serif';
    const padX = 8;
    const boxW = ctx.measureText(label).width + padX * 2;
    const bx = Math.min(x + 14, width - boxW - 4);
    const by = y - 11;

    ctx.fillStyle = 'rgba(9, 14, 26, 0.86)';
    ctx.strokeStyle = item.color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(bx, by, boxW, 22, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.fillText(label, bx + padX, by + 15);
  });

  if (constraint && ['warn', 'alert'].includes(constraint.level) && constraint.jointKey) {
    const joint = joints[constraint.jointKey];
    if (joint?.pt) {
      const { x, y } = toPx(joint.pt);
      const label = constraint.shortTitle || constraint.title;
      ctx.save();
      ctx.globalAlpha = constraint.opacity ?? 1;
      ctx.font = '700 11px Inter, sans-serif';
      const pad = 9;
      const boxW = ctx.measureText(label).width + pad * 2;
      const boxH = 24;
      const bx = x + boxW + 24 < width ? x + 20 : Math.max(4, x - boxW - 20);
      const by = Math.min(Math.max(4, y - 46), height - boxH - 4);
      const color = constraint.level === 'alert' ? '#ef4444' : '#f59e0b';
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(bx < x ? bx + boxW : bx, by + boxH / 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(9, 14, 26, 0.94)';
      ctx.beginPath();
      ctx.roundRect(bx, by, boxW, boxH, 6);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(label, bx + pad, by + 16);
      ctx.restore();
    }
  }
}

// Boxes around every detected runner: bright + "click to analyze" while picking, faint once one is chosen.
export function drawCandidates(ctx, width, height, poses, { selectedIdx, pickMode }) {
  poses.forEach((lm, i) => {
    if (!pickMode && i === selectedIdx) return; // chosen runner is drawn by the main HUD
    const b = poseBox(lm);
    if (!b) return;
    const x = b.x0 * width;
    const y = b.y0 * height;
    const w = (b.x1 - b.x0) * width;
    const h = (b.y1 - b.y0) * height;

    ctx.save();
    ctx.strokeStyle = pickMode ? 'rgba(255, 103, 2, 0.95)' : 'rgba(148, 163, 184, 0.4)';
    ctx.lineWidth = pickMode ? 2.5 : 1;
    ctx.setLineDash(pickMode ? [8, 5] : [3, 5]);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();

    if (pickMode) {
      const label = 'CLICK TO ANALYZE';
      ctx.save();
      ctx.font = '700 12px Inter, sans-serif';
      const tw = ctx.measureText(label).width + 16;
      const ly = Math.max(4, y - 26);
      ctx.fillStyle = 'rgba(255, 103, 2, 0.92)';
      ctx.beginPath();
      ctx.roundRect(x, ly, tw, 22, 6);
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(label, x + 8, ly + 15);
      ctx.restore();
    }
  });
}
