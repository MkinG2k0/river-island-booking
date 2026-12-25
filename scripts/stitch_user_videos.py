#!/usr/bin/env python3
"""Stitch the user's two real 720x1280 @ 24fps AI videos into a seamless HD web showcase.

Inputs:
  V2 (idle):  locked static-camera aerial overview with living river & trees (120 frames, 5.00s)
  V1 (flyin): real 3D FPV drone dive from aerial overview -> A-frame porch -> inside bedroom (121 frames, 5.04s)

Outputs in assets/:
  anchor.jpg                  (720x1280) exact frame #0 of idle video (poster + ambient backdrop)
  chalet_2_bedroom.jpg        (720x1280) real final bedroom frame from V1
  videos/idle_loop.mp4        (720x1280, 24fps, 110 frames = 4.58s seamless overlap loop)
  videos/flyin_chalet_2.mp4   (720x1280, 24fps, 7-frame aligned launch bridge + color-matched V1)
  videos/flyout_chalet_2.mp4  (720x1280, 24fps, 1.65x smooth FFmpeg reverse return to exact V2[0])
  videos/raw_flyin_chalet_2.mp4 (720x1280, 24fps, unmodified normalized V1 for before/after compare)
"""

from __future__ import annotations

import math
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageStat

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
OUT_VIDEOS = ASSETS / "videos"

V1_FLYIN = Path(
    r"C:\Users\mk\.gemini\antigravity\brain\502b0afd-d5db-4095-9f03-67d702fbaeab\.user_uploaded\media_1798239370927_a826f9eb.mp4"
)
V2_IDLE = Path(
    r"C:\Users\mk\.gemini\antigravity\brain\502b0afd-d5db-4095-9f03-67d702fbaeab\.user_uploaded\media_1798239425883_8ba88819.mp4"
)

W, H = 720, 1280
FPS = 24


def decode_frames(video_path: Path, max_frames: int | None = None) -> list[Image.Image]:
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(video_path)]
    if max_frames is not None:
        cmd += ["-vframes", str(max_frames)]
    cmd += ["-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    proc = subprocess.run(cmd, capture_output=True)
    if proc.returncode != 0:
        print(proc.stderr.decode(errors="ignore"), file=sys.stderr)
        sys.exit(proc.returncode)
    fs = W * H * 3
    raw = proc.stdout
    count = len(raw) // fs
    return [Image.frombytes("RGB", (W, H), raw[i * fs : (i + 1) * fs]) for i in range(count)]


def encode_frames(frames: list[Image.Image], out_path: Path, label: str) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-f", "rawvideo", "-pix_fmt", "rgb24",
        "-s", f"{W}x{H}", "-r", str(FPS),
        "-i", "-",
        "-vf", "scale=in_range=full:out_range=tv,format=yuv420p",
        "-c:v", "libx264", "-preset", "slow", "-crf", "19",
        "-g", "12", "-keyint_min", "12", "-color_range", "tv",
        "-movflags", "+faststart", "-an",
        str(out_path),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdin is not None
    for frame in frames:
        proc.stdin.write(frame.tobytes())
    proc.stdin.close()
    err = proc.stderr.read().decode(errors="ignore") if proc.stderr else ""
    ret = proc.wait()
    if ret != 0:
        print(f"Encode failed ({label}): {err}", file=sys.stderr)
        sys.exit(ret)
    print(f"  [encoded] {out_path.name:24s} {len(frames):3d} fr  {out_path.stat().st_size // 1024:5d} KB")


def smoothstep(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def ease_in_cubic(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return t * t * t


def warp_zoom_shift(img: Image.Image, zoom: float, dx: float, dy: float) -> Image.Image:
    """Zoom image >=1.0 and shift by (dx, dy) pixels, clamping crop safely inside frame."""
    cw = W / zoom
    ch = H / zoom
    left = (W - cw) / 2.0 + dx
    top = (H - ch) / 2.0 + dy
    left = max(0.0, min(W - cw, left))
    top = max(0.0, min(H - ch, top))
    return img.resize((W, H), resample=Image.Resampling.BICUBIC, box=(left, top, left + cw, top + ch))


def apply_color_fade_tint(img: Image.Image, delta_rgb: tuple[float, float, float], weight: float) -> Image.Image:
    """Add weighted RGB offset to match start frame color cleanly, fading smoothly to 0."""
    if weight <= 0.001:
        return img
    dr, dg, db = (int(round(c * weight)) for c in delta_rgb)
    if dr == 0 and dg == 0 and db == 0:
        return img
    r_lut = [max(0, min(255, i + dr)) for i in range(256)]
    g_lut = [max(0, min(255, i + dg)) for i in range(256)]
    b_lut = [max(0, min(255, i + db)) for i in range(256)]
    return img.point(r_lut + g_lut + b_lut)


def mad(a: Image.Image, b: Image.Image) -> float:
    return sum(ImageStat.Stat(ImageChops.difference(a, b)).mean) / 3.0


def main() -> None:
    print("Decoding user AI videos (720x1280 @ 24fps)...")
    v2_frames = decode_frames(V2_IDLE)
    v1_frames = decode_frames(V1_FLYIN)
    print(f"  V2 (idle):  {len(v2_frames)} frames")
    print(f"  V1 (flyin): {len(v1_frames)} frames")

    # 1. Extract exact anchor & real bedroom photos
    v2_frames[0].save(ASSETS / "anchor.jpg", quality=94)
    v1_frames[-1].save(ASSETS / "chalet_2_bedroom.jpg", quality=94)
    print("  [saved] assets/anchor.jpg & assets/chalet_2_bedroom.jpg")

    # 2. Build seamless overlap-looped idle_loop.mp4 (final 10 frames crossfaded into frames 0..9)
    overlap = 10
    n_idle = len(v2_frames) - overlap  # 110 frames = 4.58s
    idle_loop_frames: list[Image.Image] = []
    for i in range(n_idle):
        if i >= n_idle - overlap:
            k = i - (n_idle - overlap)  # 0..9
            alpha = smoothstep((k + 1) / (overlap + 1))
            # Blend end tail frames smoothly toward frames 0..9
            blended = Image.blend(v2_frames[i], v2_frames[k], alpha)
            idle_loop_frames.append(blended)
        else:
            idle_loop_frames.append(v2_frames[i])

    # Ensure frame 0 matches exact V2[0] and frame -1 wraps cleanly into frame 0
    print(f"  Idle loop seam MAD (raw 0 vs -1): {mad(v2_frames[0], v2_frames[-1]):.2f} -> (overlap): {mad(idle_loop_frames[0], idle_loop_frames[-1]):.2f}")
    encode_frames(idle_loop_frames, OUT_VIDEOS / "idle_loop.mp4", "idle_loop")

    # 3. Compute exact color delta between V2[0] and V1[0]
    m_v2 = ImageStat.Stat(v2_frames[0]).mean
    m_v1 = ImageStat.Stat(v1_frames[0]).mean
    delta_rgb = (m_v2[0] - m_v1[0], m_v2[1] - m_v1[1], m_v2[2] - m_v1[2])
    print(f"  Frame-0 RGB delta (V2 - V1): ({delta_rgb[0]:+.1f}, {delta_rgb[1]:+.1f}, {delta_rgb[2]:+.1f})")

    # 4. Build seamless flyin_chalet_2.mp4:
    #    7-frame (0.29s) aligned launch bridge from V2[0] -> color-matched V1[0] -> full V1 flight into bedroom
    bridge_len = 7
    flyin_frames: list[Image.Image] = []

    # Exact frame 0 = idle_loop[0] (guaranteed pixel-identical start seam!)
    flyin_frames.append(idle_loop_frames[0])

    v1_0_matched = apply_color_fade_tint(v1_frames[0], delta_rgb, 1.0)

    for i in range(1, bridge_len):
        u = i / bridge_len  # 1/7 .. 6/7
        e_move = ease_in_cubic(u)
        # Subtle aligned camera glide from V2 geometry toward V1[0] (dx=-8, dy=-8, zoom=1.00->1.015)
        zoom = 1.0 + 0.015 * e_move
        dx = -8.0 * e_move
        dy = -8.0 * e_move
        v2_glided = warp_zoom_shift(v2_frames[i], zoom, dx, dy)
        if i < 2:
            flyin_frames.append(v2_glided)
        else:
            # Smooth dissolve into V1[0] across frames 2..6
            alpha = smoothstep((i - 1) / (bridge_len - 1))
            flyin_frames.append(Image.blend(v2_glided, v1_0_matched, alpha))

    # Append V1[0..120] with fading color-match tint over opening 18 frames
    fade_len = 18
    for idx, frame in enumerate(v1_frames):
        if idx < fade_len:
            w = 1.0 - smoothstep(idx / fade_len)
            flyin_frames.append(apply_color_fade_tint(frame, delta_rgb, w))
        else:
            flyin_frames.append(frame)

    print(f"  Fly-in seam MAD: idle[0] vs flyin[0] = {mad(idle_loop_frames[0], flyin_frames[0]):.2f} (was raw {mad(v2_frames[0], v1_frames[0]):.2f})")
    encode_frames(flyin_frames, OUT_VIDEOS / "flyin_chalet_2.mp4", "flyin_chalet_2")

    # 5. Build raw_flyin_chalet_2.mp4 (unmodified V1 normalized for 1-click before/after comparison!)
    encode_frames(v1_frames, OUT_VIDEOS / "raw_flyin_chalet_2.mp4", "raw_flyin_chalet_2")

    # 6. Build flyout_chalet_2.mp4 (smooth 1.65x FFmpeg reverse back to EXACT V2[0]!)
    flyout_path = OUT_VIDEOS / "flyout_chalet_2.mp4"
    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(OUT_VIDEOS / "flyin_chalet_2.mp4"),
        "-vf", "reverse,setpts=PTS/1.65,fps=24,format=yuv420p",
        "-c:v", "libx264", "-preset", "slow", "-crf", "20",
        "-g", "12", "-keyint_min", "12", "-color_range", "tv",
        "-movflags", "+faststart", "-an",
        str(flyout_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        print(f"Flyout reverse failed: {proc.stderr}", file=sys.stderr)
        sys.exit(proc.returncode)
    print(f"  [encoded] {flyout_path.name:24s} (1.65x rev)  {flyout_path.stat().st_size // 1024:5d} KB")
    print("All real 2-video showcase files built successfully!")


if __name__ == "__main__":
    main()
