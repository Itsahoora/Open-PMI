"""Generate the Open-PMI icon set from the brand master with PIL.

Source of truth: ``assets/icon.png`` — a square PNG with the mark on a
solid background (the current master is 1254x1254, bright warm signal
on obsidian black). This script never invents artwork; it only resizes
and composes:

    public/icons/pwa-{192,512}.png        (web/PWA, full-bleed)
    public/icons/pwa-maskable-512.png    (content scaled into the
                                          maskable safe zone, padded
                                          with the master's background)
    public/favicon.png                    (64x64 browser tab icon)
    src-tauri/icons/{32x32,128x128,128x128@2x}.png (desktop)

The committed ``.ico`` / ``.icns`` are regenerated with
``npm run tauri icon assets/icon.png`` (no CI step does this
automatically). The committed PNGs keep development builds working out
of the box.

Run: ``npm run icons``.
"""

from __future__ import annotations

import collections
from pathlib import Path

from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[2]
MASTER = ROOT / "assets" / "icon.png"
PUBLIC_ICONS = ROOT / "public" / "icons"
PUBLIC = ROOT / "public"
TAURI_ICONS = ROOT / "src-tauri" / "icons"

FAVICON_SIZE = 64
PWA_SIZES = (192, 512)
MASKABLE_SIZE = 512
TAURI_SIZES = ((32, "32x32.png"), (128, "128x128.png"), (256, "128x128@2x.png"))

# Luma threshold on the per-channel difference from the background color
# below which a pixel counts as background.
CONTENT_THRESHOLD = 24
# Maskable safe zone: content must fit within a circle whose radius is
# 40% of the icon size (the outer 10% ring may be cropped by the OS).
MASKABLE_SAFE_RADIUS_RATIO = 0.4
# Keep a hair of margin so resampling rounding cannot clip the mark.
MASKABLE_MARGIN = 0.985


def load_master() -> Image.Image:
    if not MASTER.exists():
        raise SystemExit(f"brand master not found: {MASTER}")
    image = Image.open(MASTER).convert("RGB")
    if image.width != image.height:
        raise SystemExit(f"brand master must be square, got {image.width}x{image.height}")
    return image


def background_color(image: Image.Image) -> tuple[int, int, int]:
    """Dominant color of the master's border frame (the pad color)."""
    width, height = image.size
    px = image.load()
    samples: collections.Counter[tuple[int, int, int]] = collections.Counter()
    step = max(1, min(width, height) // 128)
    for x in range(0, width, step):
        for y in (0, 1, height - 1, height - 2):
            samples[px[x, y]] += 1
    for y in range(0, height, step):
        for x in (0, 1, width - 1, width - 2):
            samples[px[x, y]] += 1
    color, count = samples.most_common(1)[0]
    uniform = count / max(1, sum(samples.values()))
    if uniform < 0.9:
        print(
            "warning: master border is not near-uniform "
            f"({uniform:.0%} single color); maskable padding may look wrong"
        )
    return color


def content_mask(image: Image.Image, background: tuple[int, int, int]) -> Image.Image:
    """Binary mask of pixels that differ from the background color."""
    flat = Image.new("RGB", image.size, background)
    diff = ImageChops.difference(image, flat).convert("L")
    return diff.point(lambda value: 255 if value > CONTENT_THRESHOLD else 0)


def farthest_content_radius(mask: Image.Image) -> float:
    """Largest distance from the canvas center to any content pixel.

    Subsamples the mask (accuracy ~size/320 px) — plenty for a scaling
    decision, and fast in pure Python.
    """
    width, height = mask.size
    cx, cy = width / 2, height / 2
    step = max(1, min(width, height) // 320)
    far = 0.0
    data = mask.load()
    for y in range(0, height, step):
        for x in range(0, width, step):
            if data[x, y]:
                dx, dy = x - cx, y - cy
                dist = (dx * dx + dy * dy) ** 0.5
                if dist > far:
                    far = dist
    return far


def resize(image: Image.Image, size: int) -> Image.Image:
    return image.resize((size, size), Image.LANCZOS)


def maskable_icon(
    image: Image.Image, background: tuple[int, int, int], size: int
) -> Image.Image:
    """Full-bleed variant with the mark scaled into the safe zone.

    The whole master (background included) is scaled and centered on a
    canvas of the background color, so the composite is seamless for any
    solid-background master.
    """
    mask = content_mask(image, background)
    far = farthest_content_radius(mask)
    canvas_radius = (image.width / 2) * (2 * MASKABLE_SAFE_RADIUS_RATIO)
    scale = min(1.0, canvas_radius / far) if far > 0 else 1.0
    scale *= MASKABLE_MARGIN
    inner = max(1, round(size * scale))
    scaled = resize(image, inner)
    out = Image.new("RGB", (size, size), background)
    out.paste(scaled, ((size - inner) // 2, (size - inner) // 2))
    return out


def main() -> None:
    PUBLIC_ICONS.mkdir(parents=True, exist_ok=True)
    TAURI_ICONS.mkdir(parents=True, exist_ok=True)

    master = load_master()
    background = background_color(master)

    for size in PWA_SIZES:
        resize(master, size).save(PUBLIC_ICONS / f"pwa-{size}.png", optimize=True)

    maskable_icon(master, background, MASKABLE_SIZE).save(
        PUBLIC_ICONS / "pwa-maskable-512.png", optimize=True
    )

    resize(master, FAVICON_SIZE).save(PUBLIC / "favicon.png", optimize=True)

    for size, name in TAURI_SIZES:
        resize(master, size).save(TAURI_ICONS / name, optimize=True)

    print(f"Icons derived from {MASTER} -> {PUBLIC_ICONS}, {PUBLIC / 'favicon.png'}, {TAURI_ICONS}")


if __name__ == "__main__":
    main()
