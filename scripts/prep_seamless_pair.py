#!/usr/bin/env python3
"""Prepare a pair of REAL AI-generated videos (idle.mp4 + flyin.mp4) for seamless web transitions.

Solves the 4 real-world problems when stitching two separate AI videos (Kling / Veo / Runway / Luma / Gemini Omni):
  1. Start-frame drift: extracts exact frame #0 FROM your already-generated idle.mp4
     so Video 2 starts from the exact pixels, crop, sharpness, and gamma of Video 1.
  2. Aspect-ratio mismatch: crops/scales your house facade photo to exact WxH of idle.mp4
     so First Frame and Last Frame match 1:1 (zero warping or zoom-snap).
  3. Exposure/brightness pop: measures luminance & contrast between flyin[0] and idle[0]
     and auto-applies an FFmpeg eq() correction if they drifted.
  4. Playback stalls & unnatural reverse: normalizes both to identical H.264 yuv420p TV range,
     30fps, GOP=15 (-g 15), +faststart, extracts end_from_flyin.png, and builds a smooth
     1.45x accelerated FFmpeg reverse flyout clip (never JS playbackRate = -1!).

Usage:
  # Step A — BEFORE generating Video 2 (flyin.mp4):
  python scripts/prep_seamless_pair.py extract-frames ^
      --idle my_idle.mp4 ^
      --house-photo assets/chalet_2_front.jpg ^
      --out-dir scripts/_pair_frames

  # Step B — AFTER generating Video 2 (flyin.mp4) from those exact frames:
  python scripts/prep_seamless_pair.py prepare ^
      --idle my_idle.mp4 ^
      --flyin my_flyin.mp4 ^
      --target chalet_2
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageStat

ROOT = Path(__file__).resolve().parent.parent
OUT_VIDEOS = ROOT / "assets" / "videos"


def probe_video(path: Path) -> dict:
    cmd = [
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height,r_frame_rate,duration,nb_frames",
        "-of", "json", str(path),
    ]
    out = subprocess.check_output(cmd, text=True)
    return json.loads(out)["streams"][0]


def run_ffmpeg(cmd: list[str], label: str) -> None:
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        print(f"FFmpeg error ({label}):\n{proc.stderr}", file=sys.stderr)
        sys.exit(proc.returncode)


def extract_frame_png(video: Path, frame_expr: str, out_png: Path) -> None:
    out_png.parent.mkdir(parents=True, exist_ok=True)
    if frame_expr == "last":
        cmd = [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-sseof", "-0.15", "-i", str(video),
            "-update", "1", "-q:v", "1", str(out_png),
        ]
    else:
        cmd = [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(video),
            "-vf", f"select=eq(n\\,{frame_expr})",
            "-vframes", "1", str(out_png),
        ]
    run_ffmpeg(cmd, f"extract {out_png.name}")


def fit_photo_exact(photo_path: Path, width: int, height: int, out_png: Path) -> None:
    im = Image.open(photo_path).convert("RGB")
    sw, sh = im.size
    target_ratio = width / height
    src_ratio = sw / sh
    if src_ratio > target_ratio:
        crop_w = int(round(sh * target_ratio))
        left = (sw - crop_w) // 2
        box = (left, 0, left + crop_w, sh)
    else:
        crop_h = int(round(sw / target_ratio))
        top = (sh - crop_h) // 2
        box = (0, top, sw, top + crop_h)
    fitted = im.resize((width, height), resample=Image.Resampling.LANCZOS, box=box)
    out_png.parent.mkdir(parents=True, exist_ok=True)
    fitted.save(out_png)


def cmd_extract_frames(args: argparse.Namespace) -> None:
    if not args.idle.exists():
        print(f"Missing idle video: {args.idle}", file=sys.stderr)
        sys.exit(1)
    if not args.house_photo.exists():
        print(f"Missing house photo: {args.house_photo}", file=sys.stderr)
        sys.exit(1)

    meta = probe_video(args.idle)
    w, h = int(meta["width"]), int(meta["height"])
    anchor_png = args.out_dir / "anchor_from_idle.png"
    endframe_png = args.out_dir / "endframe_9x16.png"

    extract_frame_png(args.idle, "0", anchor_png)
    fit_photo_exact(args.house_photo, w, h, endframe_png)

    print(f"OK! Video resolution: {w}x{h}")
    print(f"  First Frame (use for Video 2): {anchor_png}")
    print(f"  Last Frame  (use for Video 2): {endframe_png}")
    print("Tip: Feed BOTH exact PNGs into Kling / Veo / Runway / Luma / Gemini Omni.")


def compute_exposure_eq(ref_img: Image.Image, target_img: Image.Image) -> tuple[str, float, float]:
    """Compare mean/std luminance and return a gentle FFmpeg eq filter string if drifted."""
    ref_l = ref_img.convert("L")
    tgt_l = target_img.convert("L")
    rm, rs = ImageStat.Stat(ref_l).mean[0], max(1.0, ImageStat.Stat(ref_l).stddev[0])
    tm, ts = ImageStat.Stat(tgt_l).mean[0], max(1.0, ImageStat.Stat(tgt_l).stddev[0])

    contrast = max(0.88, min(1.12, rs / ts))
    brightness = max(-0.08, min(0.08, (rm - tm) / 255.0))
    if abs(contrast - 1.0) < 0.015 and abs(brightness) < 0.01:
        return "", brightness, contrast
    return f"eq=brightness={brightness:.4f}:contrast={contrast:.4f},", brightness, contrast


def cmd_prepare(args: argparse.Namespace) -> None:
    for p in (args.idle, args.flyin):
        if not p.exists():
            print(f"Missing input video: {p}", file=sys.stderr)
            sys.exit(1)

    tmp = ROOT / "scripts" / "_pair_tmp"
    tmp.mkdir(parents=True, exist_ok=True)
    OUT_VIDEOS.mkdir(parents=True, exist_ok=True)

    meta = probe_video(args.idle)
    w, h = args.width or int(meta["width"]), args.height or int(meta["height"])
    fps = args.fps

    idle_f0 = tmp / "idle_0.png"
    fly_f0 = tmp / "fly_0.png"
    extract_frame_png(args.idle, "0", idle_f0)
    extract_frame_png(args.flyin, "0", fly_f0)

    ref_im = Image.open(idle_f0).convert("RGB").resize((w, h), Image.Resampling.LANCZOS)
    fly_im = Image.open(fly_f0).convert("RGB").resize((w, h), Image.Resampling.LANCZOS)
    eq_filter, bri, con = compute_exposure_eq(ref_im, fly_im)
    if eq_filter:
        print(f"Detected exposure drift -> applying eq(brightness={bri:+.3f}, contrast={con:.3f})")
    else:
        print("Exposure already matches closely (no eq shift needed).")

    def encode(src: Path, dst: Path, extra_vf: str = "", label: str = "") -> None:
        vf = (
            f"scale={w}:{h}:force_original_aspect_ratio=increase,"
            f"crop={w}:{h},"
            f"{extra_vf}"
            f"fps={fps},scale=in_range=full:out_range=tv,format=yuv420p"
        )
        run_ffmpeg([
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(src),
            "-vf", vf,
            "-c:v", "libx264", "-preset", "slow", "-crf", "20",
            "-g", "15", "-keyint_min", "15", "-color_range", "tv",
            "-movflags", "+faststart", "-an",
            str(dst),
        ], label or dst.name)
        print(f"  [saved] {dst} ({dst.stat().st_size // 1024} KB)")

    idle_out = OUT_VIDEOS / "idle_loop.mp4"
    flyin_out = OUT_VIDEOS / f"flyin_{args.target}.mp4"
    flyout_out = OUT_VIDEOS / f"flyout_{args.target}.mp4"
    end_png = tmp / f"end_from_{args.target}.png"

    print(f"Normalizing pair to {w}x{h} @ {fps}fps (GOP=15, yuv420p TV, +faststart)...")
    encode(args.idle, idle_out, label="idle_loop")
    encode(args.flyin, flyin_out, extra_vf=eq_filter, label="flyin")

    extract_frame_png(flyin_out, "last", end_png)
    print(f"  [frame] Extracted last frame for optional house_idle loop: {end_png}")

    if not args.no_flyout:
        print(f"Generating smooth {args.flyout_speed:.2f}x reverse flyout clip...")
        rev_vf = f"reverse,setpts=PTS/{args.flyout_speed:.3f},"
        encode(flyin_out, flyout_out, extra_vf=rev_vf, label="flyout")

    print("Done! Reload the site in your browser to test the seamless pair.")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Extract matched keyframes & normalize a pair of real AI videos for seamless transitions."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_ext = sub.add_parser("extract-frames", help="Extract frame 0 from idle.mp4 + crop house photo to exact size")
    p_ext.add_argument("--idle", type=Path, required=True, help="Path to your generated idle.mp4")
    p_ext.add_argument("--house-photo", type=Path, required=True, help="Path to real house facade photo")
    p_ext.add_argument("--out-dir", type=Path, default=ROOT / "scripts" / "_pair_frames")
    p_ext.set_defaults(func=cmd_extract_frames)

    p_prep = sub.add_parser("prepare", help="Normalize idle.mp4 + flyin.mp4, match exposure & build flyout")
    p_prep.add_argument("--idle", type=Path, required=True)
    p_prep.add_argument("--flyin", type=Path, required=True)
    p_prep.add_argument("--target", default="chalet_2", help="Property ID (default: chalet_2)")
    p_prep.add_argument("--width", type=int, default=0, help="Override width (default: keep idle width)")
    p_prep.add_argument("--height", type=int, default=0, help="Override height (default: keep idle height)")
    p_prep.add_argument("--fps", type=int, default=30)
    p_prep.add_argument("--flyout-speed", type=float, default=1.45)
    p_prep.add_argument("--no-flyout", action="store_true", help="Skip generating reverse flyout clip")
    p_prep.set_defaults(func=cmd_prepare)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
