"""
Standalone gait analysis - build/test stage 1 of 1:159 Elite without the API.

Usage:
    python -m analysis.cli data/sample.mp4
    python -m analysis.cli data/sample.mp4 --out data/outputs
    python -m analysis.cli data/sample.mp4 --json result.json

Prints the metrics, the coach-facing summary and the annotated video path.
"""

from __future__ import annotations

import argparse
import json
import os
import sys

# Allow running as `python analysis/cli.py` as well as `python -m analysis.cli`.
if __package__ in (None, ""):
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    from analysis import config
    from analysis.metrics import AnalysisError
    from analysis.pipeline import analyze_video
else:
    from . import config
    from .metrics import AnalysisError
    from .pipeline import analyze_video


def main() -> int:
    parser = argparse.ArgumentParser(description="Analyse one running clip.")
    parser.add_argument("video", help="path to an mp4/mov side-view clip")
    parser.add_argument("--out", default=os.path.join("data", "outputs"),
                        help="folder for the annotated video")
    parser.add_argument("--json", default=None,
                        help="also write the full result to this JSON file")
    parser.add_argument("--no-video", action="store_true",
                        help="skip writing the annotated video (faster)")
    args = parser.parse_args()

    try:
        result = analyze_video(args.video,
                               out_dir=None if args.no_video else args.out,
                               progress=lambda n: print(f"  ...{n} frames",
                                                        end="\r"))
    except AnalysisError as exc:
        print("\nAnalysis failed:", exc.message)
        print("\nHow to re-film:")
        for tip in config.REFILM_TIPS:
            print("  -", tip)
        return 2

    print("\n" + "=" * 62)
    print(f"{config.APP_NAME} - analysis result")
    print("=" * 62)
    for key in config.METRIC_ORDER:
        spec = config.METRICS[key]
        value = result["metrics"].get(key)
        shown = "not measured" if value is None else f"{value:.{spec['decimals']}f}"
        print(f"  {spec['label']:<48} {shown:>10} {spec['unit']}")

    details = result["details"]
    print("\n  quality: confidence {:.0%}, {} of {} frames usable, "
          "near side {}, running {}".format(
              result["quality"]["confidence"], details.get("frames_analyzed"),
              result["quality"]["n_frames"], details.get("near_side"),
              details.get("running_direction")))
    print(f"  analysis time: {result['elapsed_s']} s")

    if result["warnings"]:
        print("\n  Warnings:")
        for warning in result["warnings"]:
            print("   -", warning)

    if result["output_video"]:
        print("\n  Annotated video:", result["output_video"])
    print("=" * 62)

    if args.json:
        with open(args.json, "w", encoding="utf-8") as fh:
            json.dump(result, fh, indent=2)
        print("  JSON written to", args.json)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
