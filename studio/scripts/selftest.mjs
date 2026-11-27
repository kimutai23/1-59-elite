// Run: npm test   — pure-logic checks (no browser, no video needed)
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
register('./resolve-hook.mjs', import.meta.url);
const U = new URL('../src/utils/', import.meta.url).href;
const { calcAngle, calcTrunkLean, collectFrameConstraints, evaluateRunnerFrame, generateDemoLandmarks, PROFILES } = await import(U + 'biomechanics.js');
const { assessFraming, toPx } = await import(U + 'framing.js');
const { bouncePoint, createStrideCounter, nextLapMark, cadenceFromBounce, raceStats, formatPace, stepLength } = await import(U + 'motion.js');
const { smoothLandmarks, createPoseFilter, fixSideSwaps, trackPose, makeAnchor } = await import(U + 'tracking.js');

let fail = 0;
const ok = (name, cond, extra = '') => { if (!cond) fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };
const aspect = 16 / 9;

// 1. aspect correction: a true 45° segment must read 45° on 16:9 normalised coordinates
const A = toPx({ x: 0.5, y: 0.3 }, aspect), B = toPx({ x: 0.5, y: 0.5 }, aspect);
const C = toPx({ x: 0.5 + 0.2 / aspect, y: 0.5 }, aspect); // 0.2 right in pixel-equivalent units
ok('aspect-corrected right angle', calcAngle(A, B, C) === 90, `(${calcAngle(A, B, C)})`);
ok('signed trunk lean forward', calcTrunkLean({ x: 0.2, y: 0 }, { x: 0, y: 0.2 }, 1) === 45);
ok('signed trunk lean backward', calcTrunkLean({ x: -0.2, y: 0 }, { x: 0, y: 0.2 }, 1) === -45);
ok('lean sign follows facing direction', calcTrunkLean({ x: -0.2, y: 0 }, { x: 0, y: 0.2 }, -1) === 45);

// 2. framing modes
const lm = generateDemoLandmarks(1, false);
ok('demo runner = full body', assessFraming(lm, 'right', aspect).mode === 'full');
const demoBody = [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];
ok('demo full-body landmarks visible', demoBody.every((i) => lm[i].visibility >= 0.5));
ok('demo runner faces right', assessFraming(lm, 'right', aspect).dir === 1 && lm[0].x > (lm[7].x + lm[8].x) / 2 && lm[32].x > lm[28].x && lm[31].x > lm[27].x);
const demoBounce = [];
for (let i = 0; i < 360; i++) {
  const points = generateDemoLandmarks(i / 30, false);
  demoBounce.push({ t: i / 30, ...bouncePoint(points, 'right', assessFraming(points, 'right', aspect)) });
}
ok('demo cadence is a realistic forward running rate', Math.abs(cadenceFromBounce(demoBounce) - 180) <= 3, `(${cadenceFromBounce(demoBounce)})`);
const smooth = smoothLandmarks([{ x: 0.2, y: 0.2, visibility: 0.8 }], [{ x: 0.8, y: 0.8, visibility: 0.8 }]);
ok('pose smoothing damps a one-frame jump', smooth[0].x > 0.2 && smooth[0].x < 0.8 && smooth[0].visibility === 0.8);
const listedConstraints = collectFrameConstraints({
  joints: {
    trunk: { level: 'alert', angle: 22, pt: { x: 0.5, y: 0.3 } },
    knee: { level: 'warn', angle: 155, pt: { x: 0.5, y: 0.6 } },
    hip: { level: 'ok', angle: 170, pt: { x: 0.5, y: 0.5 } },
  },
});
ok('constraint popups list only measured issues', listedConstraints.length === 2 && listedConstraints[0].jointKey === 'trunk' && listedConstraints[1].jointKey === 'knee');
const hideLegs = lm.map((p, i) => ((i >= 25 && i <= 32) ? { ...p, visibility: 0.1 } : p));
ok('legs hidden = upper body', assessFraming(hideLegs, 'right', aspect).mode === 'upper');
const evUp = evaluateRunnerFrame(hideLegs, PROFILES.middle, 1, { aspect });
ok('upper body only measures trunk', Object.keys(evUp.joints).join() === 'trunk');
const tiny = lm.map((p) => ({ x: 0.5 + (p.x - 0.5) * 0.15, y: 0.5 + (p.y - 0.5) * 0.15 }));
ok('small in frame = tiny (pace only)', assessFraming(tiny, 'right', aspect).mode === 'tiny');
const evTiny = evaluateRunnerFrame(tiny, PROFILES.middle, 1, { aspect });
ok('tiny shot measures no joints', Object.keys(evTiny.joints).length === 0);
const bent = lm.map((p, i) => (i === 12 ? { ...p, x: 0.48 + 0.3, y: 0.46 } : p)); // shoulder level with hip
ok('non-running posture rejected', assessFraming(bent, 'right', aspect).mode === 'none');

// 3. cadence from bounce (ground truth)
for (const spm of [160, 180, 203, 230]) {
  const pts = []; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  for (let i = 0; i < 150; i++) { const t = i / 25; pts.push({ t, y: 0.5 + 0.03 * Math.sin(2 * Math.PI * (spm / 60) * t) + 0.004 * rnd() + 0.01 * t, h: 0.6 }); }
  const c = cadenceFromBounce(pts);
  ok(`cadence ${spm} spm`, c != null && Math.abs(c - spm) <= 3, `(${c})`);
}

// 4. race clock
const rs = raceStats([{ t: 10, dist: 0 }, { t: 70, dist: 400 }, { t: 130, dist: 800 }], 80);
ok('speed from marks', Math.abs(rs.speed - 400 / 60) < 1e-9);
ok('pace format', formatPace(400 / 60) === '2:30 /km');
ok('step length', Math.abs(stepLength(6, 180) - 2) < 1e-9);

// 5. lap lines are counted back from the finish
const laps = (d) => { const out = []; for (let m = nextLapMark(0, d); m != null; m = nextLapMark(m, d)) out.push(m); return out.join(); };
ok('1500 m lap lines', laps(1500) === '300,700,1100,1500', `(${laps(1500)})`);
ok('800 m lap lines', laps(800) === '400,800');
ok('5000 m starts at 200 m', nextLapMark(0, 5000) === 200);
ok('custom mark snaps to next line', nextLapMark(500, 1500) === 700);

// 6. bounce point works without legs, is refused in unusable shots
ok('bounce point from torso only', bouncePoint(hideLegs, 'right', assessFraming(hideLegs, 'right', aspect)) != null);
ok('no bounce point in tiny shot', bouncePoint(tiny, 'right', assessFraming(tiny, 'right', aspect)) === null);

// 7. the demo runner always leans forward (its facing direction must not flip with leg phase)
let backFrames = 0;
for (let t = 0; t < 12; t += 1 / 30) if (evaluateRunnerFrame(generateDemoLandmarks(t), PROFILES.distance, t, { aspect }).joints.trunk.angle < 0) backFrames++;
ok('demo runner never reads as leaning back', backFrames === 0, `(${backFrames} frames)`);

// 8. front / rear alignment on skeletons with KNOWN answers
const G = await import(U + 'gait.js');
// runner-centred coords: +x = runner's right. facing 'rear' keeps image x, 'front' mirrors it.
function frontal(view, { rightDrop = 0, leftFootX = -0.03, stance = 'R' } = {}) {
  const k = view === 'rear' ? 1 : -1;
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0 }));
  const set = (i, x, y) => { lm[i] = { x: 0.5 + (k * x) / aspect, y, visibility: 1 }; };
  set(11, -0.075, 0.3); set(12, 0.075, 0.3); // shoulder/torso ratio 0.75
  const dy = Math.tan((rightDrop * Math.PI) / 180) * 0.08;
  set(23, -0.04, 0.5 - dy / 2); set(24, 0.04, 0.5 + dy / 2);
  set(25, -0.035, 0.66); set(26, 0.035, 0.66);
  set(27, stance === 'L' ? leftFootX : -0.03, stance === 'L' ? 0.84 : 0.74);
  set(28, 0.03, stance === 'R' ? 0.84 : 0.74);
  set(15, -0.07, 0.45); set(16, 0.07, 0.45);
  return lm;
}
for (const view of ['front', 'rear']) {
  const f = assessFraming(frontal(view), 'right', aspect);
  ok(`${view} view identified`, f.view === view && f.mode === 'front', `(${f.view}/${f.mode})`);
  const m = G.measureFrame(frontal(view, { rightDrop: 6 }), f, 'right', aspect);
  ok(`${view}: right hip lower reads +6`, Math.abs(m.pelvisTilt - 6) < 0.1, `(${m.pelvisTilt.toFixed(2)})`);
  const c = G.measureFrame(frontal(view, { stance: 'L', leftFootX: 0.01 }), f, 'right', aspect);
  ok(`${view}: left foot crossover detected on left`, c.stance === 'L' && c.stepOffset < 0, `(${c.stance} ${c.stepOffset.toFixed(2)})`);
  const n = G.measureFrame(frontal(view), f, 'right', aspect);
  ok(`${view}: normal step and arms not flagged`, n.stepOffset > 0 && n.armCrossL === 0 && n.armCrossR === 0);
}
ok('camera override: elevated measures no joints', Object.keys(evaluateRunnerFrame(lm, PROFILES.middle, 1, { aspect, cameraView: 'elevated' }).joints).length === 0);

// pelvic rock + a constant 3 deg camera roll: the roll must cancel
const recs = [];
for (let i = 0; i < 180; i++) {
  const stance = Math.floor(i / 10) % 2 ? 'L' : 'R';
  const pose = frontal('rear', { stance, rightDrop: 3 + (stance === 'R' ? -4 : 4), leftFootX: 0.01 });
  const fr = assessFraming(pose, 'right', aspect);
  recs.push(G.makeRecord(i / 30, evaluateRunnerFrame(pose, PROFILES.middle, i / 30, { aspect, framing: fr }), null, 1080, G.measureFrame(pose, fr, 'right', aspect)));
}
const fs = G.frontalSummary(recs);
ok('pelvic rock ignores camera roll', Math.abs(fs.rock - 8) < 0.2, `(${fs.rock.toFixed(1)})`);
const log = G.observations(recs, PROFILES.middle);
ok('observations are timestamped and merged', log.filter((o) => o.key === 'crossL').length === 1 && log.find((o) => o.key === 'crossL').t1 > 4);
const rep = G.summarize(recs);
ok('side rows say why they are missing', rep.sections[1].rows.every((r) => r.value === null && r.reason === 'Needs a side view'));
ok('report exports', G.reportToCsv(rep, log).includes('Pelvic rock'));

// 9. training response
const mk = (speeds) => speeds.map((v, i) => ({ avgSpeed: v, distance: 1500, date: `2026-11-${10 + i}` }));
ok('too few sessions = no verdict', G.trainingResponse(mk([6, 6.1])).status === 'insufficient');
ok('flat times flagged for review', G.trainingResponse(mk([6, 6.01, 5.99, 6, 6.01, 6])).status === 'flat');
ok('improving detected', G.trainingResponse(mk([6, 6.02, 6.05, 6.15, 6.18, 6.2])).status === 'improving');
ok('technique-only trials give no verdict', G.trainingResponse([{ index: 90 }, { index: 90 }, { index: 90 }, { index: 90 }]).status === 'insufficient');

// 10. slow motion: a half-speed clip of 180 spm shows 90 bounces per video-minute
const slow = []; for (let i = 0; i < 300; i++) slow.push({ t: i / 30, y: 0.5 + 0.03 * Math.sin(2 * Math.PI * 1.5 * (i / 30)), h: 0.6 });
ok('slow-motion factor restores cadence', Math.abs(G.cadenceOver(slow, 0.5) - 180) <= 3, `(${G.cadenceOver(slow, 0.5)})`);
ok('undeclared slow motion gives no cadence', G.cadenceOver(slow, 1) === null);
const strideCounter = createStrideCounter();
for (let i = 0; i < 240; i++) {
  const t = i / 30;
  strideCounter.update({ t, y: 0.5 + 0.03 * Math.sin(2 * Math.PI * 3 * t), h: 0.6 });
}
ok('stride counter counts complete gait cycles', strideCounter.count >= 10 && strideCounter.count <= 12, `(${strideCounter.count})`);
const beforeLoop = strideCounter.count;
for (let i = 0; i < 60; i++) {
  const t = i / 30;
  strideCounter.update({ t, y: 0.5 + 0.03 * Math.sin(2 * Math.PI * 3 * t), h: 0.6 });
}
ok('stride count survives a demo loop', strideCounter.count > beforeLoop);

// 11. far-range crop mapping
const Z = await import(U + 'zoom.js');
const roi = Z.roiFor({ x0: 0.45, y0: 0.4, x1: 0.55, y1: 0.6 }, 576, 1024);
const back = Z.mapFromRoi([{ x: (0.5 - roi.x) / roi.w, y: (0.5 - roi.y) / roi.h }], roi)[0];
ok('zoom crop is square in pixels and maps back', Math.abs(roi.w * 576 - roi.h * 1024) < 1e-6 && Math.abs(back.x - 0.5) < 1e-9 && Math.abs(back.y - 0.5) < 1e-9);

// 12. touchdowns: one per stride on landscape AND portrait video (demo stride = 0.667 s, 12 s clip)
for (const [name, asp] of [['landscape', 16 / 9], ['portrait', 576 / 1024]]) {
  const rr = [];
  for (let i = 0; i < 360; i++) {
    const p = generateDemoLandmarks(i / 30, false);
    const ev = evaluateRunnerFrame(p, PROFILES.middle, i / 30, { aspect: asp, cameraView: 'side' });
    rr.push(G.makeRecord(i / 30, ev, null, 1024, G.measureFrame(p, ev.framing, 'right', asp, ev.framing.dir)));
  }
  const td = G.findTouchdowns(rr);
  const gaps = td.slice(1).map((r, i) => r.t - td[i].t);
  ok(`${name}: touchdowns once per stride`, td.length >= 17 && td.length <= 18 && gaps.every((g) => Math.abs(g - 0.667) < 0.1) && td.every((r) => r.m.footAhead > 0), `(${td.length})`);
}


// 13. tracking cleanup (tracking.js createPoseFilter / fixSideSwaps / trackPose)
{
  // deterministic noise so the test never flakes
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const gauss = () => { let u = 0; for (let k = 0; k < 6; k++) u += rnd(); return u - 3; };

  // a runner standing still: jitter should mostly disappear
  const still = generateDemoLandmarks(1.0, false);
  const f0 = createPoseFilter();
  let rawE = 0, outE = 0, n0 = 0;
  for (let i = 0; i < 90; i++) {
    const seenPose = still.map((p) => ({ ...p, x: p.x + gauss() * 0.006, y: p.y + gauss() * 0.006 }));
    const out = f0.apply(seenPose, i / 30);
    if (i < 15) continue;
    for (const j of [0, 11, 12, 23, 24, 25, 26, 27, 28]) {
      if ((still[j].visibility ?? 1) < 0.5) continue;
      rawE += (seenPose[j].x - still[j].x) ** 2 + (seenPose[j].y - still[j].y) ** 2;
      outE += (out[j].x - still[j].x) ** 2 + (out[j].y - still[j].y) ** 2; n0++;
    }
  }
  ok('pose filter steadies a still runner', Math.sqrt(outE / n0) < 0.7 * Math.sqrt(rawE / n0),
    `(${(Math.sqrt(outE / n0) / Math.sqrt(rawE / n0)).toFixed(2)} of raw)`);

  // real side-on running footage (fixtures/real_run_landmarks.json):
  // less frame-to-frame shake, and no further from a two-sided smoothed
  // reference than the raw landmarks are (= no added lag)
  const R = JSON.parse(readFileSync(new URL('./fixtures/real_run_landmarks.json', import.meta.url), 'utf8'));
  const [RW, RH] = R.size;
  const frames = R.frames.map((fr) => ({ t: fr.t, lm: fr.lm && fr.lm.map(([x, y, v]) => ({ x, y, visibility: v })) }));
  const ref = frames.map((fr, i) => fr.lm && fr.lm.map((_, j) => {
    let sx = 0, sy = 0, sw = 0;
    for (let k = -4; k <= 4; k++) { const g = frames[i + k]?.lm?.[j]; if (!g) continue; const w = Math.exp(-(k * k) / 4.5); sx += g.x * w; sy += g.y * w; sw += w; }
    return { x: sx / sw, y: sy / sw };
  }));
  const JJ = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];
  const score = (seq) => {
    let e = 0, r = 0, n = 0, m = 0;
    for (let i = 6; i < seq.length - 6; i++) for (const j of JJ) {
      const p = seq[i]?.[j], q = ref[i]?.[j], a = seq[i - 1]?.[j], b = seq[i - 2]?.[j];
      if (!p || !q || frames[i].lm[j].visibility < 0.5) continue;
      e += ((p.x - q.x) * RW) ** 2 + ((p.y - q.y) * RH) ** 2; n++;
      if (a && b) { r += ((p.x - 2 * a.x + b.x) * RW) ** 2 + ((p.y - 2 * a.y + b.y) * RH) ** 2; m++; }
    }
    return { err: Math.sqrt(e / n), rough: Math.sqrt(r / m) };
  };
  const rawS = score(frames.map((fr) => fr.lm));
  const fr1 = createPoseFilter();
  const outS = score(frames.map((fr) => (fr.lm ? fr1.apply(fr.lm, fr.t) : null)));
  ok('real footage: skeleton shake reduced', outS.rough < 0.8 * rawS.rough, `(${(outS.rough / rawS.rough).toFixed(2)} of raw)`);
  ok('real footage: no added lag', outS.err <= rawS.err, `(${outS.err.toFixed(1)} px vs raw ${rawS.err.toFixed(1)} px)`);

  // near/far leg label swap for one frame is undone
  const a = generateDemoLandmarks(1.0, false), b = generateDemoLandmarks(1.0 + 1 / 30, false);
  const swapped = b.slice();
  for (const [l, r] of [[23, 24], [25, 26], [27, 28], [29, 30], [31, 32]]) { swapped[l] = b[r]; swapped[r] = b[l]; }
  const fx = fixSideSwaps(swapped, a);
  ok('leg label swap is undone', fx.swappedLegs && fx.pose[27] === b[27] && fx.pose[28] === b[28]);
  ok('a normal frame is not swapped', !fixSideSwaps(b, a).swappedLegs);

  // a joint hidden for a few frames is held (drawn) but not trusted for measurement
  const g = createPoseFilter();
  for (let i = 0; i < 10; i++) g.apply(generateDemoLandmarks(i / 30, false), i / 30);
  const hidden = generateDemoLandmarks(10 / 30, false).map((p, j) => (j === 27 ? { ...p, visibility: 0.1 } : p));
  const held = g.apply(hidden, 10 / 30)[27];
  ok('briefly hidden ankle is held below the measurement threshold', held.held === true && held.visibility < 0.5 && held.visibility >= 0.3);

  // tracking follows the predicted position, not the nearest runner at the old spot
  const runner = (x) => generateDemoLandmarks(0.5, false).map((p) => ({ ...p, x: p.x - 0.5 + x }));
  let anchor = makeAnchor(runner(0.30));
  anchor = trackPose([runner(0.34)], anchor).anchor;   // moving right ~0.04 / frame
  anchor = trackPose([runner(0.38)], anchor).anchor;
  const pick = trackPose([runner(0.385), runner(0.42)], anchor); // a rival sits on the old spot
  ok("tracker follows the runner's motion past a rival", pick.index === 1, `(picked ${pick.index})`);
}

console.log(fail ? `\n${fail} FAILED` : '\nAll checks passed');
process.exit(fail ? 1 : 0);
