"""Generate simple placeholder app icons from stdlib only.

Run with: python python/tools/generate_icons.py
"""

from __future__ import annotations

import struct
import zlib
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]
ICON_DIR = PROJECT_ROOT / "src-tauri" / "icons"


def png_chunk(kind: bytes, data: bytes) -> bytes:
    return (
        struct.pack(">I", len(data))
        + kind
        + data
        + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    )


def make_png(size: int) -> bytes:
    background = (13, 20, 31, 255)
    accent = (74, 222, 128, 255)
    accent_dim = (20, 83, 45, 255)
    light = (226, 232, 240, 255)

    raw = bytearray()
    for y in range(size):
        raw.append(0)
        ny = y / size
        for x in range(size):
            nx = x / size
            color = background

            if 0.08 < nx < 0.92 and 0.08 < ny < 0.92:
                color = accent_dim

            # A simple flask silhouette.
            if 0.45 <= nx <= 0.55 and 0.22 <= ny <= 0.52:
                color = light
            if 0.34 <= nx <= 0.66 and 0.50 <= ny <= 0.78:
                if abs(nx - 0.5) <= (0.16 * (0.78 - ny) / 0.28) + 0.02:
                    color = accent

            # Two "bubbles" to keep the mark readable at small sizes.
            if (nx - 0.61) ** 2 + (ny - 0.34) ** 2 < 0.006:
                color = light
            if (nx - 0.66) ** 2 + (ny - 0.44) ** 2 < 0.003:
                color = light

            raw.extend(color)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + png_chunk(b"IHDR", ihdr)
        + png_chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + png_chunk(b"IEND", b"")
    )


def make_ico(images: list[tuple[int, bytes]]) -> bytes:
    header = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries = bytearray()
    data = bytearray()

    for size, png in images:
        width = 0 if size >= 256 else size
        height = 0 if size >= 256 else size
        entries.extend(
            struct.pack(
                "<BBBBHHII", width, height, 0, 0, 1, 32, len(png), offset
            )
        )
        data.extend(png)
        offset += len(png)

    return header + bytes(entries) + bytes(data)


def make_icns(images: list[tuple[bytes, bytes]]) -> bytes:
    payload = bytearray()
    for icon_type, png in images:
        payload.extend(icon_type)
        payload.extend(struct.pack(">I", 8 + len(png)))
        payload.extend(png)

    return b"icns" + struct.pack(">I", 8 + len(payload)) + bytes(payload)


def main() -> None:
    ICON_DIR.mkdir(parents=True, exist_ok=True)

    png_32 = make_png(32)
    png_128 = make_png(128)
    png_256 = make_png(256)

    (ICON_DIR / "32x32.png").write_bytes(png_32)
    (ICON_DIR / "128x128.png").write_bytes(png_128)
    (ICON_DIR / "128x128@2x.png").write_bytes(png_256)
    (ICON_DIR / "icon.ico").write_bytes(
        make_ico([(32, png_32), (128, png_128), (256, png_256)])
    )
    (ICON_DIR / "icon.icns").write_bytes(
        make_icns([(b"ic07", png_128), (b"ic08", png_256)])
    )

    print(f"Wrote icons to {ICON_DIR}")


if __name__ == "__main__":
    main()
