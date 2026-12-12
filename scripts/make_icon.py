"""Renders build/icon.png (512x512): purple-to-blue rounded square with 純 in Yu Gothic Bold. Needs Pillow."""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

S = 512
out = Path(__file__).resolve().parent.parent / "build" / "icon.png"
out.parent.mkdir(exist_ok=True)

grad = Image.new("RGB", (S, S))
px = grad.load()
a, b = (0x8B, 0x7C, 0xF6), (0x4F, 0x6E, 0xF0)
for y in range(S):
    for x in range(S):
        t = (x + y) / (2 * (S - 1))
        px[x, y] = tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))

mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle((16, 16, S - 16, S - 16), radius=110, fill=255)
icon = Image.new("RGBA", (S, S), (0, 0, 0, 0))
icon.paste(grad, (0, 0), mask)

font = ImageFont.truetype("C:/Windows/Fonts/YuGothB.ttc", 300)
d = ImageDraw.Draw(icon)
d.text((S / 2, S / 2 - 10), "純", font=font, fill=(255, 255, 255, 255), anchor="mm")
d.text((S / 2, S - 92), "MANGA", font=ImageFont.truetype("C:/Windows/Fonts/YuGothB.ttc", 54), fill=(255, 255, 255, 215), anchor="mm")
icon.save(out)
print(out)
