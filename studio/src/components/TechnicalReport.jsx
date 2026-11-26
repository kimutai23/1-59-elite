import React, { useMemo } from 'react';
import { summarize, observations, segmentShots, reportToCsv } from '../utils/gait';
import { formatTime } from '../utils/motion';

const CONF = { High: '#0f7a4a', Medium: '#9a6400', Low: '#6d7278' };

export default function TechnicalReport({ records, fromFullScan, config, footageSpeed, athlete, response, canScan, scan, onFullScan, onClearScan, onCancelScan, onSeek }) {
  const data = useMemo(() => {
    if (!records.length) return null;
    return {
      report: summarize(records, { footageSpeed }),
      obs: observations(records, config, { footageSpeed }),
      shots: segmentShots(records).filter((s) => s.t1 - s.t0 >= 0.5),
    };
  }, [records, config, footageSpeed]);

  const download = () => {
    const blob = new Blob([reportToCsv(data.report, data.obs, footageSpeed)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `technical-report-${athlete.replace(/\W+/g, '-')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const c = data?.report.coverage;
  return (
    <div className="tech-report">
      <div className="tech-head">
        <strong>Technical report</strong>
        <div className="controls-row">
          {scan ? <button onClick={onCancelScan}>Cancel scan ({Math.round(scan.progress * 100)}%)</button>
            : <button disabled={!canScan} onClick={onFullScan} title="Analyses every frame from the current position">Full-clip scan</button>}
          {fromFullScan && <button onClick={onClearScan}>Back to live</button>}
          <button disabled={!data} onClick={download}>Export CSV</button>
        </div>
      </div>

      <div className="muted tech-note"><strong>Training response:</strong> {response.message}</div>

      {!data ? (
        <div className="muted tech-note">Load a video and click a runner. Results build during playback; use Full-clip scan for every frame.</div>
      ) : (
        <>
          <div className="muted tech-note">
            {fromFullScan ? 'Full scan' : 'Live (played frames only)'} • video {formatTime(c.start)}–{formatTime(c.end)} s •
            {' '}{c.usable}/{c.frames} tracked frames usable • side/3-4: {c.side} • front/rear: {c.frontal} • far: {c.tiny}
            {footageSpeed !== 1 && ` • slow-motion ${footageSpeed}x applied to cadence and speed; times shown are video times`}
          </div>

          <div className="corner-title">Observation log (click to jump)</div>
          {data.obs.length === 0 && <div className="muted tech-note">No flagged observations in the measurable footage. This does not mean the technique is faultless.</div>}
          {data.obs.map((o) => (
            <button key={`${o.key}-${o.t0}`} className="tech-obs" onClick={() => onSeek(o.t0)}>
              <span className="tech-time">{formatTime(o.t0)}–{formatTime(o.t1)}</span>
              <span>{o.title}: <strong>{o.value}</strong></span>
              <span style={{ color: CONF[o.confidence] }}>{o.confidence}</span>
            </button>
          ))}

          {data.report.sections.map((s) => (
            <table key={s.title} className="tech-table">
              <thead><tr><th>{s.title}</th><th>Median</th><th>Spread</th><th>Data strength</th></tr></thead>
              <tbody>
                {s.rows.map((r) => (r.value == null ? (
                  <tr key={r.label} className="muted"><td>{r.label}</td><td colSpan={3}>— {r.reason}</td></tr>
                ) : (
                  <tr key={r.label}>
                    <td>{r.label}</td>
                    <td><strong>{r.value}{r.unit}</strong></td>
                    <td>{r.low != null ? `${r.low} to ${r.high}` : '—'}</td>
                    <td style={{ color: CONF[r.confidence] }}>{r.confidence} <span className="muted">n={r.n}</span></td>
                  </tr>
                )))}
              </tbody>
            </table>
          ))}

          <div className="corner-title">Shot timeline</div>
          <div className="controls-row">
            {data.shots.slice(0, 40).map((s) => (
              <button key={s.t0} onClick={() => onSeek(s.t0)}>{formatTime(s.t0)}–{formatTime(s.t1)} {s.kind}</button>
            ))}
          </div>
          <div className="muted tech-note">
            2D video estimates, not lab measurements. Data strength reflects frame count and runner size, not proven accuracy.
            Flag limits are starter values for the coach to set. Not a medical assessment.
          </div>
        </>
      )}
    </div>
  );
}
