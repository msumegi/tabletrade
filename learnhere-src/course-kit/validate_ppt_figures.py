#!/usr/bin/env python3
"""Text-collision check for the PowerPoint figures (and any figure drawn the same way).

Reads the published SVG files. A leader is a <line> drawn in the badge colour (#123C2E, width 2).
It fails when a leader crosses, or ends inside (within PAD px of), the box of any <text> in the figure.
Text boxes use Arial-metric widths (Liberation Sans), the same rule the figures use to lay themselves out.
It also checks that no leader runs through another leader's badge numeral.

Usage: python3 validate_ppt_figures.py demos/range-path/media/powerpoint-basics-canada
Exit code 1 when any collision is found.
"""
from __future__ import annotations

import glob
import math
import os
import re
import sys
import xml.etree.ElementTree as ET

PAD = 3.0
LEADER = "#123C2E"
NS = "{http://www.w3.org/2000/svg}"
_FONTS = {}


def text_width(s, size, bold):
    key = (size, bold)
    try:
        from PIL import ImageFont
        if key not in _FONTS:
            _FONTS[key] = ImageFont.truetype(
                "/usr/share/fonts/truetype/liberation/LiberationSans-%s.ttf" % ("Bold" if bold else "Regular"), int(size))
        return _FONTS[key].getlength(s)
    except Exception:  # noqa: BLE001
        return len(s) * size * (0.64 if bold else 0.58)


def text_box(el):
    s = "".join(el.itertext())
    if not s.strip():
        return None
    size = float(el.get("font-size", 20))
    bold = int(el.get("font-weight", "400") or 400) >= 600
    w = text_width(s, size, bold)
    x, y = float(el.get("x", 0)), float(el.get("y", 0))
    anchor = el.get("text-anchor", "start")
    if anchor == "middle":
        x0 = x - w / 2
    elif anchor == "end":
        x0 = x - w
    else:
        x0 = x
    # glyph box: ascent about 0.78 em above the baseline, descent about 0.22 em below
    return (x0, y - size * 0.78, x0 + w, y + size * 0.22, s)


def seg_hits_box(x1, y1, x2, y2, box, pad=PAD):
    """Liang-Barsky clip of the segment against the box grown by pad."""
    bx0, by0, bx1, by1 = box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad
    dx, dy = x2 - x1, y2 - y1
    t0, t1 = 0.0, 1.0
    for p, q in ((-dx, x1 - bx0), (dx, bx1 - x1), (-dy, y1 - by0), (dy, by1 - y1)):
        if p == 0:
            if q < 0:
                return False
        else:
            t = q / p
            if p < 0:
                t0 = max(t0, t)
            else:
                t1 = min(t1, t)
            if t0 > t1:
                return False
    return True


def check_svg(path):
    root = ET.parse(path).getroot()
    boxes, leaders = [], []
    for el in root.iter():
        tag = el.tag.replace(NS, "")
        if tag == "text":
            b = text_box(el)
            if b:
                boxes.append(b)
        elif tag == "line" and el.get("stroke", "").upper() == LEADER and el.get("stroke-width") == "2":
            leaders.append(tuple(float(el.get(k)) for k in ("x1", "y1", "x2", "y2")))
    errors = []
    for (x1, y1, x2, y2) in leaders:
        for b in boxes:
            if re.fullmatch(r"\d{1,2}", b[4].strip()) and b[0] > 0:
                # badge numerals: only an issue when the leader passes through them, handled like any text
                pass
            if seg_hits_box(x1, y1, x2, y2, b):
                errors.append(f"leader ({x1:.0f},{y1:.0f})->({x2:.0f},{y2:.0f}) hits text {b[4]!r}")
    return errors, len(leaders), len(boxes)


def main(argv):
    target = argv[1] if len(argv) > 1 else "demos/range-path/media/powerpoint-basics-canada"
    files = sorted(glob.glob(os.path.join(target, "*.svg")))
    if not files:
        print("no svg files found in", target)
        return 1
    bad = 0
    total = 0
    for f in files:
        errs, nl, nt = check_svg(f)
        total += nl
        for e in errs:
            bad += 1
            print(f"FAIL {os.path.basename(f)}: {e}")
    print(f"checked {len(files)} figures, {total} leaders: {bad} collisions")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
