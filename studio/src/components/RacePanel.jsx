import React, { useState } from 'react';
import { formatPace, formatTime, nextLapMark, raceStats } from '../utils/motion';

const EVENTS = [
  { label: '800 m', d: 800 },
  { label: '1500 m', d: 1500 },
  { label: '3000 m', d: 3000 },
  { label: '5000 m', d: 5000 },
  { label: '10,000 m', d: 10000 },
];

// Real pace/speed need real distances: mark the gun and each known point (e.g. every 400 m) on the video.
// Works for any framing — even when the athlete is too small/zoomed for joint angles.
export default function RacePanel({ marks, onMarks, distance, onDistance, currentTime, hasVideo }) {
  const [dist, setDist] = useState('');
  const sorted = [...marks].sort((a, b) => a.t - b.t);
  const last = sorted[sorted.length - 1];
  const stats = raceStats(sorted, null);
  const next = last ? nextLapMark(last.dist, distance) : null;

  const add = (d, label) => {
    if (!hasVideo) return;
    const t = Math.round(currentTime * 100) / 100;
    onMarks([...marks.filter((m) => Math.abs(m.t - t) > 0.05), { t, dist: d, label }]);
  };

  return (
    <div className="race-panel">
      <div className="panel-head"><strong>Race clock</strong><span className="muted" style={{ fontSize: 12 }}>pace &amp; speed</span></div>
      <div className="controls-row" style={{ gap: 6 }}>
        <select value={distance} onChange={(e) => onDistance(Number(e.target.value))}>
          {EVENTS.map((e) => <option key={e.d} value={e.d}>{e.label}</option>)}
        </select>
        <button disabled={!hasVideo} onClick={() => add(0, 'Gun')}>Mark gun (0 m)</button>
        <button disabled={!hasVideo || next == null} onClick={() => add(next, `${next} m`)}>
          {next == null ? 'Next lap line' : `Lap line here (${next} m)`}
        </button>
        <button disabled={!hasVideo || !last} onClick={() => add(distance, 'Finish')}>Mark finish</button>
      </div>
      <div className="controls-row" style={{ gap: 6, marginTop: 6 }}>
        <input
          type="number" min="0" placeholder="metres covered"
          value={dist} onChange={(e) => setDist(e.target.value)}
          style={{ width: 120 }}
        />
        <button disabled={!hasVideo || dist === ''} onClick={() => { add(Number(dist), `${dist} m`); setDist(''); }}>Mark at current time</button>
        <button disabled={!marks.length} onClick={() => onMarks([])}>Reset</button>
      </div>
      {!hasVideo && <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>Load a video, scrub to the gun / a lap line, then mark it.</div>}
      {sorted.length > 0 && (
        <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
          {sorted.map((m, i) => {
            const prev = sorted[i - 1];
            const seg = prev && m.t > prev.t && m.dist > prev.dist ? (m.dist - prev.dist) / (m.t - prev.t) : null;
            return (
              <div key={m.t}>
                {m.label || `${m.dist} m`} @ {formatTime(m.t)}s{seg ? ` — ${formatPace(seg)} (${seg.toFixed(2)} m/s)` : ''}
              </div>
            );
          })}
          {stats && <div>Average: <strong>{formatPace(stats.avgSpeed)}</strong> over {stats.totalDist} m</div>}
        </div>
      )}
    </div>
  );
}
