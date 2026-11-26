// Far-range pass: crop around the chosen runner, enlarge, run the pose model again, map points back.
// Enlarging helps the model FIND joints; it adds no detail, so very small runners stay "pace only".
import { poseBox, hipCenter } from './tracking';

export const ZOOM_BELOW_BODY_H = 0.4; // zoom when the runner is smaller than this fraction of frame height
export const ZOOM_MIN_BODY_PX = 90; // source pixels needed before joint angles are attempted after zoom
const OUT = 640;

// Square (in pixels) region around the pose box, kept inside the frame. Returns normalised x,y,w,h.
export function roiFor(box, vw, vh, pad = 1.35) {
  const bw = (box.x1 - box.x0) * vw, bh = (box.y1 - box.y0) * vh;
  const side = Math.min(Math.max(bw, bh) * pad, vw, vh);
  const cx = ((box.x0 + box.x1) / 2) * vw, cy = ((box.y0 + box.y1) / 2) * vh;
  const x = Math.min(Math.max(0, cx - side / 2), vw - side);
  const y = Math.min(Math.max(0, cy - side / 2), vh - side);
  return { x: x / vw, y: y / vh, w: side / vw, h: side / vh };
}

export const mapFromRoi = (lm, roi) => lm.map((p) => ({ ...p, x: roi.x + p.x * roi.w, y: roi.y + p.y * roi.h }));

export function createZoomer(imageLandmarker) {
  const canvas = document.createElement('canvas');
  canvas.width = OUT;
  canvas.height = OUT;
  const ctx = canvas.getContext('2d');
  // lastPose: where the runner is (or was). Returns full-frame landmarks, or null to keep the original.
  return function refine(video, lastPose) {
    const box = lastPose && poseBox(lastPose, 0);
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!imageLandmarker || !box || !vw) return null;
    const h = box.y1 - box.y0;
    if (h >= ZOOM_BELOW_BODY_H || h <= 0) return null;
    try {
      const roi = roiFor(box, vw, vh);
      ctx.drawImage(video, roi.x * vw, roi.y * vh, roi.w * vw, roi.h * vh, 0, 0, OUT, OUT);
      const poses = (imageLandmarker.detect(canvas)?.landmarks || []).map((p) => mapFromRoi(p, roi));
      const c = hipCenter(lastPose);
      let best = null, bestD = 0.25 * h; // must be the same person: close position and similar size
      for (const p of poses) {
        const pc = hipCenter(p), b = poseBox(p, 0);
        const d = Math.hypot((pc.x - c.x) * (vw / vh), pc.y - c.y);
        const ratio = b ? (b.y1 - b.y0) / h : 0;
        if (d < bestD && ratio > 0.7 && ratio < 1.4) { best = p; bestD = d; }
      }
      return best;
    } catch {
      return null;
    }
  };
}
