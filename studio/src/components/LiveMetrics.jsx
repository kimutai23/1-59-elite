import React from 'react';
import { formatPace } from '../utils/motion';

// Shows only what is genuinely measurable in the current shot (shared by presenter HUD and TV HUD).
export default function LiveMetrics({ metrics, compact = false }) {
  if (!metrics) return null;
  const { framing, cameraRange, cadence, strides, speed, avgSpeed, step, segLabel, lock } = metrics;
  const noClock = speed == null;

  return (
    <div className="live-metrics" style={compact ? { marginTop: 6, paddingTop: 6, borderTop: '1px solid rgba(255,255,255,0.14)' } : undefined}>
      {!compact && <div className="corner-title">Live Metrics</div>}
      <div className="live-badge">{framing?.label || lock || 'NO RUNNER LOCKED'}</div>
      {cameraRange && <div className="distance-indicator">CAMERA VIEW: <strong>{cameraRange}</strong></div>}
      <div>
        Cadence: <strong>{cadence != null ? `${cadence} spm` : '—'}</strong>
        {' '}• Strides: <strong>{strides ?? 0}</strong>
        {step != null && (
          <>
            {' '}• Step: <strong>{step.toFixed(2)} m</strong>
          </>
        )}
      </div>
      {noClock ? (
        <div className="muted">Pace / speed: set the race clock (Race Clock panel)</div>
      ) : (
        <>
          <div>
            Speed: <strong>{speed.toFixed(2)} m/s</strong> • Pace: <strong>{formatPace(speed)}</strong>
          </div>
          <div className="muted">
            {segLabel ? `Segment ${segLabel}` : 'Segment'}
            {avgSpeed ? ` • avg ${formatPace(avgSpeed)}` : ''}
          </div>
        </>
      )}
    </div>
  );
}
