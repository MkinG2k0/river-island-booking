#!/usr/bin/env python3
"""Generate seamless static-camera ambient & fly-in/fly-out demo videos from anchor.jpg.

Pure Python 3.13 + Pillow + FFmpeg (no numpy/cv2 required).
Outputs 13 H.264 yuv420p faststart MP4 files into assets/videos/:
  - idle_loop.mp4        (6.0s, 30fps, exact seamless loop, static camera)
  - flyin_<id>.mp4       (2.2s, 30fps, holds zoom=1.0 for 5 frames, eases into target)
  - house_idle_<id>.mp4  (4.0s, 30fps, exact target framing, seamless loop)
  - flyout_<id>.mp4      (1.6s, 30fps, pulls back to zoom=1.0, water flows forward)
"""

from __future__ import annotations

import math
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ANCHOR_PATH = ROOT / "assets" / "anchor.jpg"
OUT_DIR = ROOT / "assets" / "videos"
TMP_DIR = ROOT / "scripts" / "_tmp"

W, H = 576, 1024
FPS = 30
IDLE_FRAMES = 180   # 6.0s exact periodic loop
FLYIN_FRAMES = 66   # 2.2s
HOUSE_FRAMES = 120  # 4.0s
FLYOUT_FRAMES = 48  # 1.6s

# Exact measured centers on 576x1024 anchor.jpg
ZONES = [
    {"id": "chalet_1", "cx": 192.0, "cy": 717.0, "zoom": 2.55},
    {"id": "chalet_2", "cx": 224.0, "cy": 568.0, "zoom": 2.65},
    {"id": "chalet_3", "cx": 232.0, "cy": 429.0, "zoom": 2.65},
    {"id": "pavilion", "cx": 419.0, "cy": 356.0, "zoom": 2.35},
]

# Exclusion rectangles (x0, y0, x1, y1) for structures that MUST remain 100% frozen
FROZEN_RECTS = [
    (138, 650, 260, 778),  # chalet_1 + terrace
    (168, 520, 286, 616),  # chalet_2 + terrace
    (178, 376, 290, 484),  # chalet_3 + terrace
    (355, 315, 484, 396),  # pavilion stage
    (342, 392, 394, 448),  # gazebo north
    (348, 474, 404, 524),  # gazebo mid
    (350, 595, 408, 654),  # gazebo south
    (496, 560, 558, 658),  # right-side gazebos
    (255, 725, 392, 795),  # south wooden bridge
    (270, 326, 354, 372),  # north wooden bridge
    (500, 442, 576, 496),  # east bridge
    (18, 0, 88, 38),       # far top cabin
]


def is_in_frozen_rect(x: int, y: int) -> bool:
    for x0, y0, x1, y1 in FROZEN_RECTS:
        if x0 <= x <= x1 and y0 <= y <= y1:
            return True
    return False


def left_river_boundary_x(y: int) -> int:
    """Approximate right edge of the left turbulent river channel."""
    t = y / H
    if t < 0.10:
        return 100
    if t < 0.30:
        return int(100 + (t - 0.10) / 0.20 * 50)
    if t < 0.55:
        return int(150 - (t - 0.30) / 0.25 * 35)
    if t < 0.78:
        return int(115 - (t - 0.55) / 0.23 * 45)
    return 65


def build_masks(anchor: Image.Image) -> tuple[Path, Path, Path, Path]:
    """Create feathered grayscale masks for river, calm canal, foliage, and combined motion."""
    TMP_DIR.mkdir(parents=True, exist_ok=True)
    px = anchor.load()

    river_img = Image.new("L", (W, H), 0)
    canal_img = Image.new("L", (W, H), 0)
    foliage_img = Image.new("L", (W, H), 0)

    rp = river_img.load()
    cp = canal_img.load()
    fp = foliage_img.load()

    for y in range(H):
        rb = left_river_boundary_x(y)
        for x in range(W):
            if is_in_frozen_rect(x, y):
                continue
            r, g, b = px[x, y]

            # Left turbulent river: bluish-teal water + white foam rapids inside left channel
            if x < rb:
                is_green = g > r + 14 and g > b + 18
                is_bright_wall = r > 175 and g > 175 and b > 170 and x > rb - 22
                is_water_tone = (b >= r - 4 and g >= r + 4 and g < 165) or (
                    abs(g - b) < 28 and g > r + 6 and r < 125
                )
                is_foam = (
                    r > 135 and g > 145 and b > 145 and b >= r - 6 and x < rb - 16
                )
                if not is_green and not is_bright_wall and (is_water_tone or is_foam):
                    rp[x, y] = 255
                    continue

            # Central / lower calm canal water
            if (x > 95 and y > 40) or y > 780:
                is_canal = (
                    (b > r + 2 and g > r + 10 and r < 122 and g < 165 and b < 160)
                    or (abs(g - b) < 26 and g > r + 12 and r < 110 and g < 145)
                )
                is_roof = r > g + 16 and r > b + 16
                if is_canal and not is_roof:
                    cp[x, y] = 255
                    continue

            # Lush foliage (gentle wind sway), excluding pale concrete paths
            if g > r + 12 and g > b + 16 and g < 190 and r < 155:
                fp[x, y] = 255

    # Feather masks for seamless edges
    river_blur = river_img.filter(ImageFilter.GaussianBlur(radius=3.5))
    canal_blur = canal_img.filter(ImageFilter.GaussianBlur(radius=3.0))
    foliage_blur = foliage_img.filter(ImageFilter.GaussianBlur(radius=2.5))

    # Hard zero-out inside inner core of frozen rects (with slight inset for clean halo-free roofs)
    def zero_frozen(mask: Image.Image) -> Image.Image:
        draw = ImageDraw.Draw(mask)
        for x0, y0, x1, y1 in FROZEN_RECTS:
            draw.rectangle((x0 + 2, y0 + 2, x1 - 2, y1 - 2), fill=0)
        return mask

    river_blur = zero_frozen(river_blur)
    canal_blur = zero_frozen(canal_blur)
    foliage_blur = zero_frozen(foliage_blur)

    river_path = TMP_DIR / "mask_river.png"
    canal_path = TMP_DIR / "mask_canal.png"
    foliage_path = TMP_DIR / "mask_foliage.png"
    combined_path = TMP_DIR / "mask_combined.png"

    river_blur.save(river_path)
    canal_blur.save(canal_path)
    foliage_blur.save(foliage_path)

    # Create combined strength debug visualization
    comb = Image.new("L", (W, H), 0)
    r_p, c_p, f_p, o_p = river_blur.load(), canal_blur.load(), foliage_blur.load(), comb.load()
    for y in range(H):
        for x in range(W):
            o_p[x, y] = min(255, max(r_p[x, y], c_p[x, y], f_p[x, y]))
    comb.save(combined_path)

    print(f"Masks saved to {TMP_DIR}")
    return river_path, canal_path, foliage_path, combined_path


def run_ffmpeg(cmd: list[str], label: str) -> None:
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        print(f"FFmpeg FAILED ({label}):\n{proc.stderr}", file=sys.stderr)
        sys.exit(proc.returncode)


def build_idle_loop(
    river_mask: Path, canal_mask: Path, foliage_mask: Path
) -> Path:
    """Render seamless 6.0s static-camera ambient video with flowing river, shimmering canal, swaying trees."""
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / "idle_loop.mp4"

    # Compute displacement maps at 1/4 resolution (144x256) in C with geq, then upscale smoothly.
    # Guarantees exact loop period = 6.0s (phase = 2*PI*T/6) and 0px shift outside masks!
    lw, lh = 144, 256
    duration = IDLE_FRAMES / FPS  # 6.0s
    omega = f"2*PI*T/{duration:.6f}"

    # River flows steadily downward (Y wave phase moves +Y with T) + lateral ripple
    river_dx = (
        f"128+14*sin(Y*0.26-{omega}*4+X*0.18)+8*sin(Y*0.58-{omega}*7-X*0.31)"
    )
    river_dy = (
        f"128+16*sin(Y*0.22-{omega}*5+X*0.12)+9*cos(Y*0.49-{omega}*8+X*0.24)"
    )

    # Canal has calm slow ripples
    canal_dx = f"128+11*sin(Y*0.24+{omega}*2+X*0.32)+6*cos(X*0.52-{omega}*3)"
    canal_dy = f"128+9*cos(Y*0.31-{omega}*2+X*0.20)+5*sin(Y*0.19+{omega}*2)"

    # Foliage gentle wind sway
    fol_dx = f"128+5*sin(Y*0.09+X*0.07-{omega}*2)+3*sin(Y*0.17-{omega}*3)"
    fol_dy = f"128+3*cos(X*0.08+Y*0.06-{omega}*2)"

    # River specular foam shimmer flowing downward
    foam_luma = (
        f"clip(128+42*sin(Y*0.36-{omega}*6+sin(X*0.28)*2.0)"
        f"+28*cos(Y*0.72-{omega}*9-X*0.45),0,255)"
    )

    filter_complex = ";".join([
        # Base image in planar RGB (gbrp) so FFmpeg NEVER negotiates grayscale!
        f"[0:v]format=gbrp[base]",
        # Static neutral 128 canvas (exact 0 displacement on all 3 channels)
        f"color=c=0x808080:s={W}x{H}:r={FPS}:d={duration:.6f},format=gbrp[n1]",
        f"[n1]split=2[nx][ny]",
        # Prepare masks replicated across all 3 planar RGB channels (gbrp)
        f"[1:v]format=gray,format=gbrp,split=3[mr1][mr2][mr_shimmer]",
        f"[2:v]format=gray,format=gbrp,split=2[mc1][mc2]",
        f"[3:v]format=gray,format=gbrp,split=2[mf1][mf2]",
        # River X/Y displacement maps
        f"color=c=0x808080:s={lw}x{lh}:r={FPS}:d={duration:.6f},format=gray,"
        f"geq=lum='{river_dx}',scale={W}:{H}:flags=bilinear,format=gbrp[rdx]",
        f"color=c=0x808080:s={lw}x{lh}:r={FPS}:d={duration:.6f},format=gray,"
        f"geq=lum='{river_dy}',scale={W}:{H}:flags=bilinear,format=gbrp[rdy]",
        # Canal X/Y displacement maps
        f"color=c=0x808080:s={lw}x{lh}:r={FPS}:d={duration:.6f},format=gray,"
        f"geq=lum='{canal_dx}',scale={W}:{H}:flags=bilinear,format=gbrp[cdx]",
        f"color=c=0x808080:s={lw}x{lh}:r={FPS}:d={duration:.6f},format=gray,"
        f"geq=lum='{canal_dy}',scale={W}:{H}:flags=bilinear,format=gbrp[cdy]",
        # Foliage X/Y displacement maps
        f"color=c=0x808080:s={lw}x{lh}:r={FPS}:d={duration:.6f},format=gray,"
        f"geq=lum='{fol_dx}',scale={W}:{H}:flags=bilinear,format=gbrp[fdx]",
        f"color=c=0x808080:s={lw}x{lh}:r={FPS}:d={duration:.6f},format=gray,"
        f"geq=lum='{fol_dy}',scale={W}:{H}:flags=bilinear,format=gbrp[fdy]",
        # Layer displacement maps strictly inside each mask onto neutral 128
        f"[nx][rdx][mr1]maskedmerge[dx1]",
        f"[dx1][cdx][mc1]maskedmerge[dx2]",
        f"[dx2][fdx][mf1]maskedmerge[dx_all]",
        f"[ny][rdy][mr2]maskedmerge[dy1]",
        f"[dy1][cdy][mc2]maskedmerge[dy2]",
        f"[dy2][fdy][mf2]maskedmerge[dy_all]",
        # Apply C displacement filter in full color gbrp (guaranteed 0 shift where mask == 0)
        f"[base][dx_all][dy_all]displace=edge=smear[displaced]",
        # Subtle shimmering highlight on the flowing left river
        f"color=c=0x808080:s={lw}x{lh}:r={FPS}:d={duration:.6f},format=gray,"
        f"geq=lum='{foam_luma}',scale={W}:{H}:flags=bilinear,format=gbrp[foam_map]",
        f"[displaced][foam_map]blend=all_mode=overlay:all_opacity=0.20[shimmer]",
        f"[displaced][shimmer][mr_shimmer]maskedmerge[final_rgb]",
        # Convert cleanly to full-color yuv420p TV range
        f"[final_rgb]scale=in_range=full:out_range=tv,format=yuv420p[outv]",
    ])

    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-loop", "1", "-framerate", str(FPS), "-t", f"{duration:.6f}", "-i", str(ANCHOR_PATH),
        "-loop", "1", "-framerate", str(FPS), "-t", f"{duration:.6f}", "-i", str(river_mask),
        "-loop", "1", "-framerate", str(FPS), "-t", f"{duration:.6f}", "-i", str(canal_mask),
        "-loop", "1", "-framerate", str(FPS), "-t", f"{duration:.6f}", "-i", str(foliage_mask),
        "-filter_complex", filter_complex,
        "-map", "[outv]",
        "-frames:v", str(IDLE_FRAMES),
        "-c:v", "libx264", "-preset", "fast", "-crf", "20",
        "-pix_fmt", "yuv420p", "-color_range", "tv", "-g", "15", "-keyint_min", "15",
        "-movflags", "+faststart", "-an",
        str(out_path),
    ]
    print("Rendering idle_loop.mp4 (6.0s, 30fps, 180 frames)...")
    run_ffmpeg(cmd, "idle_loop")
    print(f"  -> {out_path} ({out_path.stat().st_size // 1024} KB)")
    return out_path


def load_frames_from_video(video_path: Path) -> list[Image.Image]:
    """Decode all frames of a 576x1024 video into Pillow RGB images."""
    cmd = [
        "ffmpeg", "-hide_banner", "-loglevel", "error",
        "-i", str(video_path),
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
    ]
    proc = subprocess.run(cmd, capture_output=True)
    if proc.returncode != 0:
        print(proc.stderr.decode(errors="ignore"), file=sys.stderr)
        sys.exit(proc.returncode)
    frame_size = W * H * 3
    raw = proc.stdout
    count = len(raw) // frame_size
    frames: list[Image.Image] = []
    for i in range(count):
        chunk = raw[i * frame_size : (i + 1) * frame_size]
        frames.append(Image.frombytes("RGB", (W, H), chunk))
    return frames


def crop_and_scale(img: Image.Image, cx: float, cy: float, zoom: float) -> Image.Image:
    """Crop region centered near (cx, cy) at given zoom factor, clamped inside frame, Lanczos-scaled to WxH."""
    if zoom <= 1.0001:
        return img
    cw = W / zoom
    ch = H / zoom
    left = cx - cw / 2.0
    top = cy - ch / 2.0
    # Clamp cleanly inside [0, W] x [0, H]
    left = max(0.0, min(W - cw, left))
    top = max(0.0, min(H - ch, top))
    box = (left, top, left + cw, top + ch)
    return img.resize((W, H), resample=Image.Resampling.LANCZOS, box=box)


def ease_in_out_cubic(t: float) -> float:
    t = max(0.0, min(1.0, t))
    if t < 0.5:
        return 4.0 * t * t * t
    return 1.0 - pow(-2.0 * t + 2.0, 3) / 2.0


def encode_frames_to_mp4(frames: list[Image.Image], out_path: Path, label: str) -> None:
    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-f", "rawvideo", "-pix_fmt", "rgb24",
        "-s", f"{W}x{H}", "-r", str(FPS),
        "-i", "-",
        "-c:v", "libx264", "-preset", "fast", "-crf", "21",
        "-pix_fmt", "yuv420p", "-g", "15", "-keyint_min", "15",
        "-movflags", "+faststart", "-an",
        str(out_path),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdin is not None
    for frame in frames:
        proc.stdin.write(frame.tobytes())
    proc.stdin.close()
    stderr = proc.stderr.read().decode(errors="ignore") if proc.stderr else ""
    ret = proc.wait()
    if ret != 0:
        print(f"FFmpeg encode failed ({label}): {stderr}", file=sys.stderr)
        sys.exit(ret)
    print(f"  -> {out_path.name} ({len(frames)} frames, {out_path.stat().st_size // 1024} KB)")


def build_zone_videos(idle_frames: list[Image.Image]) -> None:
    n_idle = len(idle_frames)
    anchor_frame = idle_frames[0]

    for zone in ZONES:
        zid = zone["id"]
        cx, cy, target_zoom = zone["cx"], zone["cy"], zone["zoom"]
        print(f"Generating transitions for {zid} (center={cx:.0f},{cy:.0f}, zoom={target_zoom}x)...")

        # 1. FLY-IN (2.2s = 66 frames)
        # Holds zoom=1.0 for first 5 frames (exact Anchor match with idle_loop!),
        # smoothly eases into targetZoom, settles for final 5 frames.
        flyin_frames: list[Image.Image] = []
        hold_start = 5
        hold_end = 5
        move_span = FLYIN_FRAMES - hold_start - hold_end - 1
        for i in range(FLYIN_FRAMES):
            # Animate world continuously while flying!
            src = idle_frames[i % n_idle]
            if i < hold_start:
                z = 1.0
                frame = src if i > 0 else anchor_frame
            elif i >= FLYIN_FRAMES - hold_end:
                z = target_zoom
                frame = crop_and_scale(src, cx, cy, z)
            else:
                u = (i - hold_start) / move_span
                e = ease_in_out_cubic(u)
                # Logarithmic zoom feels like a physical drone dolly-in rather than linear scaling
                z = math.exp(e * math.log(target_zoom))
                frame = crop_and_scale(src, cx, cy, z)
            flyin_frames.append(frame)
        encode_frames_to_mp4(flyin_frames, OUT_DIR / f"flyin_{zid}.mp4", f"flyin_{zid}")

        # 2. HOUSE IDLE (4.0s = 120 frames, seamless loop at exact target framing)
        # Starts at idle frame index FLYIN_FRAMES so it continues water/tree motion seamlessly from flyin end!
        start_idx = FLYIN_FRAMES
        cross_len = 14
        house_frames: list[Image.Image] = []
        for i in range(HOUSE_FRAMES):
            base_src = idle_frames[(start_idx + i) % n_idle]
            if i >= HOUSE_FRAMES - cross_len:
                # Dissolve final cross_len frames gently toward start_idx frame for a seamless loop
                alpha = (i - (HOUSE_FRAMES - cross_len) + 1) / (cross_len + 1)
                # Smoothstep blend
                alpha = alpha * alpha * (3.0 - 2.0 * alpha)
                wrap_src = idle_frames[(start_idx + i - HOUSE_FRAMES) % n_idle]
                blended = Image.blend(base_src, wrap_src, alpha)
                frame = crop_and_scale(blended, cx, cy, target_zoom)
            else:
                frame = crop_and_scale(base_src, cx, cy, target_zoom)
            house_frames.append(frame)
        encode_frames_to_mp4(house_frames, OUT_DIR / f"house_idle_{zid}.mp4", f"house_idle_{zid}")

        # 3. FLY-OUT (1.6s = 48 frames, pulls back to zoom=1.0 while water KEEPS flowing forward!)
        flyout_frames: list[Image.Image] = []
        fo_hold_start = 3
        fo_hold_end = 4
        fo_move_span = FLYOUT_FRAMES - fo_hold_start - fo_hold_end - 1
        fo_start_idx = (start_idx + 24) % n_idle
        for i in range(FLYOUT_FRAMES):
            src = idle_frames[(fo_start_idx + i) % n_idle]
            if i < fo_hold_start:
                z = target_zoom
                frame = crop_and_scale(src, cx, cy, z)
            elif i >= FLYOUT_FRAMES - fo_hold_end:
                z = 1.0
                frame = src
            else:
                u = (i - fo_hold_start) / fo_move_span
                e = ease_in_out_cubic(u)
                z = math.exp((1.0 - e) * math.log(target_zoom))
                frame = crop_and_scale(src, cx, cy, z)
            flyout_frames.append(frame)
        encode_frames_to_mp4(flyout_frames, OUT_DIR / f"flyout_{zid}.mp4", f"flyout_{zid}")


def main() -> None:
    if not ANCHOR_PATH.exists():
        print(f"Missing anchor image: {ANCHOR_PATH}", file=sys.stderr)
        sys.exit(1)

    anchor = Image.open(ANCHOR_PATH).convert("RGB")
    if anchor.size != (W, H):
        anchor = anchor.resize((W, H), Image.Resampling.LANCZOS)

    river_mask, canal_mask, foliage_mask, _ = build_masks(anchor)
    idle_path = build_idle_loop(river_mask, canal_mask, foliage_mask)
    idle_frames = load_frames_from_video(idle_path)
    print(f"Decoded {len(idle_frames)} idle frames for zone camera synthesis.")
    build_zone_videos(idle_frames)
    print("All 13 seamless demo videos generated successfully!")


if __name__ == "__main__":
    main()
