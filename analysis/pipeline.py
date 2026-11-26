"""
Video analysis pipeline: video in -> pose landmarks -> metrics -> annotated
video out. Used by both the CLI (analysis/cli.py) and the API.

Pipeline stages
--------------
1. Decode the clip with OpenCV and resize to max 720p (low-end friendly).
2. Run MediaPipe Pose on frames (one pose per frame).
3. Check quality: was the whole body visible often enough?
4. Compute gait metrics (see metrics.py).
5. Render an annotated clip: skeleton overlay + the session's metric
   readouts (whole-clip values, labelled as such).

Everything runs locally on the laptop. No cloud, no paid API.
"""

from __future__ import annotations

import math
import os
import time
from pathlib import Path

import cv2
import numpy as np

from . import config
from .metrics import (AnalysisError, PoseTrack, clean_metrics, compute_metrics,
                      quality)

# Landmark connections used for the skeleton overlay (MediaPipe indices).
SKELETON = [
    (11, 12), (11, 13), (13, 15), (12, 14), (14, 16),          # arms
    (11, 23), (12, 24), (23, 24),                              # torso
    (23, 25), (25, 27), (24, 26), (26, 28),                    # legs
    (27, 29), (29, 31), (28, 30), (30, 32),                    # feet
]

# Live readouts drawn on the annotated video, in this order.
OVERLAY_METRICS = [
    ("cadence_spm", "Cadence", "spm", 0),
    ("knee_angle_deg", "Knee angle", "deg", 0),
    ("trunk_lean_deg", "Trunk lean", "deg", 1),
    ("overstride_ratio", "Overstride", "x leg", 2),
    ("vertical_oscillation_pct", "Bounce", "%", 1),
]


def _make_pose(model_complexity: int = 0):
    """Create a MediaPipe Pose instance, supporting old and new APIs."""
    import mediapipe as mp

    # Classic solutions API (mediapipe <= 0.10.x). This is what we target.
    if hasattr(mp, "solutions") and hasattr(mp.solutions, "pose"):
        return mp.solutions.pose.Pose(
            static_image_mode=False,
            model_complexity=model_complexity,
            smooth_landmarks=True,
            min_detection_confidence=0.5,
            min_tracking_confidence=0.5,
        ), "solutions"

    # Fallback: Tasks API (newer mediapipe builds).
    from mediapipe.tasks import python as mp_python
    from mediapipe.tasks.python import vision

    here = Path(__file__).resolve().parent
    model_path = here / "pose_landmarker_full.task"
    if not model_path.exists():
        raise AnalysisError(
            "MediaPipe pose model not found. Install mediapipe<=0.10.21 "
            "(classic solutions API) or place pose_landmarker_full.task in "
            "analysis/.")
    options = vision.PoseLandmarkerOptions(
        base_options=mp_python.BaseOptions(model_asset_path=str(model_path)),
        running_mode=vision.RunningMode.VIDEO,
        num_poses=1,
    )
    return vision.PoseLandmarker.create_from_options(options), "tasks"


def _extract_landmarks(pose, frame_rgb, timestamp_ms, api, width, height):
    """Return (xy (33,2) pixels, vis (33,)) for one frame."""
    if api == "solutions":
        result = pose.process(frame_rgb)
        lm_list = result.pose_landmarks.landmark if result.pose_landmarks else None
    else:
        import mediapipe as mp
        mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=frame_rgb)
        result = pose.detect_for_video(mp_image, timestamp_ms)
        lm_list = result.pose_landmarks[0] if result.pose_landmarks else None

    if not lm_list:
        return None, None
    xy = np.array([[lm.x * width, lm.y * height] for lm in lm_list], dtype=float)
    vis = np.array([getattr(lm, "visibility", 1.0) for lm in lm_list], dtype=float)
    return xy, vis


class _PyAVWriter:
    """H.264/MP4 writer via PyAV.

    Why not OpenCV's VideoWriter? On the demo laptop the OpenCV WebM/VP8 path
    encoded at ~1 frame/second (five minutes for one clip), while PyAV's
    bundled libx264 does the same frames in seconds and produces a much
    smaller file that plays in every browser, including iPhone Safari.
    """

    def __init__(self, path: str, fps: float, size: tuple[int, int]):
        import av

        self.container = av.open(path, mode="w")
        self.stream = self.container.add_stream("libx264", rate=fps)
        self.stream.width, self.stream.height = size
        self.stream.pix_fmt = "yuv420p"
        self.stream.options = {"preset": "veryfast", "crf": "26"}
        self._av = av

    def write(self, frame) -> None:
        video_frame = self._av.VideoFrame.from_ndarray(frame, format="bgr24")
        for packet in self.stream.encode(video_frame):
            self.container.mux(packet)

    def close(self) -> None:
        for packet in self.stream.encode():
            self.container.mux(packet)
        self.container.close()


class _OpenCVWriter:
    def __init__(self, path: str, fps: float, size: tuple[int, int], codec: str):
        self.writer = cv2.VideoWriter(path, cv2.VideoWriter_fourcc(*codec),
                                      fps, size)

    def write(self, frame) -> None:
        self.writer.write(frame)

    def close(self) -> None:
        self.writer.release()


def _writer_for(base_path: str, fps: float, size: tuple[int, int]):
    """Open an annotated-video writer that produces something a browser can
    play, trying fastest/best first."""
    # 1. H.264 MP4 through PyAV (fast, small, universally playable).
    try:
        path = base_path + ".mp4"
        return _PyAVWriter(path, fps, size), path
    except Exception:
        pass

    # 2. OpenCV MP4 (works in Chrome on most machines, always downloadable).
    path = base_path + ".mp4"
    writer = _OpenCVWriter(path, fps, size, "mp4v")
    if writer.writer.isOpened():
        return writer, path
    writer.close()

    # 3. OpenCV WebM/VP8 - slow on some builds, but playable in browsers.
    path = base_path + ".webm"
    writer = _OpenCVWriter(path, fps, size, "VP80")
    if writer.writer.isOpened():
        return writer, path
    writer.close()
    raise AnalysisError("Could not create the annotated video on this machine.")


def _draw_skeleton(frame, xy, vis, min_visibility):
    for a, b in SKELETON:
        if vis[a] >= min_visibility and vis[b] >= min_visibility:
            cv2.line(frame, tuple(np.int32(xy[a])), tuple(np.int32(xy[b])),
                     (255, 176, 32), 3, cv2.LINE_AA)
    for i in range(len(xy)):
        if vis[i] >= min_visibility:
            cv2.circle(frame, tuple(np.int32(xy[i])), 4, (60, 90, 255), -1,
                       cv2.LINE_AA)


def _draw_readout(frame, session_live, athlete_label: str = "Athlete"):
    """Semi-transparent panel with the session's metric values."""
    h, w = frame.shape[:2]
    panel_w = min(360, w - 20)
    lines = [(config.APP_NAME, None)]
    for key, label, unit, dec in OVERLAY_METRICS:
        value = session_live.get(key)
        if value is None:
            continue
        lines.append((f"{label}", f"{value:.{dec}f} {unit}"))
    lines.append((f"{athlete_label} - whole clip", None))

    panel_h = 26 * len(lines) + 14
    overlay = frame.copy()
    cv2.rectangle(overlay, (10, 10), (10 + panel_w, 10 + panel_h),
                  (12, 14, 20), -1)
    cv2.addWeighted(overlay, 0.62, frame, 0.38, 0, frame)

    y = 34
    for label, value in lines:
        if value is None:
            cv2.putText(frame, label, (24, y), cv2.FONT_HERSHEY_SIMPLEX, 0.5,
                        (120, 220, 255), 1, cv2.LINE_AA)
        else:
            cv2.putText(frame, label, (24, y), cv2.FONT_HERSHEY_SIMPLEX, 0.48,
                        (220, 220, 225), 1, cv2.LINE_AA)
            (tw, _), _ = cv2.getTextSize(value, cv2.FONT_HERSHEY_SIMPLEX, 0.48, 1)
            cv2.putText(frame, value, (10 + panel_w - tw - 14, y),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.48, (255, 255, 255), 1,
                        cv2.LINE_AA)
        y += 26


def analyze_video(video_path: str, out_dir: str | None = None,
                  athlete_label: str = "Athlete", progress=None) -> dict:
    """Analyse one clip.

    Returns
    -------
    dict with:
        metrics       cleaned metric dict (None for metrics not measurable)
        details       intermediate values / quality info
        quality       confidence and visibility info
        output_video  path to the annotated clip (or None)
        elapsed_s     analysis time
        warnings      list of coach-facing warnings
    Raises AnalysisError with a coach-friendly message if unusable.
    """
    started = time.time()
    video_path = str(video_path)
    if not os.path.exists(video_path):
        raise AnalysisError("Video file not found: " + video_path)

    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        raise AnalysisError("Could not open this video. Try an mp4 or mov file.")

    src_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    if not (1 <= src_fps <= 240):
        src_fps = 30.0
    src_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)) or 640
    src_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT)) or 480

    # ---- resize to max 720p (keeps uploads/analysis light) ----
    max_h = config.ANALYSIS["max_height"]
    scale = min(1.0, max_h / src_h) if src_h > 0 else 1.0
    width = max(2, int(round(src_w * scale / 2)) * 2)
    height = max(2, int(round(src_h * scale / 2)) * 2)
    fps = src_fps

    stride = max(1, int(config.ANALYSIS["frame_stride"]))
    max_frames = int(config.ANALYSIS["max_frames"])

    pose, api = _make_pose(int(config.ANALYSIS.get("model_complexity", 0)))
    xs, vs, frame_numbers = [], [], []
    frame_idx = 0
    analysed = 0
    truncated = False

    try:
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            if frame_idx >= max_frames * stride:
                truncated = True
                break
            if frame_idx % stride != 0:
                frame_idx += 1
                continue
            if scale != 1.0:
                frame = cv2.resize(frame, (width, height),
                                   interpolation=cv2.INTER_AREA)
            elif frame.shape[1] != width or frame.shape[0] != height:
                frame = cv2.resize(frame, (width, height))
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            timestamp_ms = int(frame_idx / fps * 1000)
            xy, vis = _extract_landmarks(pose, rgb, timestamp_ms, api,
                                         width, height)
            if xy is None:
                xy = np.full((33, 2), np.nan)
                vis = np.zeros(33)
            xs.append(xy)
            vs.append(vis)
            frame_numbers.append(frame_idx)
            analysed += 1
            if progress and analysed % 15 == 0:
                progress(analysed)
            frame_idx += 1
    finally:
        cap.release()
        try:
            pose.close()
        except Exception:
            pass

    if not xs:
        raise AnalysisError("No frames could be read from this video.")

    # Effective sampling rate: with a frame stride, consecutive analysed frames
    # are stride source frames apart. Duration/cadence depend on this.
    eff_fps = fps / stride
    track = PoseTrack(xy=np.stack(xs), vis=np.stack(vs), fps=eff_fps,
                      width=width, height=height, frame_numbers=frame_numbers)

    q = quality(track, min_visibility=config.ANALYSIS["min_visibility"],
                min_ratio=config.ANALYSIS["min_valid_frame_ratio"])

    result = compute_metrics(track, q["near_side"],
                             smooth_window=config.ANALYSIS["smooth_window"],
                             min_visibility=config.ANALYSIS["min_visibility"])
    metrics = clean_metrics(result["metrics"])
    details = result["details"]
    details.update({"quality": q, "fps": round(eff_fps, 2),
                    "source_fps": round(fps, 2),
                    "frame_stride": stride,
                    "width": width, "height": height})

    warnings = []
    missing = [k for k, v in metrics.items() if v is None]
    if missing:
        warnings.append(
            "Could not measure: " + ", ".join(config.METRICS[m]["short"]
                                              for m in missing) +
            ". Usually this means the runner was partly out of frame.")
    if q["confidence"] < 0.8:
        warnings.append("Pose confidence was {:.0f}%. Re-film side-on with the "
                        "whole body visible for steadier numbers.".format(
                            q["confidence"] * 100))
    if truncated:
        warnings.append("Clip is long, so only the first {:.0f} seconds were "
                        "analysed. 5-20 seconds is enough.".format(
                            max_frames * stride / fps))
    if metrics.get("asymmetry_pct") is None:
        warnings.append("Left-right timing asymmetry needs both feet visible; "
                        "keep the camera square to the runner.")

    # ---- annotated video ----
    # Rendered in a second pass over the file: keeping every decoded frame in
    # memory would cost well over a gigabyte for a 20 s 720p clip.
    output_video = None
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
        stem = Path(video_path).stem
        base = os.path.join(out_dir, f"{stem}_annotated")
        out, final_path = _writer_for(base, fps / stride, (width, height))
        render_cap = cv2.VideoCapture(video_path)
        try:
            idx = 0
            i = 0
            while i < len(frame_numbers):
                ok, frame = render_cap.read()
                if not ok:
                    break
                if idx < frame_numbers[i]:
                    idx += 1
                    continue
                if frame.shape[1] != width or frame.shape[0] != height:
                    frame = cv2.resize(frame, (width, height),
                                       interpolation=cv2.INTER_AREA)
                xy, vis = track.xy[i], track.vis[i]
                if np.isfinite(xy).any():
                    _draw_skeleton(frame, xy, vis,
                                   config.ANALYSIS["min_visibility"])
                _draw_readout(frame, metrics, athlete_label)
                out.write(frame)
                i += 1
                idx += 1
        finally:
            render_cap.release()
            out.close()
        output_video = final_path if os.path.exists(final_path) else None

    elapsed = time.time() - started
    return {
        "metrics": metrics,
        "details": details,
        "quality": q,
        "output_video": output_video,
        "elapsed_s": round(elapsed, 1),
        "warnings": warnings,
        "athlete_label": athlete_label,
    }
