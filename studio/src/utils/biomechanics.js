import { assessFraming, toPx } from './framing';

export const PROFILES = {
  distance: {
    id: 'distance',
    name: '10,000m / Marathon Endurance',
    side: 'right',
    trunkMin: 4, trunkMax: 13,
    hipMin: 145, hipMax: 178,
    kneeMin: 110, kneeMax: 168,
    ankleMin: 75, ankleMax: 125,
  },
  // PROVISIONAL: starting ranges for 800m/1500m until the coach supplies the target angles.
  middle: {
    id: 'middle',
    name: '800m / 1500m Middle Distance',
    provisional: true,
    side: 'right',
    trunkMin: 6, trunkMax: 20,
    hipMin: 135, hipMax: 176,
    kneeMin: 95, kneeMax: 169,
    ankleMin: 72, ankleMax: 128,
  },
  sprint: {
    id: 'sprint',
    name: '100m–400m Sprint Drive',
    side: 'right',
    trunkMin: 12, trunkMax: 32,
    hipMin: 120, hipMax: 175,
    kneeMin: 85, kneeMax: 170,
    ankleMin: 70, ankleMax: 130,
  },
};

// Interior angle at B (degrees) between A-B and C-B. Points must already be in aspect-corrected space.
export function calcAngle(A, B, C) {
  const abx = A.x - B.x;
  const aby = A.y - B.y;
  const cbx = C.x - B.x;
  const cby = C.y - B.y;
  const dot = abx * cbx + aby * cby;
  const mag = Math.hypot(abx, aby) * Math.hypot(cbx, cby);
  if (!mag) return 0;
  const cos = Math.min(1, Math.max(-1, dot / mag));
  return Math.round((Math.acos(cos) * 180) / Math.PI);
}

// SIGNED trunk lean from vertical: + = leaning forward (in the running direction), - = leaning back.
// dir = +1 if the runner faces right in the frame, -1 if left. Points are aspect-corrected.
export function calcTrunkLean(shoulder, hip, dir = 1) {
  const dx = (shoulder.x - hip.x) * dir;
  const dy = hip.y - shoulder.y;
  if (dy <= 0.0001) return 90 * Math.sign(dx || 1);
  return Math.round((Math.atan2(dx, dy) * 180) / Math.PI);
}

export function getStatus(val, minOk, maxOk, buffer = 7) {
  if (val >= minOk && val <= maxOk) return { level: 'ok', color: '#22c55e' };
  if (val >= minOk - buffer && val <= maxOk + buffer) return { level: 'warn', color: '#f59e0b' };
  return { level: 'alert', color: '#ef4444' };
}

export function collectFrameConstraints(evalData) {
  if (!evalData?.joints) return [];
  const definitions = {
    trunk: {
      shortTitle: evalData.joints.trunk?.angle < 0 ? 'TRUNK · LEANING BACK' : 'TRUNK · LEAN OUT OF RANGE',
      detail: evalData.joints.trunk?.angle < 0 ? 'Torso is behind the hips relative to the detected running direction.' : 'Trunk lean is outside the configured target range.',
    },
    knee: {
      shortTitle: 'KNEE · ANGLE OUT OF RANGE',
      detail: 'Knee angle is outside the configured target range.',
    },
    ankle: {
      shortTitle: 'SHIN–FOOT · ANGLE OUT OF RANGE',
      detail: 'Shin-foot angle is outside the configured target range.',
    },
    hip: {
      shortTitle: 'HIP · ANGLE OUT OF RANGE',
      detail: 'Hip angle is outside the configured target range.',
    },
  };
  return ['trunk', 'knee', 'ankle', 'hip']
    .filter((key) => evalData.joints[key] && evalData.joints[key].level !== 'ok')
    .map((key) => ({
      jointKey: key,
      level: evalData.joints[key].level,
      angle: evalData.joints[key].angle,
      pt: evalData.joints[key].pt,
      title: definitions[key].shortTitle,
      detail: definitions[key].detail,
      shortTitle: definitions[key].shortTitle,
    }));
}

// Evaluate one frame. ONLY joints that are actually visible in this shot are measured.
// opts.aspect = video width / height (needed for correct angles); opts.framing = pre-computed assessFraming().
export function evaluateRunnerFrame(lm, config, timeSec = 0, opts = {}) {
  const aspect = opts.aspect || 16 / 9;
  const framing = opts.framing || assessFraming(lm, config.side, aspect, opts);
  const s = config.side === 'right' ? 1 : 0;

  const empty = { side: config.side, framing, joints: {}, pts: {}, constraint: null, timeSec };
  if (!lm || framing.mode === 'none') {
    return { ...empty, constraint: { level: 'info', title: framing.label, detail: 'Waiting for a clean view of the runner', jointKey: null } };
  }
  if (framing.mode === 'tiny' || framing.mode === 'front' || framing.mode === 'elevated') {
    const detail =
      framing.mode === 'tiny'
        ? 'Runner too small for joint angles — showing pace and speed from the race clock'
        : framing.mode === 'front'
        ? 'Measuring alignment: pelvis, trunk sway, foot placement, arm crossover (see Technical Report)'
        : 'Joint angles are distorted from above — showing cadence and pace only';
    return { ...empty, constraint: { level: 'info', title: framing.label, detail, jointKey: null } };
  }

  const dir = opts.dir ?? framing.dir ?? opts.lastDir ?? 1; // opts.dir = temporally smoothed direction
  const a = framing.available;
  const raw = { sh: lm[11 + s], hip: lm[23 + s], knee: lm[25 + s], ankle: lm[27 + s], toe: lm[31 + s] };
  const P = {};
  Object.entries(raw).forEach(([k, v]) => { if (v) P[k] = toPx(v, aspect); });

  const joints = {};
  if (a.trunk) {
    const ang = calcTrunkLean(P.sh, P.hip, dir);
    joints.trunk = { pt: raw.sh, angle: ang, ...getStatus(ang, config.trunkMin, config.trunkMax) };
  }
  if (a.hip) {
    const ang = calcAngle(P.sh, P.hip, P.knee);
    joints.hip = { pt: raw.hip, angle: ang, ...getStatus(ang, config.hipMin, config.hipMax) };
  }
  if (a.knee) {
    const ang = calcAngle(P.hip, P.knee, P.ankle);
    joints.knee = { pt: raw.knee, angle: ang, ...getStatus(ang, config.kneeMin, config.kneeMax) };
  }
  if (a.ankle) {
    const ang = calcAngle(P.knee, P.ankle, P.toe);
    joints.ankle = { pt: raw.ankle, angle: ang, ...getStatus(ang, config.ankleMin, config.ankleMax) };
  }

  // Primary biomechanical constraint — chosen only among measured joints
  let constraint = {
    level: 'ok',
    title: framing.mode === 'full' ? 'FORM OPTIMAL' : 'WITHIN RANGE (visible joints)',
    detail: framing.mode === 'full' ? 'Efficient elastic recoil & posture alignment' : `${framing.label} — only visible joints are scored`,
    jointKey: null,
  };
  const { trunk, hip, knee, ankle } = joints;
  if (trunk && trunk.level === 'alert') {
    constraint = trunk.angle < 0
      ? { level: 'alert', title: `LEANING BACK (${trunk.angle}°)`, detail: 'Trunk behind the hips → braking posture / hip drive lost', jointKey: 'trunk' }
      : { level: 'alert', title: `TRUNK COLLAPSE (${trunk.angle}° lean)`, detail: 'Fatigue compressing diaphragm → oxygen efficiency drop', jointKey: 'trunk' };
  } else if (knee && knee.level === 'alert' && knee.angle > config.kneeMax) {
    constraint = { level: 'alert', title: `OVERSTRIDE BRAKING (Knee ${knee.angle}°)`, detail: 'Foot striking ahead of Center of Mass → shin/Achilles load', jointKey: 'knee' };
  } else if (ankle && ankle.level !== 'ok') {
    constraint = { level: ankle.level, title: `SHIN–FOOT ANGLE OUT OF RANGE (${ankle.angle}°)`, detail: 'Knee–ankle–toe angle (not clinical dorsiflexion) is outside the target range', jointKey: 'ankle' };
  } else if (hip && hip.level !== 'ok') {
    constraint = { level: hip.level, title: `LIMITED HIP EXTENSION (${hip.angle}°)`, detail: 'Shortening stride length → increase glute drive', jointKey: 'hip' };
  } else if (!Object.keys(joints).length) {
    constraint = { level: 'info', title: framing.label, detail: 'No measurable joints in this shot', jointKey: null };
  }

  return { side: config.side, framing, joints, pts: raw, constraint, timeSec };
}

// Synthetic running skeleton for instant preview before uploading an MP4
export function generateDemoLandmarks(t, fatigue = true) {
  const phase = t * Math.PI * 3;
  const base = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0 }));
  const set = (index, x, y) => { base[index] = { x, y, visibility: 1 }; };
  const bob = Math.sin(phase * 2) * 0.012;
  const leanWave = fatigue && t > 6 ? 0.09 : 0.035; // Simulates late-run trunk lean fatigue after 6s

  const hipX = 0.48;
  const hipY = 0.52 + bob;
  const shX = hipX + leanWave;
  const shY = 0.32 + bob;

  const thighAng = Math.sin(phase) * 0.55;
  const kneeX = hipX + Math.sin(thighAng) * 0.16;
  const kneeY = hipY + Math.cos(thighAng) * 0.17;

  const shinAng = thighAng - (0.35 + Math.max(0, -Math.cos(phase)) * 0.85);
  const ankleX = kneeX + Math.sin(shinAng) * 0.17;
  const ankleY = kneeY + Math.cos(shinAng) * 0.17;

  set(12, shX + 0.018, shY);
  set(24, hipX + 0.014, hipY);
  set(26, kneeX, kneeY);
  set(28, ankleX, ankleY);
  set(30, ankleX - 0.02, ankleY + 0.01);
  set(32, ankleX + 0.055, ankleY + 0.015);

  const lPhase = phase + Math.PI;
  const lThigh = Math.sin(lPhase) * 0.55;
  const lKneeX = hipX + Math.sin(lThigh) * 0.16;
  const lKneeY = hipY + Math.cos(lThigh) * 0.17;
  const lShin = lThigh - (0.35 + Math.max(0, -Math.cos(lPhase)) * 0.85);
  const lAnkleX = lKneeX + Math.sin(lShin) * 0.17;
  const lAnkleY = lKneeY + Math.cos(lShin) * 0.17;
  set(11, shX - 0.018, shY);
  set(23, hipX - 0.014, hipY);
  set(25, lKneeX, lKneeY);
  set(27, lAnkleX, lAnkleY);
  set(29, lAnkleX - 0.02, lAnkleY + 0.01);
  set(31, lAnkleX + 0.055, lAnkleY + 0.015);

  // The head and feet consistently face right, so the demo direction cannot flip with leg phase.
  set(0, shX + 0.055, shY - 0.105);
  set(7, shX + 0.005, shY - 0.07);
  set(8, shX + 0.015, shY - 0.07);
  set(2, shX + 0.04, shY - 0.09);
  set(5, shX + 0.045, shY - 0.09);

  const shoulderLeft = { x: shX - 0.018, y: shY };
  const shoulderRight = { x: shX + 0.018, y: shY };
  for (const [shoulder, elbowIndex, wristIndex, swing] of [
    [shoulderLeft, 13, 15, phase],
    [shoulderRight, 14, 16, phase + Math.PI],
  ]) {
    const upper = Math.sin(swing) * 0.65;
    const elbow = {
      x: shoulder.x + Math.sin(upper) * 0.1,
      y: shoulder.y + 0.105 + Math.cos(upper) * 0.035,
    };
    const wrist = {
      x: elbow.x + Math.sin(upper + 0.7) * 0.075,
      y: elbow.y + 0.09 + Math.cos(upper + 0.7) * 0.025,
    };
    set(elbowIndex, elbow.x, elbow.y);
    set(wristIndex, wrist.x, wrist.y);
  }

  return base;
}
