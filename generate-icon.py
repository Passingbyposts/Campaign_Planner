"""Generate icon.ico for the Campaign Planner Windows shortcut.

Produces a 256x256 master with a compass rose + map pin on a parchment
disk, then saves as a multi-size .ico (256, 128, 64, 48, 32, 16) so it
looks crisp at every Windows zoom level. Re-run only if you want to
change the design — the output file is committed.
"""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
import math

OUT = Path(__file__).parent / "icon.ico"
SIZE = 256


def main():
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    cx = cy = SIZE / 2
    r = SIZE / 2 - 6

    # Parchment disk with a thin border.
    d.ellipse([cx - r, cy - r, cx + r, cy + r],
              fill=(212, 195, 158, 255),
              outline=(82, 60, 38, 255), width=4)

    # Subtle inner shadow for depth.
    shadow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    for i, alpha in enumerate([16, 24, 32]):
        rr = r - i * 3
        sd.ellipse([cx - rr, cy - rr, cx + rr, cy + rr],
                   outline=(60, 40, 20, alpha), width=2)
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=4))
    img = Image.alpha_composite(img, shadow)
    d = ImageDraw.Draw(img)

    # Compass rose — diamond N/S/E/W spokes.
    accent = (180, 80, 50, 255)        # warm red — the "N" direction
    spoke = (60, 40, 20, 220)
    inner_r = r * 0.62
    # Cardinal spokes
    for angle, fill in [(0, spoke), (90, spoke), (180, spoke), (270, accent)]:
        rad = math.radians(angle)
        x = cx + math.cos(rad) * inner_r
        y = cy + math.sin(rad) * inner_r
        # Triangular blade
        per = math.radians(angle + 90)
        bx = math.cos(per) * 12
        by = math.sin(per) * 12
        pts = [
            (cx, cy),
            (cx + bx, cy + by),
            (x, y),
            (cx - bx, cy - by)
        ]
        d.polygon(pts, fill=fill)

    # Inner ring + outer notches.
    d.ellipse([cx - 12, cy - 12, cx + 12, cy + 12],
              fill=(212, 195, 158, 255),
              outline=(60, 40, 20, 220), width=2)
    for a in range(0, 360, 30):
        rad = math.radians(a)
        x1 = cx + math.cos(rad) * (r - 14)
        y1 = cy + math.sin(rad) * (r - 14)
        x2 = cx + math.cos(rad) * (r - 4)
        y2 = cy + math.sin(rad) * (r - 4)
        d.line([(x1, y1), (x2, y2)], fill=(82, 60, 38, 200), width=2)

    # Pin marker — bottom-right of the disk to break the symmetry and
    # signal "this is a map app" as well as a compass.
    pin_cx = cx + r * 0.45
    pin_cy = cy + r * 0.10
    pin_r = 16
    # Drop shadow
    sh = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    shd = ImageDraw.Draw(sh)
    shd.ellipse([pin_cx - pin_r + 2, pin_cy - pin_r + 4,
                 pin_cx + pin_r + 2, pin_cy + pin_r + 4],
                fill=(0, 0, 0, 90))
    sh = sh.filter(ImageFilter.GaussianBlur(radius=3))
    img = Image.alpha_composite(img, sh)
    d = ImageDraw.Draw(img)

    # Pin body
    d.ellipse([pin_cx - pin_r, pin_cy - pin_r,
               pin_cx + pin_r, pin_cy + pin_r],
              fill=(220, 70, 50, 255),
              outline=(110, 30, 20, 255), width=2)
    # Pin tail (a triangle pointing down-left)
    tail = [
        (pin_cx - pin_r * 0.7, pin_cy + pin_r * 0.5),
        (pin_cx + pin_r * 0.5, pin_cy + pin_r * 0.5),
        (pin_cx - pin_r * 0.3, pin_cy + pin_r * 1.6)
    ]
    d.polygon(tail, fill=(220, 70, 50, 255), outline=(110, 30, 20, 255))
    # Pin dot
    d.ellipse([pin_cx - 5, pin_cy - 5, pin_cx + 5, pin_cy + 5],
              fill=(212, 195, 158, 255))

    # Save as multi-size ICO.
    sizes = [(s, s) for s in (16, 32, 48, 64, 128, 256)]
    img.save(OUT, format="ICO", sizes=sizes)
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
