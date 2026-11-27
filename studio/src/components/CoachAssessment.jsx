import React from 'react';
import { STATUS } from '../utils/engine/config';
import { SOURCE_NOTES } from '../utils/engine/adapter';

const LEVEL_COLOR = { risk: '#a5271a', watch: '#9a6400', info: '#0f7a4a' };
const LEVEL_LABEL = { risk: 'possible risk', watch: 'watch', info: 'note' };

export default function CoachAssessment({ athlete, assessment, feedback, missing, sync, lang, onLang }) {
  const status = assessment?.status || 'UNKNOWN';
  const pillClass = ['GREEN', 'AMBER', 'RED'].includes(status) ? status : 'UNKNOWN';
  const sw = lang === 'sw';
  const cues = feedback?.cues || [];
  const contributors = assessment?.contributors || [];
  const formPoints = assessment?.form_points ?? 0;
  const logPoints = assessment?.log_points ?? 0;
  const score = assessment?.score ?? formPoints + logPoints;

  return (
    <div className="coach">
      <div className="coach-head">
        <strong>Coach assessment</strong>
        <div className="coach-lang">
          <button className={!sw ? 'on' : ''} onClick={() => onLang('en')}>EN</button>
          <button className={sw ? 'on' : ''} onClick={() => onLang('sw')}>SW</button>
        </div>
      </div>

      <div className="coach-status">
        <span className={`pill ${pillClass}`}><span className="dot" />{{ RED: 'Red', AMBER: 'Amber', GREEN: 'Green' }[pillClass] || 'No data'}</span>
        <span className="coach-score">
          form {formPoints} + log {logPoints} = {score}
        </span>
      </div>

      <div className="coach-reason">{assessment?.reason || 'No sessions recorded yet for this athlete.'}</div>

      <div className="muted coach-line">
        Baseline: {assessment?.baseline_source ? assessment.baseline_source : 'first measured session (becomes the starting point)'}
        {assessment?.latest_session_id != null && ` • latest session #${assessment.latest_session_id}`}
      </div>

      {cues.length > 0 && (
        <>
          <div className="corner-title">What the coach should check</div>
          <div className="coach-cues">
            {cues.map((c, i) => (
              <div key={`${c.id}-${i}`} className={`coach-cue ${c.level || ''}`}>
                <div className="coach-cue-top">
                  <span style={{ color: LEVEL_COLOR[c.level] || '#6d7278' }}>{LEVEL_LABEL[c.level] || c.level}</span>
                  <span>{c.text}</span>
                </div>
                {sw && <div className="coach-sw">{c.sw}</div>}
              </div>
            ))}
          </div>
        </>
      )}

      {feedback?.summary && <div className="muted coach-line">{feedback.summary}</div>}

      {contributors.length > 0 && (
        <>
          <div className="corner-title">How it decides</div>
          <div className="coach-points">
            {contributors.map((c, i) => (
              <div key={`${c.text}-${i}`} className="coach-points-row">
                <span className={`tag ${c.source}`}>{c.source === 'log' ? 'log' : 'form'}</span>
                <span style={{ flex: 1 }}>{c.text}</span>
                <span className="muted">+{c.points}</span>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="muted coach-line coach-rules">
        AMBER at {STATUS.amber_score} points, RED at {STATUS.red_score}. Compared with this athlete&apos;s own
        baseline, never an ideal runner. Possible risk only - the coach decides.
      </div>

      {missing?.length > 0 && (
        <div className="muted coach-line coach-missing">
          Not measured in this clip (left out of the scoring, not assumed normal):{' '}
          {missing.map((k) => SOURCE_NOTES[k] || k).join(' • ')}
        </div>
      )}

      <div className={`coach-sync ${sync?.online ? 'on' : ''}`}>
        {sync?.online
          ? `Backend connected - ${sync.message}`
          : `Backend offline - saved in this browser only (${sync?.message || 'no server on 127.0.0.1:8000'})`}
      </div>
    </div>
  );
}
