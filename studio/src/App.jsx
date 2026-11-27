import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import SciChartTelemetry from './components/SciChartTelemetry';
import ComparePanel from './components/ComparePanel';
import TrainingPanel from './components/TrainingPanel';
import { PROFILES, collectFrameConstraints, evaluateRunnerFrame, generateDemoLandmarks } from './utils/biomechanics';
import { drawBiomechHUD, drawCandidates } from './utils/drawHud';
import { connectHeartRateStrap, isBleSupported } from './utils/bleHeartRate';
import { trackPose, pickPoseAt, makeAnchor, followAnchor, createPoseFilter } from './utils/tracking';
import { assessFraming, pickBestRunner, createDirTracker } from './utils/framing';
import { createCutDetector } from './utils/shots';
import { bouncePoint, cadenceFromBounce, createStrideCounter, raceStats, stepLength } from './utils/motion';
import RacePanel from './components/RacePanel';
import TechnicalReport from './components/TechnicalReport';
import { measureFrame, makeRecord, trainingResponse } from './utils/gait';
import { createZoomer, ZOOM_MIN_BODY_PX } from './utils/zoom';
import LiveMetrics from './components/LiveMetrics';
import { windowMetrics, compareLive, sampleFromEval, buildSyntheticReference, estimateCadence } from './utils/compare';
import { scanRunnerVideo } from './utils/scanner';
import { loadTraining, saveTraining } from './utils/storage';
import CoachAssessment from './components/CoachAssessment';
import { athleteStatus, baselineFromSessions, sessionFeedback } from './utils/engine/assess';
import { engineMetricsFrom, sessionFromTrial } from './utils/engine/adapter';
import { health, listAthletes, mirrorSession, pullAthlete, trialFromRemote } from './utils/engine/sync';

const DEMO_LOOP_SECONDS = 12;
const FRAME_STEP = 1 / 30;
const UI_INTERVAL_MS = 33; // ~30 fps React/TV updates; canvas still draws every frame
const LIVE_WINDOW_S = 4; // rolling window used for the live comparison
const MIN_WINDOW_S = 2.5;
const MAX_TRIAL_SAMPLES = 30000;
const BOUNCE_WINDOW_S = 6;
// 'full' is more accurate (esp. for small / distant runners); set VITE_POSE_MODEL=lite on a slow stage laptop
const POSE_MODEL = import.meta.env.VITE_POSE_MODEL === 'lite' ? 'lite' : 'full';
// true after `npm run offline:pose`: load MediaPipe WASM + model from /public instead of the CDNs
const OFFLINE_POSE = import.meta.env.VITE_MEDIAPIPE_OFFLINE === 'true';

const LAST_ATHLETE_KEY = 'elite159.studioAthlete';
function rememberedAthlete() {
  try { return localStorage.getItem(LAST_ATHLETE_KEY) || 'Athlete 1'; } catch { return 'Athlete 1'; }
}

// Analysis Studio page. The shell (Shell.jsx) passes the athlete from
// #/studio?athlete=<name>, or null when the link names nobody.
export default function App({ initialAthlete = null }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const poseRef = useRef(null);
  const channelRef = useRef(null);
  const bleRef = useRef(null);
  const bleHrRef = useRef(null);

  const rafRef = useRef(null);
  const lastMediaPipeTs = useRef(0);
  const lastDetectedTime = useRef(-1);
  const emptyRetries = useRef(0);
  const simTimeRef = useRef(0);
  const lastLandmarks = useRef(null);
  const poseFilterRef = useRef(null); // swap fix + adaptive smoothing for the tracked runner
  if (!poseFilterRef.current) poseFilterRef.current = createPoseFilter();
  const samplesRef = useRef([]);
  const lastUiPush = useRef(0);

  // multi-runner tracking
  const candidatesRef = useRef([]); // all poses detected in the latest frame
  const selectionRef = useRef(null); // anchor {x,y} of the chosen runner (null = still picking)
  const selectedIdxRef = useRef(-1);
  const lostCountRef = useRef(0);
  const reacquireRef = useRef(false);

  // training / comparison
  const trialSamplesRef = useRef([]);
  const indexHistoryRef = useRef([]);
  const trialSavedRef = useRef(false);
  const scanLockRef = useRef(false);
  const scanCancelRef = useRef(false);

  // adaptive framing / broadcast handling
  const cutDetRef = useRef(null);
  const relockRef = useRef(false);
  const bounceBufRef = useRef([]);
  const strideCounterRef = useRef(createStrideCounter());
  const constraintClockRef = useRef(0);
  const lastDirRef = useRef(1);
  const dirTrackerRef = useRef(null);
  const cadenceRef = useRef({ v: null, t: -99 });
  const recordsRef = useRef([]); // per-frame records for the technical report
  const zoomRef = useRef(null); // far-range second pass
  const zoomedRef = useRef(false); // current landmarks came from the zoom pass

  const [videoUrl, setVideoUrl] = useState(null);
  const [stageRole, setStageRole] = useState('normal'); // 'normal' (free / trial) | 'reference'
  const [selected, setSelected] = useState(false);
  const [aiStatus, setAiStatus] = useState('Loading pose model…');
  const [isPlaying, setIsPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [hudOnly, setHudOnly] = useState(false);

  const [config, setConfig] = useState(PROFILES.distance);
  const [wearableEnabled, setWearableEnabled] = useState(false);
  const [bleName, setBleName] = useState(null);
  const [bleNote, setBleNote] = useState('');
  const [samples, setSamples] = useState([]);
  const [liveHud, setLiveHud] = useState(null);

  const [athlete, setAthlete] = useState(() => initialAthlete || rememberedAthlete());
  const [training, setTraining] = useState(() => loadTraining(initialAthlete || rememberedAthlete()));
  const [squad, setSquad] = useState([]); // athletes on the backend, for the picker
  const [scan, setScan] = useState(null);
  const [notice, setNotice] = useState('');
  const [lang, setLang] = useState(() => {
    try { return localStorage.getItem('kimbia.lang') || 'en'; } catch { return 'en'; }
  });
  const [sync, setSync] = useState({ online: false, message: 'no server on 127.0.0.1:8000' });
  const [logs, setLogs] = useState([]); // training logs live in the backend; the traffic light needs them
  const [autoLock, setAutoLock] = useState(true); // broadcast footage: re-lock on the clearest runner after every camera cut
  const [raceMarks, setRaceMarks] = useState([]);
  const [raceDistance, setRaceDistance] = useState(1500);
  const [cameraView, setCameraView] = useState('auto');
  const [footageSpeed, setFootageSpeed] = useState(1); // 0.5 = the clip is half-speed slow motion
  const [farZoom, setFarZoom] = useState(true);
  const [fullScan, setFullScan] = useState(null); // records from the every-frame scan
  const [liveRecords, setLiveRecords] = useState([]);

  // Mirror of latest state for the animation loop (so the loop never restarts)
  const live = useRef({});
  live.current = { videoUrl, isPlaying, speed, config, wearableEnabled, training, athlete, autoLock, raceMarks, cameraView, footageSpeed, farZoom };

  const resetSamples = useCallback(() => {
    samplesRef.current = [];
    setSamples([]);
  }, []);

  const resetTrialBuffers = useCallback(() => {
    trialSamplesRef.current = [];
    indexHistoryRef.current = [];
    recordsRef.current = [];
    setLiveRecords([]);
    trialSavedRef.current = false;
  }, []);

  // the live report refreshes once a second
  useEffect(() => {
    const id = setInterval(() => setLiveRecords((prev) => {
      const r = recordsRef.current;
      return r.length === prev.length && r[r.length - 1] === prev[prev.length - 1] ? prev : r.slice();
    }), 1000);
    return () => clearInterval(id);
  }, []);

  const nextTs = useCallback(() => {
    lastMediaPipeTs.current = Math.max(lastMediaPipeTs.current + 1, Math.round(performance.now()));
    return lastMediaPipeTs.current;
  }, []);

  // ---- MediaPipe Pose Landmarker (VIDEO mode, several runners) ----
  useEffect(() => {
    let active = true;
    async function initPose() {
      try {
        const vision = await FilesetResolver.forVisionTasks(
          OFFLINE_POSE ? '/mediapipe-wasm' : 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm'
        );
        const modelPath = OFFLINE_POSE
              ? `/models/pose_landmarker_${POSE_MODEL}.task`
              : `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${POSE_MODEL}/float16/1/pose_landmarker_${POSE_MODEL}.task`;
        const landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: modelPath, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numPoses: 8,
        });
        if (active) {
          poseRef.current = landmarker;
          setAiStatus('Pose model ready');
        }
        try {
          const still = await PoseLandmarker.createFromOptions(vision, {
            baseOptions: { modelAssetPath: modelPath, delegate: 'GPU' },
            runningMode: 'IMAGE',
            numPoses: 2,
          });
          if (active) zoomRef.current = createZoomer(still);
        } catch {
          /* far-range zoom unavailable; normal detection still works */
        }
      } catch {
        if (active) setAiStatus('Pose model unavailable (offline): demo runner only');
      }
    }
    initPose();
    return () => {
      active = false;
    };
  }, []);

  // ---- BroadcastChannel to the TV window ----
  useEffect(() => {
    const channel = new BroadcastChannel('kimbia-ai-sync');
    channelRef.current = channel;
    channel.onmessage = (e) => {
      if (e.data?.type === 'TV_READY' && live.current.videoUrl) {
        channel.postMessage({ type: 'VIDEO_SRC', videoUrl: live.current.videoUrl });
      }
    };
    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, []);

  // ---- 'H' key: HUD-only backup mode for single-screen / mirrored HDMI ----
  useEffect(() => {
    const onKey = (e) => {
      if (e.key.toLowerCase() === 'h' && !['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) {
        setHudOnly((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ---- Athlete follows the link ("Open in Analysis Studio" on another athlete page) ----
  useEffect(() => {
    if (initialAthlete) setAthlete(initialAthlete);
  }, [initialAthlete]);

  // ---- ...and the link follows the athlete, so refresh / back / sharing keep it ----
  useEffect(() => {
    try { localStorage.setItem(LAST_ATHLETE_KEY, athlete); } catch { /* private mode */ }
    const url = `#/studio?athlete=${encodeURIComponent(athlete)}`;
    // replaceState does not fire hashchange, so the loaded video is kept
    if (window.location.hash !== url) window.history.replaceState(null, '', url);
  }, [athlete]);

  // ---- Squad list for the athlete picker ----
  useEffect(() => {
    let alive = true;
    listAthletes().then((list) => alive && setSquad(list));
    return () => { alive = false; };
  }, [sync.online]);

  // ---- Is the SQLite backend up? (the app works either way) ----
  useEffect(() => {
    // Re-check every 15 s: the backend may start after the studio, and a busy
    // page (pose model loading) can miss one probe.
    let alive = true;
    const check = (force) => health({ force }).then((h) => {
      if (!alive) return;
      setSync((cur) => (cur.online === h.online ? cur
        : { online: h.online, message: h.online ? 'connected' : 'no server on 127.0.0.1:8000' }));
    });
    check(false);
    const id = setInterval(() => check(true), 15000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  // ---- Load that athlete's saved best run + trials when the name changes ----
  useEffect(() => {
    setTraining(loadTraining(athlete));
    resetTrialBuffers();
    resetSamples();

    // Pull anything the backend has that this browser does not, so history
    // survives a move between machines. Local data is never overwritten.
    let cancelled = false;
    pullAthlete(athlete).then((remote) => {
      if (cancelled) return;
      setLogs(remote.logs || []);
      setSync({
        online: remote.online,
        message: remote.online ? `${remote.sessions.length} session(s), ${remote.logs.length} log(s) on server` : 'no server on 127.0.0.1:8000',
      });
      if (!remote.online || !remote.sessions.length) return;
      setTraining((cur) => {
        const known = new Set((cur.trials || []).map((t) => t.remoteId).filter(Boolean));
        const extra = remote.sessions.map(trialFromRemote).filter((t) => !known.has(t.remoteId));
        if (!extra.length) return cur;
        const trials = [...(cur.trials || []), ...extra].sort((a, b) => String(a.date).localeCompare(String(b.date)));
        const next = { ...cur, trials };
        saveTraining(athlete, next);
        return next;
      });
    });
    return () => { cancelled = true; };
  }, [athlete, resetTrialBuffers, resetSamples]);

  // ---- Main HUD + telemetry loop (runs once) ----
  useEffect(() => {
    let lastClock = performance.now();

    const tick = (now) => {
      const dt = Math.min(0.1, (now - lastClock) / 1000);
      lastClock = now;

      const { videoUrl: url, isPlaying: playingState, speed: rate, config: cfg, wearableEnabled: wearOn, training: tr, athlete: who, autoLock: autoLockOn, raceMarks: marks, cameraView: camView, footageSpeed: fSpeed, farZoom: zoomOn } = live.current;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!canvas) {
        rafRef.current = requestAnimationFrame(tick);
        return;
      }

      let t = simTimeRef.current;
      let playing = playingState;
      let fresh = false;

      if (url) {
        // ---- Real video mode ----
        if (video && video.readyState >= 2) {
          t = video.currentTime;
          playing = !video.paused;
          if (video.playbackRate !== rate) video.playbackRate = rate;
          if (video.videoWidth && (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight)) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
          }
          const changed = Math.abs(t - lastDetectedTime.current) > 1e-4;
          // camera cut? (new frame only) — after a cut the old position is meaningless
          if (changed && selectionRef.current) {
            if (!cutDetRef.current) cutDetRef.current = createCutDetector();
            if (cutDetRef.current.check(video)) {
              dirTrackerRef.current?.reset();
              lastLandmarks.current = null;
              poseFilterRef.current.reset();
              strideCounterRef.current.clearWindow();
              if (autoLockOn) {
                relockRef.current = true;
                bounceBufRef.current = [];
              }
            }
          }
          if (poseRef.current && !scanLockRef.current && !video.seeking && (playing || changed)) {
            try {
              const res = poseRef.current.detectForVideo(video, nextTs());
              const poses = res?.landmarks || [];
              candidatesRef.current = poses;
              fresh = true;
              // keep retrying a paused first frame until the model finds someone
              emptyRetries.current = poses.length ? 0 : emptyRetries.current + 1;
              if (poses.length || emptyRetries.current >= 60) lastDetectedTime.current = t;

              const anchor = selectionRef.current;
              if (anchor) {
                const previous = lastLandmarks.current;
                zoomedRef.current = false;
                const vAspect = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
                let trk;
                if (relockRef.current) {
                  const bi = pickBestRunner(poses, cfg.side, vAspect);
                  if (bi >= 0) relockRef.current = false;
                  trk = bi >= 0 ? { index: bi, anchor: makeAnchor(poses[bi]) } : { index: -1, anchor };
                } else {
                  trk = trackPose(poses, anchor, reacquireRef.current ? Infinity : 0.25);
                }
                reacquireRef.current = false;
                let rawPose = null;
                if (trk.index >= 0) {
                  selectionRef.current = trk.anchor;
                  selectedIdxRef.current = trk.index;
                  rawPose = poses[trk.index];
                  lostCountRef.current = 0;
                } else {
                  selectionRef.current = trk.anchor; // coasts on the predicted position
                  selectedIdxRef.current = -1;
                  lostCountRef.current += 1;
                  if (lostCountRef.current > 10) { // runner really gone
                    lastLandmarks.current = null;
                    poseFilterRef.current.reset();
                  }
                }
                // far-range pass (also tries around the last position if the full frame lost the runner)
                if (zoomOn && zoomRef.current && !relockRef.current) {
                  const base = trk.index >= 0 ? poses[trk.index] : lostCountRef.current <= 5 ? previous : null;
                  const z = base ? zoomRef.current(video, base) : null;
                  if (z) {
                    zoomedRef.current = true;
                    rawPose = z; // the zoomed pass is the sharper view of the same runner
                    selectionRef.current = followAnchor(trk.index >= 0 ? trk.anchor : anchor, z);
                    lostCountRef.current = 0;
                  }
                }
                // one cleanup pass per frame: undo leg swaps, adaptive smoothing, brief-occlusion hold
                if (rawPose) lastLandmarks.current = poseFilterRef.current.apply(rawPose, t);
              }
            } catch {
              /* skip frame */
            }
          }
        }
      } else {
        // ---- Synthetic demo mode (single runner, auto-selected) ----
        if (canvas.width !== 1280 || canvas.height !== 720) {
          canvas.width = 1280;
          canvas.height = 720;
        }
        if (playingState) simTimeRef.current = (simTimeRef.current + dt * rate) % DEMO_LOOP_SECONDS;
        t = simTimeRef.current;
        const lm = generateDemoLandmarks(t);
        lastLandmarks.current = lm;
        candidatesRef.current = [lm];
        selectedIdxRef.current = 0;
        fresh = true;
      }

      if (playing) constraintClockRef.current += dt;
      const hasRunner = url ? !!selectionRef.current : true;
      const landmarks = hasRunner ? lastLandmarks.current : null;
      const aspect = canvas.width && canvas.height ? canvas.width / canvas.height : 16 / 9;
      if (!dirTrackerRef.current) dirTrackerRef.current = createDirTracker();
      // smoothed facing direction, advanced only on fresh detections (so paused frames do not accumulate)
      const smoothDir = landmarks ? (fresh && playing ? dirTrackerRef.current.update(landmarks) : dirTrackerRef.current.value()) : null;
      const view = url ? camView : 'auto';
      const sizeLimit = url && zoomedRef.current ? { minBodyH: ZOOM_MIN_BODY_PX / canvas.height } : {};
      const evalData = landmarks ? evaluateRunnerFrame(landmarks, cfg, t, { aspect, dir: smoothDir, lastDir: lastDirRef.current, cameraView: view, ...sizeLimit }) : null;
      if (evalData?.framing?.dir) lastDirRef.current = evalData.framing.dir;
      const frameConstraints = collectFrameConstraints(evalData);
      const constraintDuration = 2.8;
      const constraintSlot = Math.floor(constraintClockRef.current / constraintDuration);
      const constraintPhase = (constraintClockRef.current / constraintDuration) % 1;
      const constraintOpacity = Math.max(0, Math.min(1, constraintPhase / 0.1, (1 - constraintPhase) / 0.16));
      const activeConstraint = frameConstraints.length
        ? {
          ...frameConstraints[constraintSlot % frameConstraints.length],
          sequence: (constraintSlot % frameConstraints.length) + 1,
          total: frameConstraints.length,
          cycleKey: constraintSlot,
          opacity: constraintOpacity,
        }
        : null;
      const hudEvalData = evalData ? { ...evalData, constraint: activeConstraint } : null;

      const hrSim = Math.round(168 + Math.sin(t * 0.5) * 6 + (t > 6 ? 7 : 0));
      const wearable = {
        hr: bleHrRef.current ?? hrSim,
        hrSource: bleHrRef.current ? 'strap' : 'sim',
        gct: Math.round(192 + (evalData?.constraint?.level === 'alert' ? 18 : 0)),
        power: Math.round(335 + Math.cos(t * 2) * 14),
      };

      const ctx = canvas.getContext('2d');
      drawBiomechHUD(ctx, canvas.width, canvas.height, landmarks, hudEvalData, !url);
      if (url) {
        drawCandidates(ctx, canvas.width, canvas.height, candidatesRef.current, {
          selectedIdx: selectedIdxRef.current,
          pickMode: !selectionRef.current,
        });
      }

      // ---- Telemetry buffers (chart + whole-trial comparison) ----
      if (evalData && fresh && playing) {
        const bp = bouncePoint(landmarks, cfg.side, evalData.framing);
        const point = sampleFromEval(evalData, t, bp);
        const hasJoint = Object.keys(evalData.joints).length > 0;

        if (url) {
          const recs = recordsRef.current;
          const prevRec = recs[recs.length - 1];
          if (prevRec && t < prevRec.t - 0.3) recordsRef.current = [];
          if (!prevRec || Math.abs(t - prevRec.t) >= 0.015) {
            const m = measureFrame(landmarks, evalData.framing, cfg.side, aspect, smoothDir);
            if (recordsRef.current.length < MAX_TRIAL_SAMPLES) recordsRef.current.push(makeRecord(t, evalData, bp, canvas.height, m));
          }
        }

        // bounce buffer (cadence in any framing)
        if (bp) {
          strideCounterRef.current.update({ ...bp, t: t * (url ? fSpeed : 1) });
          const bb = bounceBufRef.current;
          const bl = bb[bb.length - 1];
          if (bl && t < bl.t - 0.3) bounceBufRef.current = [{ t, y: bp.y, h: bp.h }];
          else if (!bl || t - bl.t > 1e-4) {
            bb.push({ t, y: bp.y, h: bp.h });
            while (bb.length && t - bb[0].t > BOUNCE_WINDOW_S) bb.shift();
          }
        } else {
          strideCounterRef.current.clearWindow();
        }

        if (hasJoint) {
          const cp = { t, knee: point.knee ?? NaN, trunk: point.trunk ?? NaN };
          const arr = samplesRef.current;
          const last = arr[arr.length - 1];
          if (!last || t < last.t - 0.3) {
            samplesRef.current = [cp];
            setSamples(samplesRef.current);
          } else if (t - last.t >= 0.04) {
            const next = [...arr, cp];
            samplesRef.current = next.length > 400 ? next.slice(-400) : next;
            setSamples(samplesRef.current);
          }
        }

        if (hasJoint || bp) {
          const tArr = trialSamplesRef.current;
          const tLast = tArr[tArr.length - 1];
          if (tLast && t < tLast.t - 0.3) {
            resetTrialBuffers(); // video looped / restarted → fresh trial
            trialSamplesRef.current = [point];
          } else if (!tLast || t - tLast.t >= 0.03) {
            if (tArr.length < MAX_TRIAL_SAMPLES) tArr.push(point);
          }
        }
      }

      // ---- Throttled React + TV updates ----
      if (now - lastUiPush.current >= UI_INTERVAL_MS) {
        lastUiPush.current = now;

        // Live comparison vs the athlete's best run
        let compare = null;
        const ref = tr?.reference;
        const tArr = trialSamplesRef.current;
        if (ref && ref.side === cfg.side && evalData && tArr.length) {
          const lastT = tArr[tArr.length - 1].t;
          let i = tArr.length - 1;
          while (i > 0 && tArr[i - 1].t >= lastT - LIVE_WINDOW_S) i--;
          const wm = windowMetrics(tArr.slice(i), url ? fSpeed : 1);
          if (wm && wm.span >= MIN_WINDOW_S) {
            const c = compareLive(wm, ref.baseline);
            if (c.index != null) {
              const hist = indexHistoryRef.current;
              hist.push({ t: lastT, index: c.index });
              if (hist.length > 600) hist.splice(0, hist.length - 600);
              let trend = null;
              for (let h = hist.length - 1; h >= 0; h--) {
                if (hist[h].t <= lastT - 3) {
                  trend = c.index - hist[h].index;
                  break;
                }
              }
              compare = { ready: true, index: c.index, rows: c.rows, trend };
            }
          }
          if (!compare) compare = { ready: false, span: wm?.span || 0 };
        }

        // ---- live metrics that are valid in THIS framing ----
        const fr = evalData?.framing || null;
        let cadence = null;
        if (fr && fr.mode !== 'none' && fr.mode !== 'tiny') {
          const rt = url ? fSpeed : 1; // real seconds per video second
          cadence = cadenceFromBounce(bounceBufRef.current.map((p) => ({ ...p, t: p.t * rt })));
          if (cadence == null) {
            const ta = trialSamplesRef.current;
            if (ta.length > 12) {
              const lt = ta[ta.length - 1].t;
              let k = ta.length - 1;
              while (k > 0 && ta[k - 1].t >= lt - BOUNCE_WINDOW_S) k--;
              cadence = estimateCadence(ta.slice(k).map((p) => ({ ...p, t: p.t * rt })));
            }
          }
          if (cadence != null) cadenceRef.current = { v: cadence, t };
          else if (t - cadenceRef.current.t < 1.5 && t >= cadenceRef.current.t) cadence = cadenceRef.current.v; // brief dropouts
        }
        const rs = raceStats(marks.map((x) => ({ ...x, t: x.t * (url ? fSpeed : 1) })), t * (url ? fSpeed : 1));
        const speedNow = rs ? rs.speed : null;
        const metrics = {
          framing: fr ? { mode: fr.mode, label: fr.label, view: fr.view, approx: fr.approx } : null,
          cameraRange: fr?.bodyH == null ? null : fr.bodyH < 0.28 ? 'FAR' : fr.bodyH > 0.72 ? 'CLOSE' : 'MID',
          lock: !url ? null : !selectionRef.current ? 'PICK A RUNNER' : relockRef.current ? 'CAMERA CUT — RE-LOCKING…' : 'NO CLEAN RUNNER IN SHOT',
          isPlaying: playing,
          cadence,
          strides: strideCounterRef.current.count,
          speed: speedNow,
          avgSpeed: rs?.avgSpeed ?? null,
          step: stepLength(speedNow, cadence),
          segLabel: rs ? `${rs.current.from}–${rs.current.to} m` : null,
        };

        setCurrentTime(t);
        setLiveHud({ evalData: hudEvalData, wearable, compare, metrics });

        channelRef.current?.postMessage({
          type: 'FRAME_SYNC',
          videoUrl: url,
          currentTime: t,
          isPlaying: playing,
          speed: rate,
          width: canvas.width,
          height: canvas.height,
          landmarks: landmarks ? landmarks.map((p) => ({ x: p.x, y: p.y, visibility: p.visibility })) : null,
          evalData: hudEvalData,
          metrics,
          compare,
          athlete: who,
          wearableEnabled: wearOn,
          wearable,
          profileName: cfg.name,
        });
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [nextTs, resetTrialBuffers]);

  // ---- Stage / video handlers ----
  const clearSelection = () => {
    selectionRef.current = null;
    selectedIdxRef.current = -1;
    lostCountRef.current = 0;
    lastLandmarks.current = null;
    poseFilterRef.current.reset();
    lastDetectedTime.current = -1;
    emptyRetries.current = 0;
    candidatesRef.current = [];
    relockRef.current = false;
    bounceBufRef.current = [];
    strideCounterRef.current.reset();
    constraintClockRef.current = 0;
    cadenceRef.current = { v: null, t: -99 };
    dirTrackerRef.current?.reset();
    cutDetRef.current?.reset();
    resetTrialBuffers();
    resetSamples();
    setSelected(false);
  };

  const loadVideo = (file, role) => {
    if (!file) return;
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    const url = URL.createObjectURL(file);
    clearSelection();
    setRaceMarks([]);
    setFullScan(null);
    setFootageSpeed(1);
    setCameraView('auto');
    relockRef.current = false;
    bounceBufRef.current = [];
    cutDetRef.current?.reset();
    setStageRole(role);
    setVideoUrl(url);
    setIsPlaying(false); // starts paused on frame 0 so the coach can pick the runner
    setCurrentTime(0);
    setNotice(
      role === 'reference'
        ? 'Best-run video loaded — click the runner to scan.'
        : 'Click the runner you want to analyze — the video restarts on that athlete.'
    );
    channelRef.current?.postMessage({ type: 'VIDEO_SRC', videoUrl: url });
  };

  const handleUpload = (e) => {
    loadVideo(e.target.files?.[0], 'normal');
    e.target.value = '';
  };

  const backToDemo = () => {
    if (scanLockRef.current) return;
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoUrl(null);
    setStageRole('normal');
    clearSelection();
    simTimeRef.current = 0;
    setIsPlaying(true);
    setFullScan(null);
    setNotice('');
  };

  const repick = () => {
    if (scanLockRef.current) return;
    const video = videoRef.current;
    clearSelection();
    setFullScan(null);
    if (video) {
      video.pause();
      video.currentTime = 0;
    }
    setNotice('Click the runner you want to analyze.');
  };

  // Click on the stage while picking → choose that runner
  const onStageClick = (e) => {
    if (!videoUrl || selectionRef.current) return;
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const vw = canvas.width;
    const vh = canvas.height;
    const scale = Math.min(rect.width / vw, rect.height / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    const nx = (e.clientX - rect.left - (rect.width - dw) / 2) / dw;
    const ny = (e.clientY - rect.top - (rect.height - dh) / 2) / dh;

    const poses = candidatesRef.current;
    const idx = pickPoseAt(poses, nx, ny);
    if (idx < 0) {
      setNotice(poses.length ? 'Click directly on one of the highlighted runners.' : 'No runner detected yet — wait a moment or step a frame.');
      return;
    }

    const anchor = makeAnchor(poses[idx]);
    const startAt = video.currentTime < 0.3 ? 0 : video.currentTime; // pick at the start for a full run
    selectionRef.current = anchor;
    selectedIdxRef.current = idx;
    poseFilterRef.current.reset(); // new runner: start the cleanup fresh
    lastLandmarks.current = poses[idx];
    lostCountRef.current = 0;
    reacquireRef.current = true;
    relockRef.current = false;
    lastDetectedTime.current = -1;
    resetTrialBuffers();
    resetSamples();
    strideCounterRef.current.reset();
    setSelected(true);

    if (stageRole === 'reference') {
      runReferenceScan(anchor, startAt);
    } else {
      setNotice('');
      video.currentTime = startAt;
      video.play().catch(() => {});
    }
  };

  // ---- Best-run (reference) scan ----
  const exitReferenceStage = () => {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoUrl(null);
    setStageRole('normal');
    clearSelection();
    simTimeRef.current = 0;
    setIsPlaying(true);
  };

  const runReferenceScan = async (anchor, startAt) => {
    if (!poseRef.current) {
      setNotice('The pose model is not ready (offline?), so the best run cannot be scanned.');
      return;
    }
    scanLockRef.current = true;
    scanCancelRef.current = false;
    setScan({ progress: 0 });
    setNotice('Scanning best run — tracking only the runner you picked…');
    const name = athlete;
    try {
      const { samples: refSamples, duration } = await scanRunnerVideo({
        url: videoUrl,
        landmarker: poseRef.current,
        nextTs,
        anchor,
        config,
        startTime: startAt,
        autoRelock: autoLock,
        cameraView,
        footageSpeed,
        zoom: farZoom ? zoomRef.current : null,
        onProgress: (p) => setScan({ progress: Math.min(1, Math.max(0, p)) }),
        shouldCancel: () => scanCancelRef.current,
      });
      if (scanCancelRef.current) {
        setNotice('Scan cancelled.');
      } else if (refSamples.filter((s) => [s.trunk, s.hip, s.knee, s.ankle].some((v) => v != null)).length < 30) {
        setNotice('Could not track the runner long enough — try a clearer clip or pick the runner again.');
      } else {
        const baseline = windowMetrics(refSamples, footageSpeed);
        const reference = {
          label: `Best run ${new Date().toLocaleDateString()}`,
          side: config.side,
          profileId: config.id,
          createdAt: Date.now(),
          duration,
          samples: refSamples,
          baseline,
        };
        const next = { reference, trials: [] }; // new best run starts a fresh trial history
        setTraining(next);
        const ok = saveTraining(name, next);
        setNotice(`Best run saved (${refSamples.length} frames).${ok ? '' : ' (Could not store in browser memory — it will be lost on refresh.)'} Upload a trial video to compare.`);
      }
    } catch (err) {
      setNotice(`Scan failed: ${err?.message || 'unknown error'}`);
    } finally {
      scanLockRef.current = false;
      setScan(null);
      exitReferenceStage();
    }
  };

  // Every-frame analysis of the current clip for the technical report (does not touch the best run)
  const runFullScan = async () => {
    if (!poseRef.current || !videoUrl || !selectionRef.current || scanLockRef.current) return;
    const video = videoRef.current;
    video?.pause();
    const anchor = selectionRef.current;
    const startAt = video?.currentTime || 0;
    scanLockRef.current = true;
    scanCancelRef.current = false;
    const label = 'Full-clip scan';
    setScan({ progress: 0, label });
    try {
      const { records } = await scanRunnerVideo({
        url: videoUrl, landmarker: poseRef.current, nextTs, anchor, config, startTime: startAt,
        autoRelock: autoLock, cameraView, zoom: farZoom ? zoomRef.current : null,
        onProgress: (p) => setScan({ progress: Math.min(1, Math.max(0, p)), label }),
        shouldCancel: () => scanCancelRef.current,
      });
      if (scanCancelRef.current) setNotice('Scan cancelled.');
      else {
        setFullScan(records);
        setNotice(`Full scan complete: ${records.length} frames from ${startAt.toFixed(2)}s.`);
      }
    } catch (err) {
      setNotice(`Scan failed: ${err?.message || 'unknown error'}`);
    } finally {
      scanLockRef.current = false;
      lastDetectedTime.current = -1;
      reacquireRef.current = true;
      setScan(null);
    }
  };

  const useSyntheticReference = () => {
    const refSamples = buildSyntheticReference(config);
    const reference = {
      label: 'Synthetic best run (test)',
      side: config.side,
      profileId: config.id,
      createdAt: Date.now(),
      duration: 12,
      samples: refSamples,
      baseline: windowMetrics(refSamples),
    };
    const next = { reference, trials: [] };
    setTraining(next);
    saveTraining(athlete, next);
    resetTrialBuffers();
    setNotice('Synthetic best run saved. The demo runner now shows live comparison — watch it drop after ~6s when the trunk collapses.');
  };

  const clearReference = () => {
    const next = { reference: null, trials: [] };
    setTraining(next);
    saveTraining(athlete, next);
    resetTrialBuffers();
    setNotice('');
  };

  // ---- Trials ----
  const saveTrial = (auto = false) => {
    const ref = training.reference;
    const arr = trialSamplesRef.current;
    if (!ref) return;
    if (trialSavedRef.current) {
      if (!auto) setNotice('This trial is already saved.');
      return;
    }
    const wm = windowMetrics(arr, videoUrl ? footageSpeed : 1);
    if (!wm || wm.span < MIN_WINDOW_S || ref.side !== config.side) {
      if (!auto) setNotice('Not enough analysed footage yet (play the trial for a few seconds first, with the same analysed side).');
      return;
    }
    const summary = compareLive(wm, ref.baseline);
    // Coach engine: same thresholds, cues and Swahili wording as the dashboard.
    const engine = engineMetricsFrom({
      wm,
      samples: arr,
      records: recordsRef.current,
      footageSpeed: videoUrl ? footageSpeed : 1,
    });
    const priorSessions = (training.trials || []).map(sessionFromTrial);
    const feedback = sessionFeedback(engine.metrics, baselineFromSessions(priorSessions));
    const n = training.trials.length + 1;
    const entry = {
      id: Date.now(),
      label: `Trial ${n}`,
      date: new Date().toISOString(),
      index: Math.round(summary.index),
      rows: summary.rows.map((r) => ({ key: r.key, label: r.label, delta: r.delta, level: r.level })),
      duration: wm.span,
      metrics: engine.metrics,
      metricsMissing: engine.missing,
      summary: feedback.summary,
      cues: feedback.cues,
      isGoodForm: false,
      remoteId: null,
      // performance timing (only from a video with Race Clock marks) - drives the training-response check
      ...(() => {
        const rs = videoUrl ? raceStats(raceMarks.map((x) => ({ ...x, t: x.t * footageSpeed })), null) : null;
        return rs ? { avgSpeed: rs.avgSpeed, distance: rs.totalDist } : {};
      })(),
      source: videoUrl ? 'video' : 'demo',
    };
    const next = { ...training, trials: [...training.trials, entry] };
    setTraining(next);
    saveTraining(athlete, next);
    trialSavedRef.current = true;

    // Mirror to the SQLite backend when it is running (localStorage stays the source of truth).
    mirrorSession(athlete, { ...entry, session_date: entry.date.slice(0, 10), duration_s: wm.span }).then(({ online, remoteId }) => {
      setSync({ online, message: online ? `trial ${n} mirrored to the backend` : 'no server on 127.0.0.1:8000' });
      if (!remoteId) return;
      listAthletes().then(setSquad); // a new name was just added to the squad
      setTraining((cur) => {
        const trials = (cur.trials || []).map((t) => (t.id === entry.id ? { ...t, remoteId } : t));
        const next = { ...cur, trials };
        saveTraining(athlete, next);
        return next;
      });
    });

    const prev = training.trials[training.trials.length - 1];
    setNotice(
      `${entry.label} saved: ${entry.index}% of best run` +
        (prev ? ` (${entry.index >= prev.index ? '▲ +' : '▼ '}${entry.index - prev.index} vs ${prev.label})` : '')
    );
  };

  const clearTrials = () => {
    const next = { ...training, trials: [] };
    setTraining(next);
    saveTraining(athlete, next);
  };

  const handleEnded = () => {
    if (training.reference && selectionRef.current && stageRole === 'normal') saveTrial(true);
  };

  // ---- Transport ----
  const togglePlay = () => {
    const video = videoRef.current;
    if (videoUrl && video) {
      if (!selectionRef.current) return; // pick a runner first
      if (video.paused) video.play().catch(() => {});
      else video.pause();
    } else {
      setIsPlaying((p) => !p);
    }
  };

  const changeSpeed = (newSpeed) => {
    setSpeed(newSpeed);
    if (videoRef.current) videoRef.current.playbackRate = newSpeed;
    channelRef.current?.postMessage({ type: 'SPEED_CHANGE', playbackRate: newSpeed });
  };

  const seekTo = (t) => {
    const target = Math.max(0, t);
    const video = videoRef.current;
    if (videoUrl && video) {
      const dur = Number.isFinite(video.duration) ? video.duration : target;
      video.currentTime = Math.min(target, dur);
    } else {
      simTimeRef.current = target % DEMO_LOOP_SECONDS;
    }
    setCurrentTime(target);
  };

  const stepFrame = (dir) => {
    const video = videoRef.current;
    if (videoUrl && video) video.pause();
    setIsPlaying(false);
    const base = videoUrl && video ? video.currentTime : simTimeRef.current;
    seekTo(base + dir * FRAME_STEP);
  };

  // ---- Wearables ----
  const toggleWearable = () => setWearableEnabled((v) => !v);

  const connectStrap = async () => {
    if (!isBleSupported()) {
      setWearableEnabled(true);
      setBleNote('Web Bluetooth not supported in this browser (use Chrome/Edge) — using simulated sensor stream.');
      return;
    }
    try {
      bleRef.current?.disconnect();
      const conn = await connectHeartRateStrap(
        (bpm) => { bleHrRef.current = bpm; },
        () => { bleHrRef.current = null; setBleName(null); setBleNote('Strap disconnected — back to simulated HR.'); }
      );
      bleRef.current = conn;
      setBleName(conn.name);
      setBleNote('');
      setWearableEnabled(true);
    } catch (err) {
      setBleNote(`BLE connect cancelled/failed (${err?.message || 'unknown'}) — using simulated HR.`);
    }
  };

  const launchTvHud = () => {
    window.open(`${window.location.origin}${window.location.pathname}?mode=tv`, '159EliteTvHud', 'width=1280,height=720');
  };

  const setProfile = (id) => {
    setConfig(PROFILES[id]);
    resetSamples();
    resetTrialBuffers();
  };

  const metrics = liveHud?.metrics;
  const constraint = liveHud?.evalData?.constraint;
  const compare = liveHud?.compare;
  const pickMode = !!videoUrl && !selected;

  // Traffic light + feedback for the latest saved session, using the ported engine.
  const assessment = useMemo(() => {
    const sessions = (training.trials || []).map(sessionFromTrial);
    const status = athleteStatus(sessions, logs);
    const latest = sessions[sessions.length - 1];
    const feedback = latest ? sessionFeedback(latest.metrics, baselineFromSessions(sessions.slice(0, -1))) : null;
    return { ...status, feedback };
  }, [training.trials, logs]);
  const assessmentMissing = (training.trials[training.trials.length - 1] || {}).metricsMissing || [];

  return (
      <div className="studio">
      <section className="studio-head">
        <div style={{ position: 'relative' }}>
          <div className="eyebrow">Analysis studio</div>
          <h1>{athlete}</h1>
          <div className="sub">
            Zero-wearable video biomechanics • {config.name} • press <b>H</b> for HUD-only
          </div>
        </div>
        <div className="head-actions">
          <span className={`chip ${aiStatus === 'Pose model ready' ? 'ok' : ''}`}>{aiStatus}</span>
          <span className={`chip ${sync.online ? 'ok' : ''}`}>{sync.online ? 'Backend connected' : 'Offline — saved on this device'}</span>
          {videoUrl && selected && stageRole === 'normal' && <button onClick={repick}>Re-pick runner</button>}
          {videoUrl && <button onClick={backToDemo} disabled={!!scan}>Back to demo runner</button>}
          <button onClick={launchTvHud} title="Opens the second-screen HUD for the TV / LED wall">TV / LED HUD</button>
          <label className={`upload-btn primary ${scan ? 'disabled' : ''}`}>
            Upload trial video
            <input type="file" accept="video/*" hidden onChange={handleUpload} disabled={!!scan} />
          </label>
        </div>
      </section>

      <section className="card">
        <div className="toolbar">
          <label className="group">
            <span>Event profile</span>
            <select value={config.id} onChange={(e) => setProfile(e.target.value)}>
              <option value="distance">Distance / Marathon</option>
              <option value="middle">800m–1500m (provisional angles)</option>
              <option value="sprint">100m–400m Sprint</option>
            </select>
          </label>
          <label className="group">
            <span>Camera</span>
            <select value={cameraView} onChange={(e) => { setCameraView(e.target.value); setFullScan(null); resetTrialBuffers(); }} title="Leave on Auto unless the app reads the camera angle wrongly">
              <option value="auto">Auto</option>
              <option value="side">Side</option>
              <option value="front">Front</option>
              <option value="rear">Rear</option>
              <option value="elevated">High / Top</option>
            </select>
          </label>
          <label className="group">
            <span>Footage</span>
            <select value={footageSpeed} onChange={(e) => { setFootageSpeed(Number(e.target.value)); resetTrialBuffers(); bounceBufRef.current = []; }} title="Set only if the clip itself is slow motion (this is not the playback speed)">
              <option value={1}>Real time</option>
              <option value={0.5}>0.5x slow-mo</option>
              <option value={0.25}>0.25x slow-mo</option>
              <option value={0.125}>0.125x slow-mo</option>
            </select>
          </label>
          <div className="group">
            <span>Tracking</span>
            <div className="controls-row">
              <button className={autoLock ? 'active' : ''} onClick={() => setAutoLock((v) => !v)} title="Broadcast footage: after each camera cut, lock onto the clearest runner automatically">
                Auto-lock after cuts
              </button>
              <button className={farZoom ? 'active' : ''} onClick={() => setFarZoom((v) => !v)} title="Second zoomed pass for distant runners (uses more processing)">
                Far-range zoom
              </button>
            </div>
          </div>
          <div className="group">
            <span>Wearables (optional)</span>
            <div className="controls-row">
              <button className={wearableEnabled ? 'active' : ''} onClick={toggleWearable}>Wearable dock</button>
              <button className={bleName ? 'active' : ''} onClick={connectStrap}>
                {bleName ? `HR strap: ${bleName}` : 'Connect HR strap'}
              </button>
            </div>
          </div>
        </div>
        {bleNote && <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>{bleNote}</div>}
      </section>

      <main className={`workspace ${hudOnly ? 'hud-only' : ''}`}>
        {/* LEFT: VIDEO + 4-CORNER BROADCAST HUD */}
        <section className="stage-card card">
          <div className="hud-viewport">
            {videoUrl && (
              <video
                key={videoUrl}
                ref={videoRef}
                src={videoUrl}
                className="hud-video"
                muted
                playsInline
                loop={!training.reference || stageRole === 'reference'}
                onLoadedMetadata={(e) => { e.currentTarget.playbackRate = speed; }}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onSeeked={() => { reacquireRef.current = true; }}
                onEnded={handleEnded}
              />
            )}
            <canvas ref={canvasRef} width={1280} height={720} className="hud-canvas" />

            {pickMode && !scan && (
              <>
                <div className="pick-overlay" onClick={onStageClick} />
                <div className="pick-banner">
                  {stageRole === 'reference' ? 'BEST RUN — click the runner to scan' : 'Click the runner to analyze'}
                </div>
              </>
            )}
            {scan && <div className="pick-banner">{scan.label || 'Scanning best run'}… {Math.round(scan.progress * 100)}%</div>}

            <div className="corner corner-tl">
              <div className="corner-title">Athlete & Mode</div>
              <div><strong>{athlete} • {config.name}</strong></div>
              {config.provisional && <div className="provisional">PROVISIONAL angle ranges — awaiting coach targets</div>}
              <div className="muted">
                {wearableEnabled ? 'VISION + WEARABLE' : 'ZERO-WEARABLE AI'} • {speed}x
                {!videoUrl && ' • SYNTHETIC DEMO'}
              </div>
            </div>

            {compare ? (
              <div className="corner corner-tr wide">
                <ComparePanel compare={compare} />
                <LiveMetrics metrics={metrics} compact />
              </div>
            ) : (
              metrics && (
                <div className="corner corner-tr">
                  <LiveMetrics metrics={metrics} />
                </div>
              )
            )}

            {constraint?.sequence && (
              <div
                key={`${constraint.cycleKey}-${constraint.jointKey}`}
                className={`corner corner-bl constraint-box constraint-popout ${constraint.level}`}
                style={{ animationPlayState: metrics?.isPlaying ? 'running' : 'paused' }}
              >
                <div className="corner-title">Constraint {constraint.sequence} / {constraint.total}</div>
                <div><strong>{constraint.title}</strong></div>
                <div className="muted">{constraint.detail}</div>
              </div>
            )}

            <div className="corner corner-br">
              <div className="corner-title">Wearable Sensor Dock</div>
              {wearableEnabled && liveHud ? (
                <>
                  <div>
                    HR: <strong>{liveHud.wearable.hr} bpm</strong>
                    {liveHud.wearable.hrSource === 'strap' ? ' (live)' : ' (sim)'} • GCT: <strong>{liveHud.wearable.gct} ms</strong>
                  </div>
                  <div>Power: <strong>{liveHud.wearable.power} W</strong></div>
                </>
              ) : (
                <div className="muted">Zero-Wearable Default</div>
              )}
            </div>
          </div>

          {/* PLAYBACK + SLOW-MOTION SPEED + FRAME STEP */}
          <div className="transport-bar">
            <div className="controls-row">
              <button className="primary" onClick={togglePlay} disabled={pickMode} style={{ minWidth: 84 }}>{isPlaying ? 'Pause' : 'Play'}</button>
              <button onClick={() => stepFrame(-1)}>−1 frame</button>
              <button onClick={() => stepFrame(1)}>+1 frame</button>
            </div>

            <div className="controls-row">
              <span className="label">Motion speed</span>
              {[0.1, 0.25, 0.5, 1].map((s) => (
                <button key={s} className={speed === s ? 'active' : ''} onClick={() => changeSpeed(s)}>
                  {s}x
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* RIGHT: TRAINING + SCICHART TELEMETRY + COACH CONFIGURATOR (hidden in HUD-only mode) */}
        {!hudOnly && (
          <section className="panel-card">
            <TrainingPanel
              athlete={athlete}
              onAthlete={setAthlete}
              squad={squad}
              training={training}
              config={config}
              scan={scan}
              notice={notice}
              stageRole={stageRole}
              onUploadReference={(f) => loadVideo(f, 'reference')}
              onSyntheticReference={useSyntheticReference}
              onClearReference={clearReference}
              onSaveTrial={() => saveTrial(false)}
              onClearTrials={clearTrials}
              onCancelScan={() => { scanCancelRef.current = true; }}
            />

            <CoachAssessment
              athlete={athlete}
              assessment={assessment}
              feedback={assessment.feedback}
              missing={assessmentMissing}
              sync={sync}
              lang={lang}
              onLang={(next) => {
                setLang(next);
                try { localStorage.setItem('kimbia.lang', next); } catch { /* ignore */ }
              }}
            />

            <TechnicalReport
              records={fullScan || liveRecords}
              fromFullScan={!!fullScan}
              config={config}
              footageSpeed={footageSpeed}
              athlete={athlete}
              response={trainingResponse(training.trials)}
              canScan={!!videoUrl && selected && stageRole === 'normal' && !scan}
              scan={scan}
              onFullScan={runFullScan}
              onClearScan={() => setFullScan(null)}
              onCancelScan={() => { scanCancelRef.current = true; }}
              onSeek={seekTo}
            />

            <RacePanel
              marks={raceMarks}
              onMarks={setRaceMarks}
              distance={raceDistance}
              onDistance={setRaceDistance}
              currentTime={currentTime}
              hasVideo={!!videoUrl}
            />

            <div className="telemetry">
            <div className="panel-head">
              <strong>Joint-angle telemetry</strong>
              <span className="muted" style={{ fontSize: 12 }}>t = {currentTime.toFixed(2)}s</span>
            </div>

            <SciChartTelemetry
              samples={samples}
              refSamples={training.reference?.samples}
              currentTime={currentTime}
              playbackRate={speed}
              config={config}
              onSeek={seekTo}
            />
            </div>

            <div className="thresholds">
            <div className="panel-head"><strong>Coach biomechanics thresholds</strong></div>
            <div className="sliders-grid">
              <div className="slider-item">
                <div>Max Trunk Lean: <strong>{config.trunkMax}°</strong></div>
                <input
                  type="range" min="8" max="40" value={config.trunkMax}
                  onChange={(e) => setConfig({ ...config, trunkMax: Number(e.target.value) })}
                />
              </div>
              <div className="slider-item">
                <div>Max Knee Extension: <strong>{config.kneeMax}°</strong></div>
                <input
                  type="range" min="150" max="179" value={config.kneeMax}
                  onChange={(e) => setConfig({ ...config, kneeMax: Number(e.target.value) })}
                />
              </div>
              <div className="slider-item">
                <div>Min Knee Flexion: <strong>{config.kneeMin}°</strong></div>
                <input
                  type="range" min="60" max="135" value={config.kneeMin}
                  onChange={(e) => setConfig({ ...config, kneeMin: Number(e.target.value) })}
                />
              </div>
              <div className="slider-item">
                <div>Analyzed Side: <strong>{config.side.toUpperCase()}</strong></div>
                <button
                  style={{ marginTop: 4, width: '100%' }}
                  onClick={() => setConfig({ ...config, side: config.side === 'right' ? 'left' : 'right' })}
                >
                  Switch left / right camera view
                </button>
              </div>
            </div>
            </div>
          </section>
        )}
      </main>
      </div>
  );
}
