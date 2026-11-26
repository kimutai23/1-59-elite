import React from 'react';
import { indexLevel } from '../utils/compare';

// shown on the dark stage HUD, so the bright variants of the dashboard colours
const COLOR = { ok: '#5fd7a0', warn: '#ffc357', alert: '#ff8377', na: '#9aa0a7' };

function arrow(delta) {
  if (delta == null || delta === 0) return '•';
  return delta > 0 ? '▲' : '▼';
}

// Live "Performance vs Best Run" read-out (shared by the presenter HUD and the TV HUD)
export default function ComparePanel({ compare }) {
  if (!compare) return null;

  if (!compare.ready) {
    return (
      <>
        <div className="corner-title">Performance vs Best Run</div>
        <div className="muted">Calibrating live window… {Math.max(0, 2.5 - (compare.span || 0)).toFixed(1)}s</div>
      </>
    );
  }

  const lvl = indexLevel(compare.index);
  const trend = compare.trend;
  return (
    <>
      <div className="corner-title">Performance vs Best Run</div>
      <div className="cmp-head">
        <span className="cmp-index" style={{ color: COLOR[lvl] }}>{Math.round(compare.index)}%</span>
        {trend != null && (
          <span style={{ color: trend >= 0 ? COLOR.ok : COLOR.alert, fontWeight: 700 }}>
            {trend >= 0 ? '▲ +' : '▼ '}{trend.toFixed(1)} <span className="muted">/3s</span>
          </span>
        )}
      </div>
      <div className="cmp-rows">
        {compare.rows.map((r) => (
          <div key={r.key} className="cmp-row">
            <span className="muted">{r.label}</span>
            <span>{r.live == null ? '—' : `${r.live}${r.unit}`}</span>
            <span style={{ color: COLOR[r.level], fontWeight: 700 }}>
              {r.delta == null ? '—' : `${arrow(r.delta)} ${r.delta > 0 ? '+' : ''}${r.delta}`}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}
