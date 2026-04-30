"""Generate riverhold-city.png — interior city map for the demo sub-map.

1024x1024 stone-grid pattern with streets, a river running south to north,
and a wall ring. Distinct from the parchment world map so users can tell at
a glance which map they're on.
"""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
import math
import random

W = H = 1024
OUT = Path(__file__).parent / "assets" / "maps" / "riverhold-city.png"


def main():
    random.seed(7)
    # Cool stone background.
    img = Image.new("RGB", (W, H), (188, 175, 158))
    d = ImageDraw.Draw(img)

    # River — winding south→north on the east side.
    river_pts = []
    for y in range(0, H, 8):
        x = 720 + int(40 * math.sin(y * 0.013)) + int(20 * math.sin(y * 0.04))
        river_pts.append((x, y))
    # Draw as a thick blue band.
    for px, py in river_pts:
        d.ellipse([px - 28, py - 28, px + 28, py + 28], fill=(100, 140, 180))
    for px, py in river_pts:
        d.ellipse([px - 22, py - 22, px + 22, py + 22], fill=(120, 160, 195))

    # City wall — partial ring on west/north/south, river is east "wall".
    for ang_deg in range(180, 360 + 90, 1):
        a = math.radians(ang_deg)
        cx = 480 + math.cos(a) * 460
        cy = 512 + math.sin(a) * 460
        if 0 < cx < W and 0 < cy < H:
            d.ellipse([cx - 5, cy - 5, cx + 5, cy + 5], fill=(80, 60, 45))

    # Streets — irregular grid.
    streets = [
        # main north-south
        ((480, 60), (480, 950), 10),
        # main east-west
        ((60, 510), (700, 510), 10),
        # secondary
        ((250, 60), (250, 950), 6),
        ((60, 320), (700, 320), 6),
        ((60, 700), (700, 700), 6),
        ((620, 60), (620, 510), 6),
    ]
    for (x1, y1), (x2, y2), w in streets:
        d.line([(x1, y1), (x2, y2)], fill=(150, 138, 120), width=w)

    # Building blocks — irregular rectangles between streets.
    blocks = [
        (60, 60, 240, 310, (160, 145, 125)),
        (260, 60, 470, 310, (170, 152, 130)),
        (490, 60, 610, 310, (155, 140, 120)),
        (60, 330, 240, 500, (165, 148, 128)),
        (260, 330, 470, 500, (158, 142, 122)),
        (490, 330, 610, 500, (172, 155, 132)),
        (60, 530, 240, 690, (160, 145, 125)),
        (260, 530, 470, 690, (168, 150, 130)),
        (490, 530, 610, 690, (155, 140, 120)),
        (60, 720, 240, 950, (165, 148, 128)),
        (260, 720, 470, 950, (160, 145, 125)),
        (490, 720, 610, 950, (170, 152, 130)),
    ]
    for (x1, y1, x2, y2, col) in blocks:
        # Inset so streets remain visible
        d.rectangle([x1 + 4, y1 + 4, x2 - 4, y2 - 4], fill=col, outline=(110, 95, 80), width=1)
        # Inner detail — small inner rectangles representing buildings
        for _ in range(8):
            bx1 = random.randint(x1 + 8, x2 - 30)
            by1 = random.randint(y1 + 8, y2 - 30)
            bx2 = bx1 + random.randint(15, 30)
            by2 = by1 + random.randint(15, 30)
            d.rectangle([bx1, by1, bx2, by2],
                        fill=(col[0] - 15, col[1] - 12, col[2] - 10),
                        outline=(80, 65, 50))

    # Subtle paper grain.
    grain = Image.new("RGB", (W, H), (0, 0, 0))
    gd = ImageDraw.Draw(grain)
    for _ in range(6000):
        x = random.randint(0, W - 1)
        y = random.randint(0, H - 1)
        v = random.randint(180, 220)
        gd.point((x, y), fill=(v, v, v))
    grain = grain.filter(ImageFilter.GaussianBlur(radius=0.6))
    img = Image.blend(img, grain, 0.05)

    img = img.filter(ImageFilter.GaussianBlur(radius=0.4))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    img.save(OUT, optimize=True)
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
