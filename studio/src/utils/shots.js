// Shot-change (camera cut) detector for broadcast footage.
// Tuned on a full Diamond League broadcast: a cut is a frame-difference SPIKE well above the recent baseline,
// so slow pans / shaky cameras / flag waving do not trigger it.

const W = 32;
const H = 18;

export function createCutDetector({ ratio = 3, floor = 20, win = 8, cooldown = 10 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let prev = null;
  const hist = [];
  let since = 999;

  const reset = () => {
    prev = null;
    hist.length = 0;
    since = 999;
  };

  const check = (video) => {
    try {
      ctx.drawImage(video, 0, 0, W, H);
      const px = ctx.getImageData(0, 0, W, H).data;
      const cur = new Float32Array(W * H);
      for (let i = 0; i < W * H; i++) cur[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
      let cut = false;
      if (prev) {
        let d = 0;
        for (let i = 0; i < cur.length; i++) d += Math.abs(cur[i] - prev[i]);
        d /= cur.length;
        const base = hist.length ? [...hist].sort((a, b) => a - b)[Math.floor(hist.length / 2)] : 0;
        since++;
        if (d > floor && d > ratio * Math.max(base, 3) && since > cooldown) {
          cut = true;
          since = 0;
        }
        hist.push(d);
        if (hist.length > win) hist.shift();
      }
      prev = cur;
      return cut;
    } catch {
      return false;
    }
  };
  return { check, reset };
}
