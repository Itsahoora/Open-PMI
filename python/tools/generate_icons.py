"""Generate the Polar Observatory icon set with PIL.

Design: a deep midnight disc with an aurora gradient hint and a fine
six-armed frost mark — dignified winter, no cartoon snowman.

Outputs:
    public/icons/pwa-{192,512,maskable-512}.png   (web/PWA)
    public/favicon.svg                             (vector fallback)
    src-tauri/icons/{32x32,128x128,128x128@2x}.png (desktop)

The Tauri .ico/.icns are committed; regenerate them with
`npm run tauri icon <source.png>` when the brand changes (no CI step
does this automatically). The committed PNGs keep development builds
working out of the box.
"""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
PUBLIC_ICONS = ROOT / "public" / "icons"
PUBLIC = ROOT / "public"
TAURI_ICONS = ROOT / "src-tauri" / "icons"

MIDNIGHT = (7, 14, 30)
MIDNIGHT_EDGE = (10, 22, 46)
AURORA_BLUE = (56, 108, 168)
AURORA_PINE = (52, 150, 122)
FROST = (223, 238, 252)
FROST_SOFT = (150, 188, 226)


def aurora_background(size: int) -> Image.Image:
    """Vertical midnight gradient with two soft aurora blooms."""
    image = Image.new("RGB", (size, size), MIDNIGHT)
    for y in range(size):
        t = y / max(1, size - 1)
        r = int(MIDNIGHT[0] + (MIDNIGHT_EDGE[0] - MIDNIGHT[0]) * t)
        g = int(MIDNIGHT[1] + (MIDNIGHT_EDGE[1] - MIDNIGHT[1]) * t)
        b = int(MIDNIGHT[2] + (MIDNIGHT_EDGE[2] - MIDNIGHT[2]) * t)
        ImageDraw.Draw(image).line([(0, y), (size, y)], fill=(r, g, b))

    aurora = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    aurora_draw = ImageDraw.Draw(aurora)
    aurora_draw.ellipse(
        [-size * 0.25, -size * 0.45, size * 0.85, size * 0.55],
        fill=AURORA_BLUE + (95,),
    )
    aurora_draw.ellipse(
        [size * 0.35, size * 0.5, size * 1.3, size * 1.4],
        fill=AURORA_PINE + (75,),
    )
    base = image.convert("RGBA")
    base.alpha_composite(aurora)
    return base.convert("RGB")


def draw_frost_mark(image: Image.Image, scale: float = 1.0) -> None:
    """Six-armed frost crystal with side branches and a small core."""
    size = image.width
    center = size / 2
    radius = size * 0.335 * scale
    width = max(2, int(size * 0.028 * scale))
    draw = ImageDraw.Draw(image)

    for arm in range(6):
        angle = math.radians(arm * 60 - 90)
        dx = math.cos(angle)
        dy = math.sin(angle)
        tip = (center + dx * radius, center + dy * radius)
        draw.line([center, center, *tip], fill=FROST, width=width)

        # Two side branches per arm, like a real dendrite.
        for fraction, branch_length in ((0.42, 0.32), (0.68, 0.24)):
            start = (center + dx * radius * fraction, center + dy * radius * fraction)
            branch_radius = radius * branch_length
            for sign in (-1, 1):
                branch_angle = angle + math.radians(sign * 42)
                end = (
                    start[0] + math.cos(branch_angle) * branch_radius,
                    start[1] + math.sin(branch_angle) * branch_radius,
                )
                draw.line([*start, *end], fill=FROST_SOFT, width=max(1, width - 1))

    core = radius * 0.16
    draw.ellipse(
        [center - core, center - core, center + core, center + core],
        fill=FROST,
        outline=MIDNIGHT,
        width=max(1, width - 1),
    )


def rounded_icon(size: int, radius_ratio: float = 0.225) -> Image.Image:
    """Full-bleed mark inside a rounded-rect mask (Tauri-style)."""
    base = aurora_background(size)
    draw_frost_mark(base, scale=1.0)
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [0, 0, size - 1, size - 1], radius=int(size * radius_ratio), fill=255
    )
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(base, (0, 0), mask)
    return out


def circle_icon(size: int) -> Image.Image:
    """Maskable circular variant for the PWA."""
    base = aurora_background(size)
    draw_frost_mark(base, scale=0.88)
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, size - 1, size - 1], fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(base, (0, 0), mask)
    return out


def main() -> None:
    PUBLIC_ICONS.mkdir(parents=True, exist_ok=True)
    TAURI_ICONS.mkdir(parents=True, exist_ok=True)

    rounded_icon(192).save(PUBLIC_ICONS / "pwa-192.png")
    rounded_icon(512).save(PUBLIC_ICONS / "pwa-512.png")
    circle_icon(512).save(PUBLIC_ICONS / "pwa-maskable-512.png")

    rounded_icon(32).save(TAURI_ICONS / "32x32.png")
    rounded_icon(128).save(TAURI_ICONS / "128x128.png")
    rounded_icon(256).save(TAURI_ICONS / "128x128@2x.png")

    favicon = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#071e3e"/>
      <stop offset="1" stop-color="#0a1630"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="14" fill="url(#bg)"/>
  <g stroke="#dfeefc" stroke-width="3.4" stroke-linecap="round">
    <line x1="32" y1="11" x2="32" y2="53"/>
    <line x1="13.6" y1="21.5" x2="50.4" y2="42.5"/>
    <line x1="13.6" y1="42.5" x2="50.4" y2="21.5"/>
  </g>
  <g stroke="#9fbede" stroke-width="2.4" stroke-linecap="round">
    <line x1="32" y1="22" x2="24" y2="15"/>
    <line x1="32" y1="22" x2="40" y2="15"/>
    <line x1="32" y1="42" x2="24" y2="49"/>
    <line x1="32" y1="42" x2="40" y2="49"/>
    <line x1="22.5" y1="32" x2="14" y2="32"/>
    <line x1="41.5" y1="32" x2="50" y2="32"/>
  </g>
  <circle cx="32" cy="32" r="4.4" fill="#dfeefc"/>
</svg>
"""
    (PUBLIC / "favicon.svg").write_text(favicon, encoding="utf-8")
    print(f"Icons written to {PUBLIC_ICONS} and {TAURI_ICONS}")


if __name__ == "__main__":
    main()
