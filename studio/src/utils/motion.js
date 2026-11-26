// Real (measured) motion metrics that work in any framing: cadence from the body's vertical bounce,
// plus pace / speed / step length from a race clock the coach sets from the video.

const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Average interval after dropping outliers (missed / double peaks): robust AND unbiased by frame quantisation
// (a plain median of 7- and 8-frame intervals at 25 fps is biased ~5%).
export function robustInterval(iv) {
  if (!iv.length) return null;
  const med = median(iv);
  const keep = iv.filter((v) => Math.abs(v - med) <= 0.25 * med);
  return keep.length ? mean(keep) : med;
}

// parabolic refinement of a peak's time from its two neighbours (sub-frame accuracy)
export function refinePeakTime(ts, vs, i) {
  const a = vs[i - 1], b = vs[i], c = vs[i + 1];
  const den = a - 2 * b + c;
  if (!den) return ts[i];
  const off = Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den));
  const step = off >= 0 ? ts[i + 1] - ts[i] : ts[i] - ts[i - 1];
  return ts[i] + off * step;
}

// ---------- cadence from vertical bounce ----------
// pts: [{ t, y, h }]  y = hip (or shoulder) height in the frame (0..1, down is +), h = body height estimate.
// The centre of mass bounces once per STEP, so bounce cycles/min = steps/min (spm).
export function cadenceFromBounce(pts, { minSpan = 2, trendWin = 0.9, minGap = 0.2, minAmp = 0.012 } = {}) {
  if (!pts || pts.length < 20) return null;
  const span = pts[pts.length - 1].t - pts[0].t;
  if (span < minSpan) return null;

  const hMean = mean(pts.map((p) => p.h || 0));
  if (!hMean) return null;

  // detrend with a moving average so camera tilt / runner drift does not matter
  const d = pts.map((p, i) => {
    let sum = 0;
    let n = 0;
    for (let j = i; j >= 0 && pts[i].t - pts[j].t <= trendWin / 2; j--) { sum += pts[j].y; n++; }
    for (let j = i + 1; j < pts.length && pts[j].t - pts[i].t <= trendWin / 2; j++) { sum += pts[j].y; n++; }
    return p.y - sum / n;
  });
  const sm = d.map((_, i) => (d[Math.max(0, i - 1)] + d[i] + d[Math.min(d.length - 1, i + 1)]) / 3);

  const thr = (minAmp / 2) * hMean; // peak must rise this far above the trend
  const peaks = [];
  for (let i = 1; i < sm.length - 1; i++) {
    if (sm[i] > sm[i - 1] && sm[i] >= sm[i + 1] && sm[i] > thr) {
      const t = refinePeakTime(pts.map((p) => p.t), sm, i);
      const last = peaks[peaks.length - 1];
      if (last && t - last.t < minGap) {
        if (sm[i] > last.v) { last.t = t; last.v = sm[i]; }
      } else peaks.push({ t, v: sm[i] });
    }
  }
  if (peaks.length < 5) return null;
  // median step interval is robust to missed peaks and to gaps (camera cuts)
  const iv = [];
  for (let i = 1; i < peaks.length; i++) {
    const dt = peaks[i].t - peaks[i - 1].t;
    if (dt >= 0.2 && dt <= 0.55) iv.push(dt); // 109..300 steps/min
  }
  if (iv.length < 4) return null;
  return Math.round(60 / robustInterval(iv));
}

// Vertical bounce point (hips, else shoulders) used for cadence in ANY framing
export function bouncePoint(lm, side, fr) {
  if (!lm || !fr || !fr.bodyH || fr.mode === 'none' || fr.mode === 'tiny') return null; // too small / unclean
  const s = side === 'right' ? 1 : 0;
  const ok = (p) => p && (p.visibility === undefined || p.visibility >= 0.5);
  let y = null;
  if (ok(lm[23]) && ok(lm[24])) y = (lm[23].y + lm[24].y) / 2;
  else if (ok(lm[23 + s])) y = lm[23 + s].y;
  else if (ok(lm[11]) && ok(lm[12])) y = (lm[11].y + lm[12].y) / 2;
  else if (ok(lm[11 + s])) y = lm[11 + s].y;
  return y == null ? null : { y, h: fr.bodyH };
}

export function createStrideCounter({ minInterval = 0.22, minProminence = 0.004 } = {}) {
  let samples = [];
  let lastStepTime = -Infinity;
  let steps = 0;

  const counter = {
    update(point) {
      if (!point || !Number.isFinite(point.t) || !Number.isFinite(point.y)) {
        samples = [];
        return counter.count;
      }
      const last = samples[samples.length - 1];
      if (last && point.t <= last.t) {
        samples = [];
        lastStepTime = -Infinity;
      }
      samples.push(point);
      samples = samples.filter((sample) => point.t - sample.t <= 0.7);
      if (samples.length < 3) return counter.count;

      const [before, peak, after] = samples.slice(-3);
      if (peak.y <= before.y || peak.y < after.y || peak.t - lastStepTime < minInterval) return counter.count;
      const trough = Math.min(...samples.slice(0, -2).map((sample) => sample.y));
      const prominence = peak.y - trough;
      if (trough === undefined || prominence < Math.max(minProminence, (peak.h || 0) * minProminence)) return counter.count;

      steps++;
      lastStepTime = peak.t;
      return counter.count;
    },
    clearWindow() {
      samples = [];
      lastStepTime = -Infinity;
    },
    reset() {
      counter.clearWindow();
      steps = 0;
    },
    get count() {
      return Math.floor(steps / 2);
    },
  };
  return counter;
}

// ---------- race clock ----------
// Next lap-line distance. Laps are counted back from the finish, so 1500 m gives 300, 700, 1100, 1500.
export function nextLapMark(lastDist, raceDistance, lap = 400) {
  if (lastDist >= raceDistance) return null;
  const first = raceDistance % lap || lap;
  return lastDist < first ? first : first + (Math.floor((lastDist - first) / lap) + 1) * lap;
}

// marks: [{ t, dist }] in video seconds and metres covered. The first mark should be the gun (dist 0).
export function formatPace(speedMs) {
  if (!speedMs || speedMs <= 0) return '—';
  const secPerKm = 1000 / speedMs;
  const m = Math.floor(secPerKm / 60);
  const s = Math.round(secPerKm % 60);
  return s === 60 ? `${m + 1}:00 /km` : `${m}:${String(s).padStart(2, '0')} /km`;
}

export function formatTime(sec) {
  if (sec == null || !Number.isFinite(sec)) return '—';
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return m > 0 ? `${m}:${s.toFixed(2).padStart(5, '0')}` : s.toFixed(2);
}

// Returns null until two marks exist.
export function raceStats(marks, t = null) {
  const m = [...(marks || [])].sort((a, b) => a.t - b.t);
  if (m.length < 2) return null;
  const segs = [];
  for (let i = 1; i < m.length; i++) {
    const dt = m[i].t - m[i - 1].t;
    const dd = m[i].dist - m[i - 1].dist;
    if (dt > 0.2 && dd > 0) {
      segs.push({ from: m[i - 1].dist, to: m[i].dist, time: dt, speed: dd / dt, t0: m[i - 1].t, t1: m[i].t });
    }
  }
  if (!segs.length) return null;
  const totalT = m[m.length - 1].t - m[0].t;
  const totalD = m[m.length - 1].dist - m[0].dist;
  // the segment containing the playhead (else the nearest earlier one) drives the "live" speed
  let cur = segs[0];
  if (t != null) {
    cur = segs.find((s) => t >= s.t0 && t <= s.t1) || [...segs].reverse().find((s) => s.t1 <= t) || segs[0];
  } else {
    cur = segs[segs.length - 1];
  }
  const avg = totalT > 0 ? totalD / totalT : null;
  return { segs, current: cur, speed: cur.speed, avgSpeed: avg, totalTime: totalT, totalDist: totalD };
}

// Step length (m) = speed (m/s) / steps-per-second
export function stepLength(speedMs, cadenceSpm) {
  if (!speedMs || !cadenceSpm) return null;
  return speedMs / (cadenceSpm / 60);
}
