import { evaluateRunnerFrame } from './biomechanics';
import { sampleFromEval } from './compare';
import { bouncePoint } from './motion';
import { measureFrame, makeRecord } from './gait';
import { ZOOM_MIN_BODY_PX } from './zoom';
import { trackPose, followAnchor, createPoseFilter } from './tracking';
import { assessFraming, pickBestRunner, createDirTracker } from './framing';
import { createCutDetector } from './shots';
import { makeAnchor } from './tracking';

function once(el, ev, timeout = 3000) {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(to);
      el.removeEventListener(ev, done);
      resolve();
    };
    const to = setTimeout(done, timeout);
    el.addEventListener(ev, done, { once: true });
  });
}

// Runs the pose model over a whole video (offline, faster than real time) following ONE chosen runner,
// and returns per-frame joint angles. Used to build the athlete's BEST-RUN reference.
export async function scanRunnerVideo({
  url,
  landmarker,
  nextTs,
  anchor,
  config,
  startTime = 0,
  fps = 30,
  onProgress,
  shouldCancel,
  autoRelock = true,
  cameraView = 'auto',
  zoom = null,
}) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  video.load();
  if (video.readyState < 1) await once(video, 'loadedmetadata', 8000);

  const dur = video.duration;
  if (!Number.isFinite(dur) || dur <= 0) throw new Error('Could not read video duration');

  const samples = [];
  const records = []; // every analysed frame, for the technical report
  const aspect = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
  let a = anchor.scale ? anchor : { ...anchor };
  let first = true;
  let relockPending = false;
  let lastPose = null;
  let missed = 0;
  const dt = 1 / fps;
  const cutDet = createCutDetector({ cooldown: 3 });
  const dirTr = createDirTracker();
  const cleanup = createPoseFilter(); // same leg-swap fix + smoothing as the live view

  for (let t = startTime; t <= dur; t += dt) {
    if (shouldCancel?.()) break;
    video.currentTime = Math.min(Math.max(0.001, t), dur - 0.001);
    await once(video, 'seeked', 2000);
    if (video.readyState < 2) continue;

    const res = landmarker.detectForVideo(video, nextTs());
    const poses = res?.landmarks || [];
    // camera cut (broadcast): the old position means nothing — re-lock on the clearest runner in the new shot
    const cut = cutDet.check(video);
    let tr;
    if (cut) dirTr.reset();
    if (cut && autoRelock && !first) relockPending = true;
    if (relockPending) {
      const bi = pickBestRunner(poses, config.side, aspect);
      if (bi >= 0) relockPending = false;
      tr = bi >= 0 ? { index: bi, anchor: makeAnchor(poses[bi]) } : { index: -1, anchor: a };
    } else {
      tr = trackPose(poses, a, first ? Infinity : 0.3);
    }
    if (cut) { lastPose = null; cleanup.reset(); }
    const found = tr.index >= 0 ? poses[tr.index] : null;
    // far-range pass: also tries around the last position when the full frame lost the runner
    const zoomed = zoom && !relockPending ? zoom(video, found || (missed < 5 ? lastPose : null)) : null;
    const rawPose = zoomed || found;
    missed = rawPose ? 0 : missed + 1;
    if (!rawPose && missed > 10) cleanup.reset();
    if (!rawPose) a = tr.anchor; // coast on the predicted position
    const pose = rawPose ? cleanup.apply(rawPose, t) : null;
    if (pose) {
      a = found ? tr.anchor : followAnchor(a, rawPose);
      lastPose = rawPose;
      first = false;
      const vh = video.videoHeight || 720;
      const framing = assessFraming(pose, config.side, aspect, { cameraView, ...(zoomed ? { minBodyH: ZOOM_MIN_BODY_PX / vh } : {}) });
      const dir = dirTr.update(pose);
      const ev = evaluateRunnerFrame(pose, config, t, { aspect, framing, dir });
      // keep frames with a trustworthy joint OR a bounce point (same rule as live trials, so cadence matches)
      const bp = ev && bouncePoint(pose, config.side, framing);
      records.push(makeRecord(t, ev, bp, vh, measureFrame(pose, framing, config.side, aspect, dir)));
      if (ev && (Object.keys(ev.joints).length || bp)) samples.push(sampleFromEval(ev, t - startTime, bp));
    }
    onProgress?.((t - startTime) / Math.max(0.1, dur - startTime));
  }

  video.removeAttribute('src');
  video.load();
  return { samples, records, duration: Math.max(0, dur - startTime) };
}
