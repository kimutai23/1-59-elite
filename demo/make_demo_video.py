#!/usr/bin/env python3
"""Make the ~2-minute narrated demo video of 1:159 Elite from the real app.

    python demo/make_demo_video.py                 # -> demo/out/1-159-elite-demo.mp4
    python demo/make_demo_video.py --voice Zira    # another Windows voice
    python demo/make_demo_video.py --keep-frames   # keep the raw capture for debugging

How it works (all offline except the studio's pose model, fetched by the page):
  1. Starts a private copy of the app on port 8012 with a fresh, throwaway demo
     database - your data/elite159.db is never touched.
  2. Speaks each scene's narration with the Windows voice (demo/tts.ps1).
  3. Drives headless Chrome through the real dashboard and Analysis Studio over
     the DevTools protocol, with an on-screen cursor, recording the screen.
  4. Adds a title card, end card and subtitles, and encodes H.264 + AAC (PyAV).

Edit SCENES below to change what is said and shown. Needs Windows, Chrome or
Edge, and the Python packages from requirements.txt (+ Pillow).
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import wave
from dataclasses import dataclass, field

import av
import numpy as np
import websockets
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT_DIR = os.path.join(HERE, "out")

W, H, FPS = 1280, 720, 25
PORT = 8012               # private demo server
CDP_PORT = 9333           # Chrome DevTools
CAPTURE_FPS = 12          # screenshots per second while recording
LEAD_IN = 0.5             # silence before each scene's narration (s)
TAIL = 0.9                # hold after narration ends (s)

BRAND = (255, 103, 2)
INK = (13, 15, 18)

# ---------------------------------------------------------------------------
# The script. `say` is spoken (spelled for the voice), `caption` is shown.
# `kind`: "card" = branded still, "web" = recorded from the app.
# ---------------------------------------------------------------------------


@dataclass
class Scene:
    key: str
    kind: str
    say: str
    caption: str = ""
    card: tuple[str, str] | None = None   # (title, subtitle) for cards
    min_s: float = 0.0
    wav: str = ""
    dur: float = 0.0
    frames: list = field(default_factory=list)   # [(t, jpeg bytes)]


SCENES = [
    Scene("title", "card",
          "This is one-fifty-nine Elite: an AI training assistant built for "
          "Kenyan distance-running coaches.",
          card=("1:159 Elite", "AI training assistant for coaches"), min_s=6),
    Scene("dashboard", "web",
          "A single coach can't watch the running form of sixty athletes. So the "
          "coach dashboard ranks the whole squad by risk. Red first, then amber, "
          "then green, each with a one-line reason in plain language."),
    Scene("athlete", "web",
          "Let's open Brian Kiptoo, who is flagged red. Why this flag shows exactly "
          "how the score was built: his running form drifting from his own baseline, "
          "plus shin pain, poor sleep, and a jump in training load."),
    Scene("progress", "web",
          "The progress tab tracks every gait metric over time. Brian's overstride "
          "has climbed steadily above his personal baseline, shown by the dashed line."),
    Scene("log", "web",
          "The daily training log records distance, effort, sleep, pain and mood, "
          "and sharp jumps in weekly load are flagged automatically."),
    Scene("sessions", "web",
          "Each filmed run is analysed on the laptop with pose estimation. The coach "
          "sees the metrics, the change against the baseline, and coaching cues in "
          "both English and Swahili."),
    Scene("studio", "web",
          "For a closer look, the Analysis Studio tracks the runner live in the "
          "browser. The skeleton overlay measures joint angles frame by frame, and "
          "call-outs highlight what the coach should check."),
    Scene("compare", "web",
          "Set a best run as the reference, and every trial is compared against it "
          "live, as a percentage of the athlete's best. The telemetry chart follows "
          "knee and trunk angles in real time."),
    Scene("close", "web",
          "It all runs locally on a laptop: no cloud, no fees, and it starts with a "
          "double-click."),
    Scene("end", "card",
          "The AI flags and explains. The coach decides.",
          card=("Coach decides.", "1:159 Elite  ·  Built for TRAILHack, Eldoret, Kenya"), min_s=5),
]

for s in SCENES:
    if not s.caption:
        s.caption = s.say.replace("one-fifty-nine Elite", "1:159 Elite").replace(
            "Why this flag shows", "'Why this flag?' shows")


# ---------------------------------------------------------------------------
# 1. narration
# ---------------------------------------------------------------------------
def make_narration(work: str, voice: str, rate: float) -> None:
    jobs = []
    for i, s in enumerate(SCENES):
        s.wav = os.path.join(work, f"{i:02d}_{s.key}.wav")
        jobs.append({"text": s.say, "out": s.wav})
    jobs_path = os.path.join(work, "jobs.json")
    with open(jobs_path, "w", encoding="utf-8") as f:
        json.dump(jobs, f)
    subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                    os.path.join(HERE, "tts.ps1"), "-Jobs", jobs_path, "-Voice", voice,
                    "-Rate", str(rate)], check=True)
    for s in SCENES:
        with wave.open(s.wav) as w:
            speech = w.getnframes() / w.getframerate()
        s.dur = max(s.min_s, LEAD_IN + speech + TAIL)
    total = sum(s.dur for s in SCENES)
    print(f"Narration: {len(SCENES)} scenes, {total:.1f} s total")


# ---------------------------------------------------------------------------
# 2. private demo server
# ---------------------------------------------------------------------------
def start_server(work: str) -> subprocess.Popen:
    if not os.path.isfile(os.path.join(ROOT, "studio", "dist", "index.html")):
        sys.exit("The web app is not built. Run: python run.py --build")
    env = dict(os.environ, ELITE159_DB=os.path.join(work, "demo.db"), PYTHONUNBUFFERED="1")
    proc = subprocess.Popen([sys.executable, "run.py", "--seed", "--port", str(PORT)],
                            cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(120):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{PORT}/api/health", timeout=1).close()
            print(f"Demo server up on :{PORT} (throwaway database)")
            return proc
        except Exception:  # noqa: BLE001
            time.sleep(0.5)
    proc.kill()
    sys.exit("demo server did not start")


# ---------------------------------------------------------------------------
# 3. browser recording over the Chrome DevTools protocol
# ---------------------------------------------------------------------------
def find_browser() -> str:
    for path in (r"C:\Program Files\Google\Chrome\Application\chrome.exe",
                 r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
                 r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                 r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"):
        if os.path.isfile(path):
            return path
    found = shutil.which("chrome") or shutil.which("msedge")
    if not found:
        sys.exit("Chrome or Edge not found")
    return found


# Injected into the page: a visible cursor, smooth moves and clicks by text.
HELPERS = r"""
(() => {
  if (window.__demo) return;
  const c = document.createElement('div');
  c.id = '__demo_cursor';
  c.style.cssText = 'position:fixed;left:640px;top:400px;width:22px;height:22px;z-index:99999;' +
    'pointer-events:none;transition:left .7s cubic-bezier(.4,0,.2,1),top .7s cubic-bezier(.4,0,.2,1);';
  c.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 2 L3 18 L7.5 13.8 L10.6 20.5 ' +
    'L13.4 19.3 L10.3 12.7 L16.5 12.4 Z" fill="#fff" stroke="#101215" stroke-width="1.6" ' +
    'stroke-linejoin="round"/></svg>';
  const ring = document.createElement('div');
  ring.style.cssText = 'position:fixed;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;' +
    'border:3px solid #ff6702;z-index:99998;pointer-events:none;opacity:0;transform:scale(.4);' +
    'transition:opacity .35s, transform .35s;';
  document.documentElement.append(c, ring);
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const find = (text, sel) => [...document.querySelectorAll(sel || 'a,button,summary,label')]
    .filter((el) => visible(el) && el.textContent.replace(/\s+/g, ' ').trim().includes(text))
    .sort((a, b) => a.textContent.length - b.textContent.length)[0];
  window.__demo = {
    find,
    async point(text, sel) {
      const el = find(text, sel);
      if (!el) return false;
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      await new Promise((r) => setTimeout(r, 450));
      const r = el.getBoundingClientRect();
      c.style.left = (r.left + Math.min(r.width / 2, 60)) + 'px';
      c.style.top = (r.top + r.height / 2) + 'px';
      await new Promise((r2) => setTimeout(r2, 800));
      return true;
    },
    async click(text, sel) {
      if (!(await this.point(text, sel))) return false;
      const el = find(text, sel);
      ring.style.left = c.style.left; ring.style.top = c.style.top;
      ring.style.opacity = '1'; ring.style.transform = 'scale(1)';
      setTimeout(() => { ring.style.opacity = '0'; ring.style.transform = 'scale(.4)'; }, 380);
      await new Promise((r) => setTimeout(r, 160));
      el.click();
      return true;
    },
    scrollTo(y) { window.scrollTo({ top: y, behavior: 'smooth' }); },
    scrollToSel(sel, block) {
      const el = document.querySelector(sel);
      if (el) el.scrollIntoView({ block: block || 'start', behavior: 'smooth' });
      return !!el;
    },
    park(x, y) { c.style.left = x + 'px'; c.style.top = y + 'px'; },
  };
})();
"""


class CDP:
    def __init__(self, ws):
        self.ws, self.n, self.pending, self.handlers = ws, 0, {}, {}

    async def pump(self):
        async for raw in self.ws:
            msg = json.loads(raw)
            if "id" in msg and msg["id"] in self.pending:
                self.pending.pop(msg["id"]).set_result(msg)
            elif msg.get("method") in self.handlers:
                await self.handlers[msg["method"]](msg["params"])

    async def send(self, method, params=None):
        self.n += 1
        fut = asyncio.get_running_loop().create_future()
        self.pending[self.n] = fut
        await self.ws.send(json.dumps({"id": self.n, "method": method, "params": params or {}}))
        msg = await asyncio.wait_for(fut, 60)
        if "error" in msg:
            raise RuntimeError(f"{method}: {msg['error']}")
        return msg.get("result", {})

    async def js(self, expr):
        res = await self.send("Runtime.evaluate", {"expression": expr, "awaitPromise": True,
                                                   "returnByValue": True})
        return res.get("result", {}).get("value")


async def record(scenes_web: list[Scene]) -> None:
    profile = tempfile.mkdtemp(prefix="elite159-demo-chrome-")
    browser = subprocess.Popen([
        find_browser(), "--headless=new", f"--remote-debugging-port={CDP_PORT}",
        f"--user-data-dir={profile}", f"--window-size={W},{H}", "--hide-scrollbars",
        "--no-first-run", "--no-default-browser-check", "--mute-audio",
        "--enable-unsafe-swiftshader", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        ws_url = None
        for _ in range(60):
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{CDP_PORT}/json", timeout=1) as r:
                    pages = [p for p in json.load(r) if p.get("type") == "page"]
                if pages:
                    ws_url = pages[0]["webSocketDebuggerUrl"]
                    break
            except Exception:  # noqa: BLE001
                pass
            await asyncio.sleep(0.25)
        if not ws_url:
            raise RuntimeError("could not connect to the browser")

        async with websockets.connect(ws_url, max_size=64 * 1024 * 1024) as ws:
            cdp = CDP(ws)
            pump = asyncio.create_task(cdp.pump())
            current = {"scene": None, "run": True}

            async def capture_loop():
                # Steady screenshots: headless screencast only sends frames on
                # change and drops most of them, which makes motion choppy.
                period = 1 / CAPTURE_FPS
                while current["run"]:
                    started = time.perf_counter()
                    sc = current["scene"]
                    if sc is not None:
                        try:
                            shot = await cdp.send("Page.captureScreenshot",
                                                  {"format": "jpeg", "quality": 88})
                            if current["scene"] is sc:
                                sc.frames.append((started - sc._t0, base64.b64decode(shot["data"])))
                        except Exception:  # noqa: BLE001 - page mid-navigation
                            pass
                    await asyncio.sleep(max(0.0, period - (time.perf_counter() - started)))
            await cdp.send("Page.enable")
            await cdp.send("Runtime.enable")
            await cdp.send("Emulation.setDeviceMetricsOverride",
                           {"width": W, "height": H, "deviceScaleFactor": 1, "mobile": False})
            await cdp.send("Page.addScriptToEvaluateOnNewDocument", {"source": HELPERS})

            base = f"http://127.0.0.1:{PORT}/"

            async def goto(hash_):
                await cdp.send("Page.navigate", {"url": base + hash_})
                for _ in range(80):
                    if await cdp.js("document.readyState === 'complete' && !!document.querySelector('.topbar')"):
                        break
                    await asyncio.sleep(0.1)
                await cdp.js(HELPERS)

            async def wait_for(expr, timeout=15):
                end = time.perf_counter() + timeout
                while time.perf_counter() < end:
                    if await cdp.js(expr):
                        return True
                    await asyncio.sleep(0.15)
                return False

            # Pre-load so the first recorded frame is already the dashboard.
            await goto("#/")
            await wait_for("!!document.querySelector('.athlete-row')")
            await cdp.js("__demo.park(900, 330)")
            capturer = asyncio.create_task(capture_loop())

            async def at(sc, t):
                """Sleep until `t` seconds into the scene."""
                dt = t - (time.perf_counter() - sc._t0)
                if dt > 0:
                    await asyncio.sleep(dt)

            for sc in scenes_web:
                sc._t0 = time.perf_counter()
                current["scene"] = sc
                k = sc.key
                if k == "dashboard":
                    await at(sc, 4.5)
                    await cdp.js("__demo.scrollTo(330)")
                    await at(sc, 8.0)
                    await cdp.js("__demo.point('Victor Kemboi', '.athlete-row .name')")
                    await at(sc, sc.dur - 2.2)
                    await cdp.js("__demo.scrollTo(0)")
                elif k == "athlete":
                    await cdp.js("__demo.click('Brian Kiptoo', '.athlete-row')")
                    await wait_for("!!document.querySelector('.athlete-head')")
                    await at(sc, 4.0)
                    await cdp.js("__demo.click('Why this flag?', 'summary')")
                    await at(sc, 6.0)
                    await cdp.js("__demo.scrollToSel('details', 'center')")
                elif k == "progress":
                    await cdp.js("__demo.click('Progress', '.tabs a')")
                    await wait_for("!!document.querySelector('#metric-chart')")
                    await at(sc, 2.2)
                    await cdp.js("__demo.scrollToSel('#metric-chart', 'center')")
                elif k == "log":
                    await cdp.js("__demo.scrollTo(0)")
                    await at(sc, 0.8)
                    await cdp.js("__demo.click('Training log', '.tabs a')")
                    await wait_for("!!document.querySelector('#load-chart')")
                    await at(sc, 3.0)
                    await cdp.js("__demo.scrollToSel('#load-chart', 'center')")
                elif k == "sessions":
                    await cdp.js("__demo.scrollTo(0)")
                    await at(sc, 0.8)
                    await cdp.js("__demo.click('Sessions & analysis', '.tabs a')")
                    await wait_for("!!document.querySelector('.metric-grid')")
                    await at(sc, 3.0)
                    await cdp.js("__demo.scrollToSel('.metric-grid', 'center')")
                    await at(sc, 7.5)
                    await cdp.js("window.scrollBy({top: 260, behavior: 'smooth'})")
                elif k == "studio":
                    await cdp.js("__demo.scrollTo(0)")
                    await at(sc, 0.8)
                    await cdp.js("__demo.click('Open in Analysis Studio', 'a')")
                    await wait_for("!!document.querySelector('.hud-canvas')", 20)
                    await cdp.js(HELPERS)
                    await cdp.js("__demo.park(1180, 520)")
                elif k == "compare":
                    await cdp.js("__demo.click('Synthetic reference', 'button')")
                    await at(sc, sc.dur * 0.55)
                    await cdp.js("__demo.scrollToSel('.telemetry', 'center')")
                elif k == "close":
                    await goto("#/")
                    await wait_for("!!document.querySelector('.athlete-row')")
                    await cdp.js("__demo.park(1180, 60)")
                await at(sc, sc.dur)
                current["scene"] = None

            current["run"] = False
            await capturer
            pump.cancel()
    finally:
        browser.kill()
        shutil.rmtree(profile, ignore_errors=True)


# ---------------------------------------------------------------------------
# 4. compose: cards, subtitles, audio -> MP4
# ---------------------------------------------------------------------------
def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    names = (["segoeuib.ttf", "arialbd.ttf"] if bold else ["segoeui.ttf", "arial.ttf"])
    for n in names:
        try:
            return ImageFont.truetype(os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Fonts", n), size)
        except OSError:
            continue
    return ImageFont.load_default()


def card_image(title: str, subtitle: str) -> Image.Image:
    img = Image.new("RGB", (W, H), INK)
    d = ImageDraw.Draw(img)
    # orange glow + bar, as on the dashboard hero
    glow = Image.new("L", (W, H), 0)
    ImageDraw.Draw(glow).ellipse([W - 420, -320, W + 80, 180], fill=110)
    glow = glow.filter(ImageFilter.GaussianBlur(90))
    img.paste(Image.new("RGB", (W, H), BRAND), (0, 0), glow)
    logo_path = os.path.join(ROOT, "studio", "public", "img", "logo.png")
    if os.path.isfile(logo_path):
        logo = Image.open(logo_path).convert("RGBA")
        logo.thumbnail((520, 220))
        tile = Image.new("RGBA", (logo.width + 60, logo.height + 40), (255, 255, 255, 255))
        tile.paste(logo, (30, 20), logo)
        img.paste(tile, ((W - tile.width) // 2, 150), tile)
        y = 150 + tile.height + 50
    else:
        y = 260
    f1, f2 = font(54, True), font(26)
    d.text((W // 2, y), title, font=f1, fill="white", anchor="mt")
    d.text((W // 2, y + 80), subtitle, font=f2, fill=(255, 154, 85), anchor="mt")
    d.rectangle([W // 2 - 60, H - 70, W // 2 + 60, H - 64], fill=BRAND)
    return img


def wrap(text: str, f, max_w: int, d: ImageDraw.ImageDraw) -> list[str]:
    lines, cur = [], ""
    for word in text.split():
        trial = (cur + " " + word).strip()
        if d.textlength(trial, font=f) <= max_w:
            cur = trial
        else:
            lines.append(cur)
            cur = word
    if cur:
        lines.append(cur)
    return lines


def caption_chunks(sc: Scene) -> list[tuple[float, float, str]]:
    """Split the caption into ~2-line chunks timed by word count over the speech."""
    with wave.open(sc.wav) as w:
        speech = w.getnframes() / w.getframerate()
    probe = ImageDraw.Draw(Image.new("RGB", (10, 10)))
    lines = wrap(sc.caption, font(27, True), W - 260, probe)
    chunks = [" ".join(lines[i:i + 2]) for i in range(0, len(lines), 2)]
    total = sum(len(c.split()) for c in chunks) or 1
    t, out = LEAD_IN, []
    for c in chunks:
        dt = speech * len(c.split()) / total
        out.append((t, t + dt + (0.35 if c is chunks[-1] else 0), c))
        t += dt
    return out


def draw_caption(img: Image.Image, text: str) -> None:
    d = ImageDraw.Draw(img, "RGBA")
    f = font(27, True)
    lines = wrap(text, f, W - 260, d)
    lh = 38
    box_h = lh * len(lines) + 26
    top = H - 34 - box_h
    width = max(d.textlength(line, font=f) for line in lines) + 56
    left = (W - width) / 2
    d.rounded_rectangle([left, top, left + width, top + box_h], radius=14, fill=(13, 15, 18, 215))
    d.rectangle([left, top + 12, left + 4, top + box_h - 12], fill=BRAND + (255,))
    for i, line in enumerate(lines):
        d.text((W / 2, top + 13 + i * lh), line, font=f, fill="white", anchor="ma")


def compose(out_path: str) -> None:
    container = av.open(out_path, "w")
    vs = container.add_stream("libx264", rate=FPS)
    vs.width, vs.height, vs.pix_fmt = W, H, "yuv420p"
    vs.options = {"crf": "20", "preset": "medium"}
    aus = container.add_stream("aac", rate=48000)
    aus.layout = "stereo"

    # --- video ---
    held = None   # last web frame, carried into the next scene until it has its own
    for sc in SCENES:
        chunks = caption_chunks(sc)
        static = card_image(*sc.card) if sc.kind == "card" else None
        frames, idx, last = sc.frames, 0, None
        n = int(round(sc.dur * FPS))
        for i in range(n):
            t = i / FPS
            if static is not None:
                base = static
                fade = min(1.0, t / 0.6, (sc.dur - t) / 0.6) if sc.key in ("title", "end") else 1.0
            else:
                while idx < len(frames) and frames[idx][0] <= t:
                    idx += 1
                if idx and (last is None or last[0] != idx):
                    last = (idx, Image.open(io.BytesIO(frames[idx - 1][1])).convert("RGB").resize((W, H)))
                if last:
                    held = last[1]
                base = held if held is not None else Image.new("RGB", (W, H), INK)
                fade = 1.0
            img = base.copy()
            text = next((c for a, b, c in chunks if a <= t < b), None)
            if text and sc.kind == "web":
                draw_caption(img, text)
            if fade < 1.0:
                img = Image.blend(Image.new("RGB", (W, H), (0, 0, 0)), img, max(0.0, fade))
            for packet in vs.encode(av.VideoFrame.from_image(img)):
                container.mux(packet)
    for packet in vs.encode():
        container.mux(packet)

    # --- audio: each scene's narration placed at its start ---
    rate = 16000
    total = int(sum(s.dur for s in SCENES) * rate) + rate
    mix = np.zeros(total, dtype=np.float32)
    start = 0.0
    for sc in SCENES:
        with wave.open(sc.wav) as w:
            rate_in = w.getframerate()
            pcm = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
            if w.getnchannels() == 2:
                pcm = pcm.reshape(-1, 2).mean(axis=1)
        if rate_in != rate:   # simple linear resample
            pcm = np.interp(np.arange(0, len(pcm), rate_in / rate), np.arange(len(pcm)), pcm)
        a = int((start + LEAD_IN) * rate)
        mix[a:a + len(pcm)] += pcm[: max(0, total - a)]
        start += sc.dur
    mix = np.clip(mix * 0.95, -1, 1)
    frame = av.AudioFrame.from_ndarray((mix * 32767).astype(np.int16).reshape(1, -1), format="s16", layout="mono")
    frame.sample_rate = rate
    resampler = av.AudioResampler(format="fltp", layout="stereo", rate=48000)
    for rf in resampler.resample(frame) + resampler.resample(None):
        for packet in aus.encode(rf):
            container.mux(packet)
    for packet in aus.encode():
        container.mux(packet)
    container.close()


# ---------------------------------------------------------------------------
def main() -> int:
    ap = argparse.ArgumentParser(description="Make the 1:159 Elite demo video.")
    ap.add_argument("--voice", default="Mark", help="Windows voice: Mark, David or Zira")
    ap.add_argument("--rate", type=float, default=1.0, help="speaking rate (0.5-2.0)")
    ap.add_argument("--out", default=os.path.join(OUT_DIR, "1-159-elite-demo.mp4"))
    ap.add_argument("--keep-frames", action="store_true")
    args = ap.parse_args()

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    work = tempfile.mkdtemp(prefix="elite159-demo-")
    server = None
    try:
        make_narration(work, args.voice, args.rate)
        server = start_server(work)
        web = [s for s in SCENES if s.kind == "web"]
        print("Recording the app in headless Chrome...")
        asyncio.run(record(web))
        for s in web:
            print(f"  {s.key:<10} {s.dur:5.1f} s  {len(s.frames):4d} frames")
        print("Encoding...")
        compose(args.out)
        size = os.path.getsize(args.out) / 1e6
        print(f"\nDone: {args.out}  ({sum(s.dur for s in SCENES):.0f} s, {size:.1f} MB)")
    finally:
        if server:
            server.terminate()
        if args.keep_frames:
            print(f"Work files kept in {work}")
        else:
            time.sleep(0.5)
            shutil.rmtree(work, ignore_errors=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
