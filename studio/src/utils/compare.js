import { evaluateRunnerFrame, generateDemoLandmarks } from './biomechanics';
import { cadenceFromBounce, robustInterval, refinePeakTime } from './motion';

// What we compare between the athlete's BEST run (reference) and the current trial.
// ok = tolerance (same units as the metric) before it is flagged amber; 2x ok = red.
export const METRICS = [
  { key: 'trunk', label: 'Trunk lean', unit: '°', ok: 3, w: 0.25 },
  { key: 'hipROM', label: 'Hip range', unit: '°', ok: 8, w: 0.2 },
  { key: 'kneeROM', label: 'Knee range', unit: '°', ok: 8, w: 0.25 },
  { key: 'ankleROM', label: 'Shin–foot range', unit: '°', ok: 6, w: 0.1 },
  { key: 'cadence', label: 'Cadence (est.)', unit: ' spm', ok: 4, w: 0.2 },
];

const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const pct = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
};
const rom = (arr) => pct(arr, 0.95) - pct(arr, 0.05);
const round1 = (v) => Math.round(v * 10) / 10;

// Joints that were not visible in this shot are stored as null, never as made-up numbers.
// y/h = vertical bounce point + body height estimate, so cadence also works when no leg joints are visible.
export function sampleFromEval(ev, t, bounce = null) {
  const j = ev.joints || {};
  const out = {
    t: Math.round(t * 1000) / 1000,
    trunk: j.trunk ? j.trunk.angle : null,
    hip: j.hip ? j.hip.angle : null,
    knee: j.knee ? j.knee.angle : null,
    ankle: j.ankle ? j.ankle.angle : null,
  };
  if (bounce) { out.y = bounce.y; out.h = bounce.h; }
  return out;
}

// Stride-based cadence estimate from the tracked leg's knee flexion peaks (one peak per stride = 2 steps).
// Uses the MEDIAN stride interval, so camera cuts (gaps) and missed peaks do not distort the result.
export function estimateCadence(samples) {
  const ks = samples.filter((s) => s.knee != null);
  if (ks.length >= 12) {
    const k = ks.map((s) => s.knee);
    const sm = k.map((_, i) => (k[Math.max(0, i - 1)] + k[i] + k[Math.min(k.length - 1, i + 1)]) / 3);
    const m = mean(sm);
    const r = rom(sm);
    if (r >= 10) {
      const peaks = [];
      for (let i = 1; i < sm.length - 1; i++) {
        if (sm[i] < sm[i - 1] && sm[i] <= sm[i + 1] && sm[i] < m - 0.25 * r) {
          const t = refinePeakTime(ks.map((x) => x.t), sm.map((v) => -v), i);
          const last = peaks[peaks.length - 1];
          if (last && t - last.t < 0.3) {
            if (sm[i] < last.v) { last.t = t; last.v = sm[i]; }
          } else peaks.push({ t, v: sm[i] });
        }
      }
      const iv = [];
      for (let i = 1; i < peaks.length; i++) {
        const dt = peaks[i].t - peaks[i - 1].t;
        if (dt >= 0.3 && dt <= 0.9) iv.push(dt);
      }
      if (iv.length >= 3) return Math.round((2 * 60) / robustInterval(iv));
    }
  }
  // fall back to the vertical-bounce cadence (works in torso-only / head-on shots)
  const bp = samples.filter((s) => s.y != null && s.h);
  return cadenceFromBounce(bp);
}

const col = (samples, k) => samples.map((s) => s[k]).filter((v) => v != null);

export function windowMetrics(samples, footageSpeed = 1) {
  if (!samples || samples.length < 8) return null;
  const tr = col(samples, 'trunk');
  const hp = col(samples, 'hip');
  const kn = col(samples, 'knee');
  const an = col(samples, 'ankle');
  const N = 8;
  return {
    trunk: tr.length >= N ? mean(tr) : null,
    hipROM: hp.length >= N ? rom(hp) : null,
    kneeROM: kn.length >= N ? rom(kn) : null,
    ankleROM: an.length >= N ? rom(an) : null,
    cadence: estimateCadence(footageSpeed === 1 ? samples : samples.map((s) => ({ ...s, t: s.t * footageSpeed }))),
    span: samples[samples.length - 1].t - samples[0].t,
  };
}

export function levelFor(absDelta, ok) {
  if (absDelta <= ok) return 'ok';
  if (absDelta <= ok * 2) return 'warn';
  return 'alert';
}

// 100 = identical to the best run. Within tolerance stays >= 90.
export function scoreMetric(absDelta, ok) {
  if (absDelta <= ok) return 100 - 10 * (absDelta / ok);
  if (absDelta <= ok * 2) return 90 - 30 * ((absDelta - ok) / ok);
  return Math.max(0, 60 - 30 * ((absDelta - ok * 2) / (ok * 2)));
}

export function indexLevel(index) {
  if (index >= 90) return 'ok';
  if (index >= 75) return 'warn';
  return 'alert';
}

export function compareLive(live, base) {
  let wSum = 0;
  let sSum = 0;
  const rows = METRICS.map((m) => {
    const l = live[m.key];
    const b = base[m.key];
    if (l == null || b == null) {
      return { key: m.key, label: m.label, unit: m.unit, live: l == null ? null : round1(l), ref: b == null ? null : round1(b), delta: null, level: 'na' };
    }
    const d = l - b;
    const score = scoreMetric(Math.abs(d), m.ok);
    wSum += m.w;
    sSum += m.w * score;
    return {
      key: m.key,
      label: m.label,
      unit: m.unit,
      live: round1(l),
      ref: round1(b),
      delta: round1(d),
      level: levelFor(Math.abs(d), m.ok),
    };
  });
  return { rows, index: wSum ? sSum / wSum : null };
}

// Synthetic "best run": the demo runner without the late-run trunk collapse (for testing the training flow)
export function buildSyntheticReference(config) {
  const samples = [];
  for (let t = 0; t <= 12; t += 1 / 15) {
    const ev = evaluateRunnerFrame(generateDemoLandmarks(t, false), config, t);
    if (ev) samples.push(sampleFromEval(ev, t));
  }
  return samples;
}
