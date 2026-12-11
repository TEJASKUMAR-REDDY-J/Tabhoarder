"""Draws the ScrollMeter icon (ruler ticks + down arrow on a blue tile) at 16/32/48/128 px.
Usage: python tools/make_icons.py  (writes extension/icons/*.png)"""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "extension" / "icons"
OUT.mkdir(parents=True, exist_ok=True)

S = 512  # draw big, downscale for crisp edges
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
# vertical gradient tile
for y in range(S):
    t = y / S
    c = (int(0x33 + (0x1b - 0x33) * t), int(0x8c + (0x57 - 0x8c) * t), int(0xed + (0xac - 0xed) * t), 255)
    d.line([(0, y), (S, y)], fill=c)
mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=110, fill=255)
img.putalpha(mask)
d = ImageDraw.Draw(img)
# ruler ticks on the left
x0 = 120
for i, y in enumerate(range(100, 420, 40)):
    w = 120 if i % 2 == 0 else 70
    d.rounded_rectangle([x0, y - 9, x0 + w, y + 9], radius=9, fill=(255, 255, 255, 255))
# down arrow on the right
ax = 345
d.rounded_rectangle([ax - 22, 95, ax + 22, 330], radius=22, fill=(255, 255, 255, 255))
d.polygon([(ax - 85, 300), (ax + 85, 300), (ax, 420)], fill=(255, 255, 255, 255))

for size in (16, 32, 48, 128):
    img.resize((size, size), Image.LANCZOS).save(OUT / f"{size}.png")
print("icons ->", OUT)
