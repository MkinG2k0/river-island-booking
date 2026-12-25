#!/usr/bin/env python3
"""Production AI video generator & normalizer for River Island Resort using Gemini Omni 1.2 Flash.

Usage:
  1) Install SDK:   pip install -U google-genai pillow
  2) Set API key:   export GEMINI_API_KEY="your-key"   (PowerShell: $env:GEMINI_API_KEY="...")
  3) Generate all:  python scripts/generate_ai_videos_gemini.py --mode generate --resolution 720p
  4) Or normalize existing AI clips you created in Veo / Kling / Runway / Gemini:
                    python scripts/generate_ai_videos_gemini.py --mode normalize --input-dir ./my_ai_clips

Key technique for SEAMLESS AI video transitions:
  - Always use the EXACT same anchor image (assets/anchor.jpg) as:
      * first_frame AND last_frame for idle_loop.mp4 (perfect loop, zero camera drift)
      * first_frame for every flyin_<id>.mp4 (pixel-matched entry frame!)
  - Prompt every fly-in clip to stay STILL for the first ~0.3s before diving in.
  - Normalize all clips to identical resolution, 30fps, GOP=15 (-g 15), yuv420p, +faststart,
    and optionally match frame-0 color/exposure to anchor.jpg so crossfades never "pop".
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ANCHOR_IMAGE = ROOT / "assets" / "anchor.jpg"
OUT_DIR = ROOT / "assets" / "videos"
MODEL_NAME = "gemini-omni-1.2-flash"

PROPERTIES = [
    {
        "id": "chalet_1",
        "title": "Шале №1 · У Моста",
        "cx": 192,
        "cy": 717,
        "zoom": 2.55,
        "prompt_detail": (
            "the bottom-most wooden chalet with the brown pitched roof beside the lower "
            "curved wooden footbridge and green lawn"
        ),
    },
    {
        "id": "chalet_2",
        "title": "Шале №2 · Сердце Полуострова",
        "cx": 224,
        "cy": 568,
        "zoom": 2.65,
        "prompt_detail": (
            "the middle wooden chalet with the brown pitched roof, skylights, and outdoor "
            "dining terrace overlooking the calm central canal"
        ),
    },
    {
        "id": "chalet_3",
        "title": "Шале №3 · Тихая Заводь",
        "cx": 232,
        "cy": 429,
        "zoom": 2.65,
        "prompt_detail": (
            "the upper wooden chalet with the brown pitched roof near the northern arched "
            "wooden bridge and quiet pine trees"
        ),
    },
    {
        "id": "pavilion",
        "title": "Островной Павильон и Беседки",
        "cx": 419,
        "cy": 356,
        "zoom": 2.35,
        "prompt_detail": (
            "the large wooden stage pavilion with the brown roof at the north end of the "
            "manicured green island surrounded by five small gazebos"
        ),
    },
]

IDLE_PROMPT = (
    "Use this image as both the starting frame and the final frame for a seamless loop. "
    "Locked-off static aerial drone camera on a tripod in the sky: ZERO camera movement, "
    "zero pan, zero zoom, zero tilt. Only natural environment motion moves subtly: "
    "the turquoise mountain river on the left flows steadily downward with white rapids, "
    "gentle ripples shimmer across the calm emerald canal in the center, and lush green "
    "tree canopies sway slightly in a soft breeze. Buildings, roofs, bridges, and stone "
    "pathways stay completely rigid and unchanged. Single continuous unbroken shot, "
    "no cuts, photorealistic daylight, no people appearing out of nowhere."
)


def make_flyin_prompt(detail: str) -> str:
    return (
        "Use this image as the starting frame. In a single continuous unbroken shot with "
        "no cuts: for the first 0.3 seconds keep the aerial camera completely still as "
        "the left river flows and trees sway gently. Then perform a silky-smooth, steady "
        "cinema drone push-in and slight gimbal tilt diving directly toward "
        f"{detail}. Keep the water flowing naturally throughout the entire flight. "
        "Finish centered gracefully on the chalet roof and outdoor terrace in a stable "
        "hover. Photorealistic matching daylight, exact same color grading and architecture, "
        "no sudden lighting shifts, no extra text or logos."
    )


def make_closeup_crop(anchor_path: Path, cx: int, cy: int, zoom: float, out_path: Path) -> Path:
    from PIL import Image

    im = Image.open(anchor_path).convert("RGB")
    w, h = im.size
    cw, ch = w / zoom, h / zoom
    left = max(0.0, min(w - cw, cx - cw / 2.0))
    top = max(0.0, min(h - ch, cy - ch / 2.0))
    crop = im.resize((w, h), resample=Image.Resampling.LANCZOS, box=(left, top, left + cw, top + ch))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    crop.save(out_path, quality=95)
    return out_path


def normalize_clip(src: Path, dst: Path, width: int = 576, height: int = 1024, fps: int = 30) -> None:
    """Normalize any AI-generated MP4 for instant, zero-flash double-buffered browser playback."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    vf = (
        f"scale={width}:{height}:force_original_aspect_ratio=increase,"
        f"crop={width}:{height},"
        f"fps={fps},"
        f"format=yuv420p"
    )
    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(src),
        "-vf", vf,
        "-c:v", "libx264", "-preset", "slow", "-crf", "20",
        "-g", "15", "-keyint_min", "15",
        "-movflags", "+faststart", "-an",
        str(dst),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"FFmpeg normalize failed for {src}: {proc.stderr}")
    print(f"  [normalized] {dst.name} ({dst.stat().st_size // 1024} KB)")


def generate_with_gemini(resolution: str, aspect_ratio: str, duration_flyin: int) -> None:
    api_key = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
    if not api_key:
        print("Error: GEMINI_API_KEY is not set in environment.", file=sys.stderr)
        sys.exit(1)

    try:
        from google import genai
    except ImportError:
        print("Error: Install SDK first: pip install -U google-genai pillow", file=sys.stderr)
        sys.exit(1)

    client = genai.Client(api_key=api_key)
    raw_dir = ROOT / "scripts" / "_ai_raw"
    crop_dir = ROOT / "scripts" / "_ai_crops"
    raw_dir.mkdir(parents=True, exist_ok=True)

    print(f"Uploading anchor image {ANCHOR_IMAGE}...")
    anchor_file = client.files.upload(file=str(ANCHOR_IMAGE))
    while getattr(anchor_file.state, "name", "") == "PROCESSING":
        time.sleep(2)
        anchor_file = client.files.get(name=anchor_file.name)

    def run_video_job(prompt: str, first_file, last_file, duration: int, out_raw: Path) -> None:
        inputs = [{"type": "image", "uri": first_file.uri, "mime_type": first_file.mime_type}]
        if last_file is not None:
            inputs.append({"type": "image", "uri": last_file.uri, "mime_type": last_file.mime_type})
        inputs.append({"type": "text", "text": prompt})

        interaction = client.interactions.create(
            model=MODEL_NAME,
            input=inputs,
            generation_config={
                "video_config": {
                    "aspect_ratio": aspect_ratio,
                    "resolution": resolution,
                    "duration": duration,
                }
            },
        )
        video_bytes = interaction.output_video
        if not video_bytes:
            raise RuntimeError(f"Empty video output for {out_raw.name}")
        out_raw.write_bytes(video_bytes)
        print(f"  [generated] {out_raw.name}")

    # 1. Static camera seamless idle loop (first_frame == last_frame == anchor.jpg)
    idle_raw = raw_dir / "idle_loop.mp4"
    print("Generating seamless idle_loop.mp4...")
    run_video_job(IDLE_PROMPT, anchor_file, anchor_file, 6, idle_raw)
    normalize_clip(idle_raw, OUT_DIR / "idle_loop.mp4")

    # 2. Per-house fly-in & close-up idle loop
    for prop in PROPERTIES:
        zid = prop["id"]
        crop_path = make_closeup_crop(ANCHOR_IMAGE, prop["cx"], prop["cy"], prop["zoom"], crop_dir / f"{zid}.jpg")
        crop_file = client.files.upload(file=str(crop_path))
        while getattr(crop_file.state, "name", "") == "PROCESSING":
            time.sleep(2)
            crop_file = client.files.get(name=crop_file.name)

        flyin_raw = raw_dir / f"flyin_{zid}.mp4"
        print(f"Generating flyin_{zid}.mp4 (anchor -> {zid} close-up)...")
        run_video_job(make_flyin_prompt(prop["prompt_detail"]), anchor_file, crop_file, duration_flyin, flyin_raw)
        normalize_clip(flyin_raw, OUT_DIR / f"flyin_{zid}.mp4")

        house_idle_raw = raw_dir / f"house_idle_{zid}.mp4"
        print(f"Generating house_idle_{zid}.mp4 (seamless close-up loop)...")
        run_video_job(IDLE_PROMPT, crop_file, crop_file, 4, house_idle_raw)
        normalize_clip(house_idle_raw, OUT_DIR / f"house_idle_{zid}.mp4")

        # Note: Fly-out is recommended as forward-moving fly-out (crop -> anchor) for photoreal water
        flyout_raw = raw_dir / f"flyout_{zid}.mp4"
        flyout_prompt = (
            "Use the first image as the starting frame and the second image as the final frame. "
            "In a single continuous shot, the aerial drone pulls smoothly up and backward from "
            f"{prop['prompt_detail']} back to the full overview framing. Keep the river water "
            "flowing steadily downward naturally throughout."
        )
        print(f"Generating flyout_{zid}.mp4 ({zid} -> anchor)...")
        run_video_job(flyout_prompt, crop_file, anchor_file, 3, flyout_raw)
        normalize_clip(flyout_raw, OUT_DIR / f"flyout_{zid}.mp4")

    print("All AI videos generated and normalized into assets/videos/!")


def normalize_directory(input_dir: Path, width: int, height: int, fps: int) -> None:
    if not input_dir.exists():
        print(f"Input directory not found: {input_dir}", file=sys.stderr)
        sys.exit(1)
    mp4s = sorted(input_dir.glob("*.mp4"))
    if not mp4s:
        print(f"No .mp4 files found in {input_dir}", file=sys.stderr)
        sys.exit(1)
    print(f"Normalizing {len(mp4s)} clip(s) from {input_dir} -> {OUT_DIR}...")
    for src in mp4s:
        normalize_clip(src, OUT_DIR / src.name, width=width, height=height, fps=fps)


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate or normalize AI videos for River Island Resort")
    parser.add_argument("--mode", choices=["generate", "normalize"], default="normalize")
    parser.add_argument("--input-dir", type=Path, default=ROOT / "scripts" / "_ai_raw")
    parser.add_argument("--resolution", choices=["360p", "720p", "1080p"], default="720p")
    parser.add_argument("--aspect-ratio", choices=["9:16", "16:9"], default="9:16")
    parser.add_argument("--duration", type=int, default=4, help="Fly-in duration in seconds (3..10)")
    parser.add_argument("--width", type=int, default=576)
    parser.add_argument("--height", type=int, default=1024)
    parser.add_argument("--fps", type=int, default=30)
    args = parser.parse_args()

    if args.mode == "generate":
        generate_with_gemini(args.resolution, args.aspect_ratio, max(3, min(10, args.duration)))
    else:
        normalize_directory(args.input_dir, args.width, args.height, args.fps)


if __name__ == "__main__":
    main()
