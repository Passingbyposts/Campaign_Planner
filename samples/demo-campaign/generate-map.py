"""Generate a placeholder fantasy-map PNG for the demo campaign.

Produces a 1024x1024 parchment-style image with subtle terrain hints:
- warm beige background with grain
- a coastline (sea on the west)
- a forested patch (north-east)
- a mountain range (south)
- a faint hex grid

Re-run any time the demo needs a fresh map. Output goes next to this script
as `regional.png`. The Campaign Planner copies it into assets/maps/ when the
user clicks Import demo.
"""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
import math
import random

W = H = 1024
OUT = Path(__file__).parent / "regional.png"


def main():
    random.seed(42)
    img = Image.new("RGB", (W, H), (212, 195, 158))  # warm parchment

    # Sea on the west — cooler blue, fades into the parchment.
    sea = Image.new("RGB", (W, H), (212, 195, 158))
    sd = ImageDraw.Draw(sea)
    for x in range(W // 3):
        # darker towards the edge
        t = 1 - (x / (W // 3))
        r = int(212 * (1 - t) + 90 * t)
        g = int(195 * (1 - t) + 130 * t)
        b = int(158 * (1 - t) + 175 * t)
        sd.line([(x, 0), (x, H)], fill=(r, g, b))
    # Soften the coastline with a wavy alpha mask.
    mask = Image.new("L", (W, H), 0)
    md = ImageDraw.Draw(mask)
    for y in range(H):
        offset = int(60 * math.sin(y * 0.012)) + int(20 * math.sin(y * 0.04))
        md.line([(0, y), (W // 3 + offset, y)], fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(radius=8))
    img.paste(sea, (0, 0), mask)

    # Forest patch — north-east.
    forest = Image.new("RGB", (W, H), (212, 195, 158))
    fd = ImageDraw.Draw(forest)
    for _ in range(800):
        cx = random.randint(W // 2, W - 80)
        cy = random.randint(60, H // 3)
        r = random.randint(8, 22)
        col = (60 + random.randint(-10, 10), 100 + random.randint(-12, 12), 65 + random.randint(-10, 10))
        fd.ellipse([cx - r, cy - r, cx + r, cy + r], fill=col)
    forest_mask = Image.new("L", (W, H), 0)
    fmd = ImageDraw.Draw(forest_mask)
    fmd.ellipse([W // 2 - 60, 40, W - 40, H // 3 + 60], fill=200)
    forest_mask = forest_mask.filter(ImageFilter.GaussianBlur(radius=20))
    img.paste(forest, (0, 0), forest_mask)

    # Mountain range — south.
    mtn = Image.new("RGB", (W, H), (212, 195, 158))
    mtd = ImageDraw.Draw(mtn)
    for x in range(W // 4, W - 80):
        h = int(60 + 40 * math.sin(x * 0.03) + 20 * math.sin(x * 0.07))
        for dy in range(h):
            shade = int(110 - dy * 0.6)
            shade = max(60, shade)
            mtd.line([(x, H - 80 - dy), (x, H - 80 - dy)], fill=(shade, shade - 5, shade - 12))
    mtn_mask = Image.new("L", (W, H), 0)
    mmd = ImageDraw.Draw(mtn_mask)
    mmd.rectangle([W // 4, H - 200, W - 80, H - 30], fill=200)
    mtn_mask = mtn_mask.filter(ImageFilter.GaussianBlur(radius=14))
    img.paste(mtn, (0, 0), mtn_mask)

    # Faint hex grid — barely visible, gives the map scale.
    overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    hex_r = 64
    dx = hex_r * 1.5
    dy = hex_r * math.sqrt(3)
    for row in range(-1, int(H / dy) + 2):
        for col in range(-1, int(W / dx) + 2):
            cx = col * dx
            cy = row * dy + (dy / 2 if col % 2 else 0)
            pts = [
                (cx + hex_r * math.cos(math.radians(60 * i)),
                 cy + hex_r * math.sin(math.radians(60 * i)))
                for i in range(6)
            ]
            od.polygon(pts, outline=(80, 60, 40, 35))
    img = Image.alpha_composite(img.convert("RGBA"), overlay).convert("RGB")

    # Subtle paper grain.
    grain = Image.new("RGB", (W, H), (0, 0, 0))
    gd = ImageDraw.Draw(grain)
    for _ in range(8000):
        x = random.randint(0, W - 1)
        y = random.randint(0, H - 1)
        v = random.randint(180, 220)
        gd.point((x, y), fill=(v, v, v))
    grain = grain.filter(ImageFilter.GaussianBlur(radius=0.6))
    img = Image.blend(img, grain, 0.06)

    # Title.
    img = img.filter(ImageFilter.GaussianBlur(radius=0.4))
    img.save(OUT, optimize=True)
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
