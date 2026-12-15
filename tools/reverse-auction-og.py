#!/usr/bin/env python3
"""Rebuilds og.png and the manifest icons for the RAM demo.

No generated art. og.png is drawn with the self-hosted Outfit font and the RAM mark.
The 192 icon is the Android launcher asset already in the repo. The 512 icons draw the same mark at high resolution.
Run from the repo root:  python3 tools/reverse-auction-og.py
"""
import os
from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
APP = os.path.join(ROOT, "demos", "reverse-auction")
RES = os.path.join(ROOT, "mobile", "reverse-auction", "android", "app", "src", "main", "res")
COBALT = (67, 56, 255)
TTF = "/tmp/outfit-ram.ttf"

font_file = TTFont(os.path.join(APP, "fonts", "outfit.woff2"))
font_file.flavor = None
font_file.save(TTF)


def outfit(size, weight):
    f = ImageFont.truetype(TTF, size)
    f.set_variation_by_axes([weight])
    return f


def spaced(draw, xy, text, font, fill, tracking):
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=font, fill=fill)
        x += draw.textlength(ch, font=font) + tracking


# ----- og.png (1200x630) -----
W, H = 1200, 630
img = Image.new("RGB", (W, H), COBALT)
over = Image.new("RGBA", (W * 2, H * 2), (0, 0, 0, 0))
ImageDraw.Draw(over).ellipse([(1078 - 244) * 2, (-23 - 244) * 2, (1078 + 244) * 2, (-23 + 244) * 2], fill=(255, 255, 255, 22))
img.paste(over.resize((W, H), Image.LANCZOS), (0, 0), over.resize((W, H), Image.LANCZOS))

# the mark, drawn 4x and scaled down so its edges are smooth
S, K = 3.8, 4
ox, oy = 58, 163
mark = Image.new("RGBA", (W * K, H * K), (0, 0, 0, 0))
d = ImageDraw.Draw(mark)
pt = lambda x, y: ((ox + x * S) * K, (oy + y * S) * K)
d.polygon([pt(14, 20), pt(50, 20), pt(32, 38)], fill=(255, 255, 255, 255))
for (x1, x2, y) in ((22, 42, 42), (26, 38, 48)):
    wpx = 3 * S * K
    d.line([pt(x1, y), pt(x2, y)], fill=(255, 255, 255, 255), width=int(wpx))
    for x in (x1, x2):
        cx, cy = pt(x, y)
        d.ellipse([cx - wpx / 2, cy - wpx / 2, cx + wpx / 2, cy + wpx / 2], fill=(255, 255, 255, 255))
mark = mark.resize((W, H), Image.LANCZOS)
img.paste(mark, (0, 0), mark)

draw = ImageDraw.Draw(img)
spaced(draw, (301, 200), "RAM", outfit(30, 600), (226, 224, 255), 7)
draw.text((299, 232), "Reverse Auction Marketing", font=outfit(68, 600), fill=(255, 255, 255))
draw.text((301, 342), "The price starts high and falls as the lot fills.", font=outfit(32, 400), fill=(226, 224, 255))
img.save(os.path.join(APP, "og.png"), optimize=True)

# ----- manifest icons -----
launcher = Image.open(os.path.join(RES, "mipmap-xxxhdpi", "ic_launcher.png")).convert("RGBA")
launcher.save(os.path.join(APP, "icon-192.png"), optimize=True)

# the same mark, drawn at 4x and scaled down so the edges stay smooth
SZ, M, SC = 512, 4, 7.2
fore = Image.new("RGBA", (SZ * M, SZ * M), (0, 0, 0, 0))
fd = ImageDraw.Draw(fore)
p = lambda x, y: ((SZ / 2 + (x - 32) * SC) * M, (SZ / 2 + (y - 34.75) * SC) * M)
fd.polygon([p(14, 20), p(50, 20), p(32, 38)], fill=(255, 255, 255, 255))
for (x1, x2, y) in ((22, 42, 42), (26, 38, 48)):
    w = 3 * SC * M
    fd.line([p(x1, y), p(x2, y)], fill=(255, 255, 255, 255), width=int(w))
    for x in (x1, x2):
        cx, cy = p(x, y)
        fd.ellipse([cx - w / 2, cy - w / 2, cx + w / 2, cy + w / 2], fill=(255, 255, 255, 255))
fore = fore.resize((SZ, SZ), Image.LANCZOS)
full = Image.new("RGBA", (SZ, SZ), COBALT + (255,))
full.alpha_composite(fore)
full.convert("RGB").save(os.path.join(APP, "icon-512-maskable.png"), optimize=True)
mask = Image.new("L", (2048, 2048), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, 2047, 2047], radius=448, fill=255)
rounded = full.copy()
rounded.putalpha(mask.resize((512, 512), Image.LANCZOS))
rounded.save(os.path.join(APP, "icon-512.png"), optimize=True)

# Apple touch icon: the supersampled 512 mark, downscaled, so the strokes stay smooth (QA F-n1).
full.convert("RGB").resize((180, 180), Image.LANCZOS).save(os.path.join(APP, "apple-touch-icon.png"), optimize=True)
print("done")
