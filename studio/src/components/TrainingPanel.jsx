import React, { useEffect, useState } from 'react';
import { indexLevel } from '../utils/compare';

const fmtDeg = (v) => (v == null ? 'n/a' : `${Math.round(v)}°`);
const COLOR = { ok: '#0f7a4a', warn: '#9a6400', alert: '#c0392b' };

export default function TrainingPanel({
  athlete,
  onAthlete,
  training,
  config,
  scan,
  notice,
  stageRole,
  onUploadReference,
  onSyntheticReference,
  onClearReference,
  onSaveTrial,
  onClearTrials,
  onCancelScan,
}) {
  const [draft, setDraft] = useState(athlete);
  useEffect(() => setDraft(athlete), [athlete]);

  const { reference, trials } = training;
  const sideMismatch = reference && reference.side !== config.side;
  const busy = !!scan;

  return (
    <div className="training">
      <div className="training-head">
        <strong>Training session</strong>
        <input
          className="athlete-input"
          value={draft}
          maxLength={40}
          placeholder="Athlete name"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => draft.trim() && draft.trim() !== athlete && onAthlete(draft.trim())}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </div>

      {/* BEST RUN (REFERENCE) */}
      <div className="slider-item">
        <div style={{ marginBottom: 6 }}>
          <strong>Best run (reference)</strong>
        </div>
        {reference ? (
          <div className="muted" style={{ marginBottom: 6, lineHeight: 1.5 }}>
            <span className="green">● Saved</span> — {reference.label} • {reference.duration.toFixed(1)}s •{' '}
            {reference.samples.length} frames • {reference.side.toUpperCase()} side
            <br />
            Baseline: trunk {fmtDeg(reference.baseline.trunk)} • knee range {fmtDeg(reference.baseline.kneeROM)} •
            cadence {reference.baseline.cadence ?? '—'} spm
          </div>
        ) : (
          <div className="muted" style={{ marginBottom: 6, lineHeight: 1.5 }}>
            1) Upload the athlete's best video 2) Click the runner 3) AI scans it and saves the baseline.
            Every later trial is compared against it live.
          </div>
        )}
        {sideMismatch && (
          <div className="amber" style={{ marginBottom: 6 }}>
            Reference was scanned on the {reference.side.toUpperCase()} side — switch “Analyzed Side” to match.
          </div>
        )}
        <div className="controls-row">
          <label className={`upload-btn ${busy ? 'disabled' : ''}`}>
            {reference ? 'Replace best-run video' : 'Upload best-run video'}
            <input
              type="file"
              accept="video/*"
              hidden
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onUploadReference(f);
                e.target.value = '';
              }}
            />
          </label>
          <button disabled={busy} onClick={onSyntheticReference}>Synthetic reference (test)</button>
          {reference && <button disabled={busy} onClick={onClearReference}>Clear</button>}
        </div>

        {stageRole === 'reference' && !scan && (
          <div className="accent" style={{ marginTop: 6 }}>
            Best-run video loaded — click the runner on the stage to scan them.
          </div>
        )}
        {scan && (
          <div style={{ marginTop: 8 }}>
            <div className="muted" style={{ marginBottom: 4 }}>
              {scan.label || 'Scanning best run'}… {Math.round(scan.progress * 100)}%
            </div>
            <div className="progress"><div style={{ width: `${Math.round(scan.progress * 100)}%` }} /></div>
            <button style={{ marginTop: 6 }} onClick={onCancelScan}>Cancel</button>
          </div>
        )}
      </div>

      {/* TRIALS */}
      <div className="slider-item">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <strong>Trials vs best run</strong>
          <div className="controls-row">
            <button className="primary" disabled={!reference} onClick={onSaveTrial}>Save trial result</button>
            {trials.length > 0 && <button onClick={onClearTrials}>Clear</button>}
          </div>
        </div>
        {!reference && <div className="muted">Set a best run first, then upload trial videos with the top-bar button.</div>}
        {reference && trials.length === 0 && (
          <div className="muted">
            Upload a trial video (top bar), click the runner, and watch the live comparison. Results are saved here when the video ends.
          </div>
        )}
        {trials.map((t, i) => {
          const prev = i > 0 ? trials[i - 1].index : null;
          const diff = prev == null ? null : t.index - prev;
          return (
            <div key={t.id} className="trial-row">
              <span>{t.label}</span>
              <span style={{ color: COLOR[indexLevel(t.index)], fontWeight: 700 }}>{t.index}%</span>
              <span style={{ color: diff == null ? '#6d7278' : diff >= 0 ? COLOR.ok : COLOR.alert, fontWeight: 700 }}>
                {diff == null ? 'first trial' : diff === 0 ? '• same' : diff > 0 ? `▲ +${diff}` : `▼ ${diff}`}
              </span>
              <span className="muted">{t.source === 'demo' ? 'demo' : 'video'} • {t.duration.toFixed(0)}s</span>
            </div>
          );
        })}
      </div>

      {notice && <div className="notice">{notice}</div>}
    </div>
  );
}
