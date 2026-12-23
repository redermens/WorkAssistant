"""Generates the WorkAssistant application icon (no external assets required)."""

from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageDraw


SCALE = 4
SIZE = 256


def rounded_mask(size: int, radius: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    return mask


def make_icon() -> Image.Image:
    edge = SIZE * SCALE
    margin = 14 * SCALE
    radius = 58 * SCALE
    icon_size = edge - margin * 2
    mask = rounded_mask(icon_size, radius)

    # A quiet deep-green to teal diagonal gradient.
    gradient = Image.new("RGBA", (icon_size, icon_size))
    pixels = gradient.load()
    start = (19, 47, 45)
    end = (42, 157, 143)
    for y in range(icon_size):
        for x in range(icon_size):
            t = min(1.0, (x / icon_size * 0.42 + y / icon_size * 0.58))
            pixels[x, y] = (
                round(start[0] + (end[0] - start[0]) * t),
                round(start[1] + (end[1] - start[1]) * t),
                round(start[2] + (end[2] - start[2]) * t),
                255,
            )

    canvas = Image.new("RGBA", (edge, edge), (0, 0, 0, 0))
    canvas.paste(gradient, (margin, margin), mask)
    draw = ImageDraw.Draw(canvas)

    # Soft highlight rim.
    draw.rounded_rectangle(
        (margin + 2 * SCALE, margin + 2 * SCALE, edge - margin - 2 * SCALE, edge - margin - 2 * SCALE),
        radius=radius - 2 * SCALE,
        outline=(255, 255, 255, 34),
        width=2 * SCALE,
    )

    ivory = (247, 244, 234, 255)
    center = (128 * SCALE, 120 * SCALE)
    radius_clock = 59 * SCALE
    ring_width = 12 * SCALE
    ring_box = (
        center[0] - radius_clock,
        center[1] - radius_clock,
        center[0] + radius_clock,
        center[1] + radius_clock,
    )
    draw.ellipse(ring_box, outline=ivory, width=ring_width)

    hands = [
        ((center[0], center[1]), (center[0], center[1] - 35 * SCALE)),
        ((center[0], center[1]), (center[0] + 27 * SCALE, center[1] + 18 * SCALE)),
    ]
    for a, b in hands:
        draw.line((a, b), fill=ivory, width=10 * SCALE)
        cap = 5 * SCALE
        for p in (a, b):
            draw.ellipse((p[0] - cap, p[1] - cap, p[0] + cap, p[1] + cap), fill=ivory)

    dot = 8 * SCALE
    draw.ellipse((center[0] - dot, center[1] - dot, center[0] + dot, center[1] + dot), fill=(250, 194, 107, 255))

    # Small "work done" accent at the lower-right of the clock.
    accent_r = 21 * SCALE
    ax, ay = 180 * SCALE, 172 * SCALE
    draw.ellipse((ax - accent_r, ay - accent_r, ax + accent_r, ay + accent_r), fill=(250, 194, 107, 255))
    draw.line(
        ((ax - 9 * SCALE, ay + 1 * SCALE), (ax - 2 * SCALE, ay + 8 * SCALE), (ax + 10 * SCALE, ay - 6 * SCALE)),
        fill=(23, 66, 60, 255),
        width=5 * SCALE,
        joint="curve",
    )

    return canvas.resize((SIZE, SIZE), Image.Resampling.LANCZOS)


def main() -> None:
    root = Path(__file__).resolve().parent.parent
    ico_path = root / "src" / "WorkAssistant.App" / "Assets" / "app.ico"
    preview_path = root / "assets" / "brand-icon.png"
    ico_path.parent.mkdir(parents=True, exist_ok=True)
    preview_path.parent.mkdir(parents=True, exist_ok=True)

    icon = make_icon()
    icon.save(preview_path)
    icon.save(
        ico_path,
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    print(f"Wrote {ico_path}")
    print(f"Wrote {preview_path}")


if __name__ == "__main__":
    sys.exit(main())
