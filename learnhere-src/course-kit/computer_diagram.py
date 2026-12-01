"""Labelled drawings of Windows 11, browsers, email, PDFs and smartphones.

Callout badges sit in a reserved right-hand gutter with a short leader line.
Leaders start at the outer edge of the highlight box and run in the gutter
corridor. They never cover UI label letters. render() raises if a badge or a
leader segment would overlap or cross text.
"""
from html import escape
import math

W = 960
UI_LEFT = 48
UI_RIGHT = 860  # badges live in 876–944
GUTTER_X = 928
CHROME_H = 44
BADGE_R = 16
DARK = "#1A1A1A"
MID = "#3D3D3D"
MUTED = "#5A5A5A"
LINE = "#8A8A8A"
GRID = "#C8C8C8"
HEAD = "#F3F3F3"
TASKBAR = "#E8EEF4"
ACCENT = "#0078D4"
HILITE = "#B34700"
WHITE = "#FFFFFF"
WIN_BG = "#D7E4F2"
FONT = "Segoe UI, Arial, sans-serif"
LABEL = "Drawn to match Windows 11 and modern browsers."


def t(x, y, s, size=14, fill=DARK, weight="400", anchor="start"):
    return (f'<text x="{x:.1f}" y="{y:.1f}" font-size="{size}" fill="{fill}" font-weight="{weight}" '
            f'text-anchor="{anchor}" font-family="{FONT}">{escape(str(s))}</text>')


def _text_width(s, size):
    # Average glyph width for Segoe UI / Arial at this weight.
    return 0.56 * size * len(str(s))


def _fs(size=14, title=False):
    """Source type is at least 20 px; titles are 26 px."""
    return 26 if title else max(20, size)


def _tw(s, size=14, title=False):
    return _text_width(s, _fs(size, title))


def _text_box(x, y, s, size=14, anchor="start"):
    w = _text_width(s, size)
    if anchor == "middle":
        x0 = x - w / 2
    elif anchor == "end":
        x0 = x - w
    else:
        x0 = x
    # y is the baseline; cap-height sits roughly one em above the baseline.
    return (x0, y - size * 0.95, w, size * 1.25)



def _seg_rect_hits(x1, y1, x2, y2, box, pad=2):
    """True if the open/closed segment crosses the padded rectangle, including interior."""
    x, y, w, h = box
    x, y, w, h = x - pad, y - pad, w + 2 * pad, h + 2 * pad
    # Reject if both points are clearly outside the same side and the segment
    # does not cross; Liang–Barsky.
    dx, dy = x2 - x1, y2 - y1
    p = [-dx, dx, -dy, dy]
    q = [x1 - x, x + w - x1, y1 - y, y + h - y1]
    u0, u1 = 0.0, 1.0
    for pi, qi in zip(p, q):
        if abs(pi) < 1e-9:
            if qi < 0:
                return False
            continue
        u = qi / pi
        if pi < 0:
            if u > u1:
                return False
            if u > u0:
                u0 = u
        else:
            if u < u0:
                return False
            if u < u1:
                u1 = u
    return True


def _point_in_rect(px, py, box, pad=2):
    x, y, w, h = box
    return (x - pad) <= px <= (x + w + pad) and (y - pad) <= py <= (y + h + pad)


def _label_boxes(text_boxes, badge_boxes, r=12):
    """Text boxes that are not themselves badge squares."""
    out = []
    for box in text_boxes:
        if any(abs(box[0] - b[0]) < 0.5 and abs(box[1] - b[1]) < 0.5 for b in badge_boxes):
            continue
        if abs(box[2] - 2 * r) < 0.5 and abs(box[3] - 2 * r) < 0.5:
            continue
        out.append(box)
    return out


def _path_hits(points, boxes, pad=2, ignore=()):
    for i in range(len(points) - 1):
        x1, y1 = points[i]
        x2, y2 = points[i + 1]
        for box in boxes:
            if any(abs(box[0] - ig[0]) < 0.5 and abs(box[1] - ig[1]) < 0.5 for ig in ignore):
                continue
            if _seg_rect_hits(x1, y1, x2, y2, box, pad=pad):
                return True
    return False


def _circle_rect_hits(cx, cy, r, box, pad=2):
    x, y, w, h = box
    x, y, w, h = x - pad, y - pad, w + 2 * pad, h + 2 * pad
    nx = min(max(cx, x), x + w)
    ny = min(max(cy, y), y + h)
    return (cx - nx) ** 2 + (cy - ny) ** 2 < r * r


def _segs_proper_intersect(a, b, c, d, pad=1):
    """True if segment ab properly crosses segment cd (shared endpoints allowed)."""
    ax, ay = a; bx, by = b; cx, cy = c; dx, dy = d
    # treat as a box-padded line: also use a thin rectangle hit if almost overlapping
    def orient(px, py, qx, qy, rx, ry):
        return (qy - py) * (rx - qx) - (qx - px) * (ry - qy)
    o1 = orient(ax, ay, bx, by, cx, cy)
    o2 = orient(ax, ay, bx, by, dx, dy)
    o3 = orient(cx, cy, dx, dy, ax, ay)
    o4 = orient(cx, cy, dx, dy, bx, by)
    def same(p, q):
        return abs(p[0] - q[0]) < 0.6 and abs(p[1] - q[1]) < 0.6
    # Shared endpoints, T-junctions, and colinear overlap in a shared
    # gutter bus are not crossings. Only a proper X (interiors cross) is.
    if same(a, c) or same(a, d) or same(b, c) or same(b, d):
        return False
    if o1 == 0 or o2 == 0 or o3 == 0 or o4 == 0:
        return False
    return (o1 > 0) != (o2 > 0) and (o3 > 0) != (o4 > 0)


def _leaders_cross(path_a, path_b):
    for i in range(len(path_a) - 1):
        for j in range(len(path_b) - 1):
            if _segs_proper_intersect(path_a[i], path_a[i + 1], path_b[j], path_b[j + 1]):
                return True
    return False




CLEARANCE = 2.0


def _point_seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    if dx == 0 and dy == 0:
        return ((px - ax) ** 2 + (py - ay) ** 2) ** 0.5
    t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)
    t = max(0.0, min(1.0, t))
    qx, qy = ax + t * dx, ay + t * dy
    return ((px - qx) ** 2 + (py - qy) ** 2) ** 0.5


def _segs_intersect_or_touch(a, b, c, d):
    """Proper crossing, T-junction, shared endpoint, or colinear overlap."""
    ax, ay = a; bx, by = b; cx, cy = c; dx, dy = d
    def orient(px, py, qx, qy, rx, ry):
        return (qy - py) * (rx - qx) - (qx - px) * (ry - qy)
    def on_seg(px, py, qx, qy, rx, ry):
        return (min(px, qx) - 1e-6 <= rx <= max(px, qx) + 1e-6 and
                min(py, qy) - 1e-6 <= ry <= max(py, qy) + 1e-6)
    o1 = orient(ax, ay, bx, by, cx, cy)
    o2 = orient(ax, ay, bx, by, dx, dy)
    o3 = orient(cx, cy, dx, dy, ax, ay)
    o4 = orient(cx, cy, dx, dy, bx, by)
    if o1 == 0 and on_seg(ax, ay, bx, by, cx, cy):
        return True
    if o2 == 0 and on_seg(ax, ay, bx, by, dx, dy):
        return True
    if o3 == 0 and on_seg(cx, cy, dx, dy, ax, ay):
        return True
    if o4 == 0 and on_seg(cx, cy, dx, dy, bx, by):
        return True
    return (o1 > 0) != (o2 > 0) and (o3 > 0) != (o4 > 0)


def _segs_clearance(a, b, c, d):
    if _segs_intersect_or_touch(a, b, c, d):
        return 0.0
    return min(
        _point_seg_dist(a[0], a[1], c[0], c[1], d[0], d[1]),
        _point_seg_dist(b[0], b[1], c[0], c[1], d[0], d[1]),
        _point_seg_dist(c[0], c[1], a[0], a[1], b[0], b[1]),
        _point_seg_dist(d[0], d[1], a[0], a[1], b[0], b[1]),
    )


def _leaders_cross_strict(path_a, path_b, clearance=CLEARANCE):
    for i in range(len(path_a) - 1):
        for j in range(len(path_b) - 1):
            if _segs_clearance(path_a[i], path_a[i + 1], path_b[j], path_b[j + 1]) < clearance:
                return True
    return False



# Hand-repaired leaders for figures whose auto-routes T-junction at a
# corner vertex or run through their own label. Coordinates are on the
# 960-wide canvas and must still start on the numbered target. Each
# drawing uses unique rails, unique left-margin xs, and unique
# corridors so no two polylines touch, even at a corner vertex.
LEADER_OVERRIDES = {
    "l1-win-desktop": [
        # Start: short 500-run and mid-canvas rise at x=450 (right of the
        # heading, in the gap before the right tile column).
        # Start: down in the taskbar icon gap at x=370, jog left at y=528
        # (above Settings' 536-run), then rise at x=80.
        [(352.0, 456.0), (370.0, 456.0), (370.0, 528.0), (280.0, 528.0), (280.0, 544.0), (280.0, 560.0), (80.0, 560.0), (80.0, 8.0), (900.0, 8.0), (900.0, 199.0), (928.0, 199.0)],
        # Search climbs at x=440 (gap in both tile rows) straight to y=243.
        [(407.0, 490.0), (407.0, 516.0), (440.0, 516.0), (440.0, 243.0), (880.0, 243.0), (880.0, 300.0), (936.0, 300.0), (936.0, 243.0), (928.0, 243.0)],
        # Settings stays left of Start until below the tile labels, then
        # jogs under Search's x=440 climb at y=230 and up at x=580.
        [(96.0, 199.0), (96.0, 508.0), (260.0, 508.0), (260.0, 536.0), (268.0, 536.0), (268.0, 544.0), (276.0, 544.0), (276.0, 310.0), (430.0, 310.0), (430.0, 230.0), (912.0, 230.0), (912.0, 287.0), (928.0, 287.0)],
        # Tray goes straight up at x=853, then along y=331 to the badge.
        [(853.0, 468.0), (853.0, 331.0), (928.0, 331.0)],
    ],
    "l4-explorer": [
        None,
        [(422.2, 118.0), (422.2, 18.0), (855.0, 18.0), (855.0, 162.0), (877.0, 162.0), (928.0, 162.0)],
        None,
        None,
    ],
    "l5-onedrive": [
        [(243.0, 272.0), (243.0, 520.0), (40.0, 520.0), (40.0, 8.0), (900.0, 8.0), (900.0, 158.0), (928.0, 158.0)],
        # Path: stay right of L1's x=40 rise; unique rail y=18.
        [(264.6, 138.0), (48.0, 138.0), (48.0, 18.0), (874.0, 18.0), (874.0, 202.0), (928.0, 202.0)],
        None,
    ],
    "l5-usb-vs-cloud": [
        [(243.0, 384.0), (243.0, 510.0), (16.0, 510.0), (16.0, 8.0), (900.0, 8.0), (900.0, 118.0), (928.0, 118.0)],
        [(855.0, 226.0), (855.0, 162.0), (891.0, 162.0), (928.0, 162.0)],
        # Copy: dip below the file row, climb at 882 (does not pass y=162).
        [(236.0, 138.0), (840.0, 138.0), (840.0, 250.0), (882.0, 250.0), (882.0, 206.0), (928.0, 206.0)],
    ],
    "l6-attach": [
        # Dip below the compose-body labels at y~277.
        # Attach: 250-run stays left of L2's x=920 rise; jogs at y=280 to x=936.
        [(403.8, 250.0), (910.0, 250.0), (910.0, 280.0), (936.0, 280.0), (936.0, 218.0), (928.0, 218.0)],
        # Paperclip: unique top rail at y=192 and unique rise at x=920.
        [(839.0, 218.0), (839.0, 192.0), (920.0, 192.0), (920.0, 270.0), (924.0, 270.0), (924.0, 262.0), (928.0, 262.0)],
        [(177.0, 430.0), (177.0, 470.0), (50.0, 470.0), (50.0, 512.0), (860.0, 512.0), (860.0, 306.0), (882.0, 306.0), (928.0, 306.0)],
    ],
    "l7-browser": [
        None,
        None,
        [(815.0, 140.0), (815.0, 164.0), (882.0, 164.0), (928.0, 164.0)],
    ],
    "l9-update": [
        [(323.0, 472.0), (323.0, 510.0), (40.0, 510.0), (40.0, 8.0), (900.0, 8.0), (900.0, 234.0), (928.0, 234.0)],
        None,
        None,
    ],
    "l10-2fa": [
        None,
        None,
        # Approve: jog below the One-time-code rail at y=234, then to the
        # corridor (left of that stub) and the badge.
        # Dip below the One-time-code row so the y=250 run is not through it.
        [(260.0, 188.0), (24.0, 188.0), (24.0, 300.0), (882.0, 300.0), (882.0, 210.0), (928.0, 210.0)],
    ],
    "l11-phish": [
        # Dip below the compose-body labels at y~277.
        [(839.0, 206.0), (839.0, 350.0), (24.0, 350.0), (24.0, 8.0), (900.0, 8.0), (900.0, 130.0), (928.0, 130.0)],
        None,
        None,
    ],
    "l14-lock-habit": [
        # Start: dip and top rail so mid-canvas is free.
        [(363.0, 466.0), (363.0, 548.0), (40.0, 548.0), (40.0, 8.0), (900.0, 8.0), (900.0, 378.0), (928.0, 378.0)],
        # Power: stay above the Mail dip, rail at y=390, drop at 891.
        [(235.0, 390.0), (891.0, 390.0), (891.0, 422.0), (928.0, 422.0)],
        # Mail: dip below the power rail, climb at 882 (left of L2 stub).
        [(583.0, 500.0), (583.0, 526.0), (882.0, 526.0), (882.0, 466.0), (928.0, 466.0)],
    ],
}


class Diagram:
    def __init__(self, spec):
        self.spec = spec
        self.parts = []
        self.anchors = {}
        self.text_boxes = []
        self.badges = []
        self.leaders = []
        self.y = 0
        self.max_y = 0
        self.ui_right = UI_RIGHT

    def add(self, s):
        self.parts.append(s)

    def text(self, x, y, s, size=14, fill=DARK, weight="400", anchor="start", title=False):
        size = 26 if title else max(20, size)
        self.text_boxes.append(_text_box(x, y, s, size, anchor))
        self.add(t(x, y, s, size, fill, weight, anchor))
        self.max_y = max(self.max_y, y + 4)

    def rect(self, x, y, w, h, fill, stroke=None, sw=1, rx=0):
        st = f' stroke="{stroke}" stroke-width="{sw}"' if stroke else ""
        rxb = f' rx="{rx}"' if rx else ""
        self.add(f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" fill="{fill}"{st}{rxb}/>')
        self.max_y = max(self.max_y, y + h)

    def line(self, x1, y1, x2, y2, stroke=LINE, sw=1):
        self.add(f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="{stroke}" stroke-width="{sw}"/>')

    def mark(self, name, box):
        self.anchors[name] = box

    # ----- Windows 11 window chrome -----
    def window_chrome(self, title, x=UI_LEFT, y=16, w=None, h=None):
        w = w if w is not None else (self.ui_right - x)
        self.rect(x, y, w, CHROME_H, "#F4F4F4", LINE, 1, 6)
        self.rect(x, y + 24, w, 20, "#F4F4F4")
        self.text(x + 12, y + 30, title, 13, DARK, "600", title=True)
        self.text(x + w - 70, y + 30, "—  □  ×", 12, MUTED, "400", "middle")
        self.mark("titlebar", (x, y, w, CHROME_H))
        self.mark("title", (x + 12, y + 8, _tw(title, title=True), 28))
        return y + CHROME_H

    def taskbar(self, y, apps=None, clock="Tue 16:05"):
        x, w, h = UI_LEFT, self.ui_right - UI_LEFT, 52
        self.rect(x, y, w, h, TASKBAR, LINE, 1)
        cx = x + w / 2
        icons = ["Start", "Search", "Task view"] + list(apps or ["Edge", "File Explorer", "Mail"])
        cluster_w = 44 * len(icons)
        left = cx - cluster_w / 2
        for i, name in enumerate(icons):
            ix = left + i * 44 + 22
            self.rect(ix - 16, y + 8, 32, 36, WHITE if name != "Start" else ACCENT, None, 0, 6)
            label = {"Start": "⊞", "Search": "⌕", "Task view": "▦"}.get(name, name[0])
            fill = WHITE if name == "Start" else DARK
            self.text(ix, y + 33, label, 13, fill, "700", "middle")
            self.mark(f"icon:{name}", (ix - 16, y + 8, 32, 36))
            if name == "Start":
                self.mark("start", (ix - 16, y + 8, 32, 36))
        tray = f"Wi-Fi   Vol   {clock}"
        self.text(x + w - 10, y + 33, tray, 11, MID, "400", "end")
        tw = _tw(tray, 11)
        self.mark("tray", (x + w - 10 - tw, y + 10, tw, 32))
        self.mark("taskbar", (x, y, w, h))
        self.max_y = max(self.max_y, y + h)
        return y + h

    def start_menu(self, y, pinned=None):
        x, w, h = 80, 560, 340
        self.rect(x, y, w, h, WHITE, LINE, 1, 10)
        self.rect(x + 12, y + 12, w - 24, 36, HEAD, GRID, 1, 6)
        self.text(x + 24, y + 36, "Type here to search", 13, MUTED)
        self.mark("search", (x + 12, y + 12, w - 24, 36))
        self.text(x + 16, y + 72, "Pinned", 12, MUTED, "600")
        apps = pinned or ["Settings", "File Explorer", "Microsoft Edge", "Mail", "Word", "Excel"]
        for i, name in enumerate(apps[:6]):
            col, row = i % 3, i // 3
            ax = x + 20 + col * 176
            ay = y + 88 + row * 90
            self.rect(ax, ay, 164, 78, HEAD, GRID, 1, 8)
            self.text(ax + 82, ay + 46, name, 12, DARK, "600", "middle")
            self.mark(f"pin:{name}", (ax, ay, 164, 78))
            if name == "Settings":
                self.mark("settings-pin", (ax, ay, 164, 78))
        self.rect(x + 12, y + h - 52, 140, 36, HEAD, GRID, 1, 6)
        self.text(x + 82, y + h - 26, "Power", 12, DARK, "600", "middle")
        self.mark("power", (x + 12, y + h - 52, 140, 36))
        self.mark("start-menu", (x, y, w, h))
        self.max_y = max(self.max_y, y + h)
        return y + h

    def settings_app(self, y, category="System", items=None):
        x, w, h = UI_LEFT, self.ui_right - UI_LEFT, 520
        body_top = self.window_chrome("Settings", x, y, w)
        nav = ["Home", "System", "Bluetooth & devices", "Network & internet",
               "Personalization", "Apps", "Accounts", "Time & language",
               "Accessibility", "Privacy & security", "Windows Update"]
        nav_w = 280
        self.rect(x, body_top, nav_w, h - CHROME_H, "#F6F6F6", LINE, 1)
        yy = body_top + 32
        for name in nav:
            on = name == category
            if on:
                self.rect(x + 8, yy - 22, nav_w - 16, 32, "#D6EBFA", None, 0, 4)
            self.text(x + 16, yy, name, 13, DARK, "700" if on else "400")
            self.mark(f"nav:{name}", (x + 8, yy - 22, nav_w - 16, 32))
            if name == "Windows Update":
                self.mark("windows-update", (x + 8, yy - 22, nav_w - 16, 32))
            if name == "Network & internet":
                self.mark("network", (x + 8, yy - 22, nav_w - 16, 32))
            yy += 36
        self.mark("settings-nav", (x, body_top, nav_w, h - CHROME_H))
        px = x + nav_w
        self.rect(px, body_top, w - nav_w, h - CHROME_H, WHITE, LINE, 1)
        self.text(px + 20, body_top + 36, category, 18, DARK, "700", title=True)
        self.mark("settings-heading", (px + 20, body_top + 12, _tw(category, title=True), 32))
        rows = items or []
        ry = body_top + 64
        for i, row in enumerate(rows):
            label = row["label"] if isinstance(row, dict) else str(row)
            value = row.get("value", "") if isinstance(row, dict) else ""
            self.rect(px + 16, ry, w - nav_w - 32, 44, HEAD if i % 2 == 0 else WHITE, GRID, 1, 6)
            self.text(px + 28, ry + 30, label, 14, DARK, "600")
            if value:
                self.text(px + w - nav_w - 28, ry + 30, value, 13, MID, "400", "end")
            key = label.lower()
            self.mark(f"row:{label}", (px + 16, ry, w - nav_w - 32, 44))
            if "lock" in key:
                self.mark("lock-row", (px + 16, ry, w - nav_w - 32, 44))
            if "display" in key:
                self.mark("display-row", (px + 16, ry, w - nav_w - 32, 44))
            ry += 52
        self.mark("settings", (x, y, w, h))
        self.max_y = max(self.max_y, y + h)
        return y + h

    def explorer(self, y, path="This PC › Documents › Library", files=None):
        x, w, h = UI_LEFT, self.ui_right - UI_LEFT, 440
        body_top = self.window_chrome("File Explorer", x, y, w)
        cmds = ["New", "Cut", "Copy", "Paste", "Rename", "Share", "Delete", "Sort", "View"]
        self.rect(x, body_top, w, 44, HEAD, LINE, 1)
        cx = x + 12
        for name in cmds:
            tw = _tw(name, 12) + 20
            self.rect(cx, body_top + 6, tw, 32, WHITE, GRID, 1, 4)
            self.text(cx + tw / 2, body_top + 28, name, 12, DARK, "600", "middle")
            self.mark(f"cmd:{name}", (cx, body_top + 6, tw, 32))
            cx += tw + 6
        ay = body_top + 44
        self.rect(x, ay, w, 36, WHITE, LINE, 1)
        self.text(x + 12, ay + 25, path, 13, DARK, "600")
        self.mark("address", (x, ay, w, 36))
        self.mark("path", (x + 12, ay + 6, _tw(path, 13), 24))
        nav_w = 200
        self.rect(x, ay + 36, nav_w, h - (ay + 36 - y), "#F7F7F7", LINE, 1)
        ny = ay + 64
        for name in ["Home", "Gallery", "OneDrive", "This PC", "Documents", "Downloads", "USB (E:)"]:
            self.text(x + 16, ny, name, 13, DARK, "700" if name in path or name == "Documents" else "400")
            self.mark(f"nav:{name}", (x + 8, ny - 18, nav_w - 16, 28))
            if name == "OneDrive":
                self.mark("onedrive", (x + 8, ny - 18, nav_w - 16, 28))
            if name.startswith("USB"):
                self.mark("usb", (x + 8, ny - 18, nav_w - 16, 28))
            ny += 32
        fx = x + nav_w
        self.rect(fx, ay + 36, w - nav_w, h - (ay + 36 - y), WHITE, LINE, 1)
        self.text(fx + 12, ay + 64, "Name", 12, MUTED, "600")
        self.text(fx + 340, ay + 64, "Type", 12, MUTED, "600")
        self.text(fx + 500, ay + 64, "Size", 12, MUTED, "600")
        fy = ay + 80
        for i, item in enumerate(files or []):
            name = item["name"] if isinstance(item, dict) else str(item)
            typ = item.get("type", "") if isinstance(item, dict) else ""
            size = item.get("size", "") if isinstance(item, dict) else ""
            self.text(fx + 12, fy + 22, name, 13, DARK, "600")
            if typ:
                self.text(fx + 340, fy + 22, typ, 13, MID)
            if size:
                self.text(fx + 500, fy + 22, size, 13, MID)
            self.mark(f"file:{name}", (fx + 8, fy, w - nav_w - 16, 32))
            fy += 36
        self.mark("files", (fx, ay + 36, w - nav_w, h - (ay + 36 - y)))
        self.mark("explorer", (x, y, w, h))
        self.max_y = max(self.max_y, y + h)
        return y + h

    def lock_screen(self, y, clock="16:05", date="Tuesday, 1 December", hint="Press Ctrl+Alt+Delete or Win+L from the desktop to lock."):
        x, w, h = UI_LEFT, self.ui_right - UI_LEFT, 320
        self.rect(x, y, w, h, "#1B3A4B", None, 0, 8)
        self.text(x + w / 2, y + 100, clock, 40, WHITE, "700", "middle")
        self.text(x + w / 2, y + 140, date, 16, WHITE, "400", "middle")
        self.mark("clock", (x + w / 2 - 100, y + 60, 200, 60))
        self.rect(x + w / 2 - 90, y + 190, 180, 40, "#2B5A70", None, 0, 16)
        self.text(x + w / 2, y + 218, "Sign in", 14, WHITE, "600", "middle")
        self.mark("sign-in", (x + w / 2 - 90, y + 190, 180, 40))
        self.mark("lock-screen", (x, y, w, h))
        self.max_y = max(self.max_y, y + h)
        return y + h

    def browser(self, y, tabs=None, url="https://www.canada.ca", title="Canada.ca"):
        x, w, h = UI_LEFT, self.ui_right - UI_LEFT, 360
        tabs = tabs or [{"title": title, "active": True}, {"title": "Job Bank"}, {"title": "New tab"}]
        self.rect(x, y, w, 44, "#E6E6E6", LINE, 1)
        tx = x + 8
        for i, tab in enumerate(tabs):
            label = tab["title"] if isinstance(tab, dict) else str(tab)
            active = tab.get("active") if isinstance(tab, dict) else (i == 0)
            tw = max(110, _tw(label, 12) + 32)
            self.rect(tx, y + 6, tw, 36, WHITE if active else "#E6E6E6", LINE if active else None, 1, 6)
            self.text(tx + 12, y + 30, label, 12, DARK, "700" if active else "400")
            self.mark(f"tab:{label}", (tx, y + 6, tw, 36))
            if active:
                self.mark("active-tab", (tx, y + 6, tw, 36))
            tx += tw + 4
        self.mark("tabs", (x, y, w, 44))
        self.rect(x, y + 44, w, 44, WHITE, LINE, 1)
        self.rect(x + 90, y + 50, w - 220, 32, HEAD, GRID, 1, 12)
        lock = "🔒 " if str(url).startswith("https://") else ""
        self.text(x + 108, y + 73, lock + url, 13, DARK, "600")
        self.mark("address", (x + 90, y + 50, w - 220, 32))
        self.mark("url", (x + 108, y + 52, _tw(lock + url, 13), 28))
        self.text(x + 22, y + 73, "←  →  ↻", 13, MID)
        self.mark("reload", (x + 12, y + 50, 70, 32))
        self.text(x + w - 24, y + 73, "☆  ⤓", 13, MID, "400", "end")
        self.mark("star", (x + w - 80, y + 50, 32, 32))
        self.mark("downloads", (x + w - 44, y + 50, 32, 32))
        self.rect(x, y + 88, w, h - 88, WHITE, LINE, 1)
        self.text(x + 24, y + 130, title, 20, DARK, "700", title=True)
        self.mark("page-title", (x + 24, y + 104, _tw(title, title=True), 32))
        self.mark("browser", (x, y, w, h))
        self.max_y = max(self.max_y, y + h)
        return y + h

    def mail(self, y, to="", subject="", attach=None, body_lines=None):
        x, w, h = UI_LEFT, self.ui_right - UI_LEFT, 420
        body_top = self.window_chrome("Mail — New message", x, y, w)
        self.rect(x, body_top, w, h - CHROME_H, WHITE, LINE, 1)
        rows = [("To", to or ""), ("Cc", ""), ("Subject", subject or "")]
        ry = body_top + 16
        label_w = 120
        for label, value in rows:
            self.text(x + 16, ry + 24, label, 13, MUTED, "600")
            self.rect(x + label_w, ry, w - label_w - 24, 36, HEAD if not value else WHITE, GRID, 1, 4)
            if value:
                self.text(x + label_w + 10, ry + 25, value, 13, DARK, "600")
            self.mark(f"field:{label}", (x + label_w, ry, w - label_w - 24, 36))
            ry += 44
        self.mark("subject", self.anchors["field:Subject"])
        self.mark("to", self.anchors["field:To"])
        files = attach or []
        self.text(x + 16, ry + 24, "Attachments", 13, MUTED, "600")
        ax = x + label_w
        if files:
            for name in files:
                tw = _tw(name, 12) + 20
                self.rect(ax, ry, tw, 32, "#E8F3FB", ACCENT, 1, 6)
                self.text(ax + 10, ry + 22, name, 12, DARK, "600")
                self.mark(f"attach:{name}", (ax, ry, tw, 32))
                ax += tw + 8
        else:
            self.text(x + label_w + 8, ry + 24, "None", 13, MUTED)
        self.mark("attachments", (x + label_w, ry, w - label_w - 24, 36))
        ry += 52
        for line in (body_lines or ["(Message body)"]):
            self.text(x + 16, ry, line, 13, DARK)
            ry += 28
        self.rect(x + 16, y + h - 48, 110, 32, ACCENT, None, 0, 4)
        self.text(x + 71, y + h - 26, "Send", 13, WHITE, "700", "middle")
        self.mark("send", (x + 16, y + h - 48, 110, 32))
        self.mark("mail", (x, y, w, h))
        self.max_y = max(self.max_y, y + h)
        return y + h

    def phone(self, y, title="Settings", items=None, time="16:05"):
        x, w, h = 240, 400, 600
        self.rect(x, y, w, h, "#111111", None, 0, 36)
        self.rect(x + 10, y + 10, w - 20, h - 20, WHITE, None, 0, 28)
        self.rect(x + 10, y + 10, w - 20, 36, WHITE)
        self.text(x + 28, y + 36, time, 12, DARK, "600")
        self.text(x + w - 28, y + 36, "5G  80%", 11, MID, "400", "end")
        self.mark("status", (x + 10, y + 10, w - 20, 36))
        self.text(x + w / 2, y + 80, title, 18, DARK, "700", "middle", title=True)
        self.mark("phone-title", (x + 40, y + 52, w - 80, 36))
        iy = y + 108
        for item in (items or ["Wi-Fi", "Bluetooth", "Display & brightness", "Sound", "Lock screen"]):
            name = item["name"] if isinstance(item, dict) else str(item)
            value = item.get("value", "") if isinstance(item, dict) else ""
            row_h = 56
            self.rect(x + 24, iy, w - 48, row_h, HEAD, None, 0, 8)
            if value and _tw(name, 14) + _tw(value, 13) > w - 80:
                self.text(x + 36, iy + 24, name, 14, DARK, "600")
                self.text(x + 36, iy + 46, value, 13, MID, "400")
            else:
                self.text(x + 36, iy + 36, name, 14, DARK, "600")
                if value:
                    self.text(x + w - 36, iy + 36, value, 13, MID, "400", "end")
            self.mark(f"row:{name}", (x + 24, iy, w - 48, row_h))
            if "Wi-Fi" in name or name == "Wi-Fi":
                self.mark("wifi-row", (x + 24, iy, w - 48, row_h))
            if "Lock" in name:
                self.mark("lock-row", (x + 24, iy, w - 48, row_h))
            iy += 68
        self.rect(x + w / 2 - 40, y + h - 36, 80, 6, "#CCCCCC", None, 0, 3)
        self.mark("phone", (x, y, w, h))
        self.max_y = max(self.max_y, y + h)
        return y + h

    def wifi_list(self, y, networks=None):
        x, w, h = UI_LEFT + 60, 640, 360
        self.rect(x, y, w, 44, ACCENT, None, 0, 8)
        self.rect(x, y + 24, w, 20, ACCENT)
        self.text(x + 16, y + 30, "Wi-Fi", 16, WHITE, "700", title=True)
        self.mark("wifi-title", (x, y, w, 44))
        self.rect(x, y + 44, w, h - 44, WHITE, LINE, 1)
        yy = y + 68
        for net in (networks or []):
            name = net["name"] if isinstance(net, dict) else str(net)
            extra = net.get("extra", "") if isinstance(net, dict) else ""
            secure = net.get("secure", True) if isinstance(net, dict) else True
            self.rect(x + 12, yy, w - 24, 48, HEAD, None, 0, 6)
            lock = "🔒 " if secure else "Open · "
            self.text(x + 24, yy + 32, lock + name, 14, DARK, "600")
            if extra:
                self.text(x + w - 24, yy + 32, extra, 12, MID, "400", "end")
            self.mark(f"net:{name}", (x + 12, yy, w - 24, 48))
            yy += 56
        self.mark("wifi-list", (x, y, w, h))
        self.max_y = max(self.max_y, y + h)
        return y + h

    def pdf_form(self, y, title="Hall booking form", number="", fields=None):
        x, w, h = UI_LEFT + 60, 640, 420
        self.rect(x, y, w, h, "#F2F2F2", LINE, 1)
        self.rect(x + 20, y + 16, w - 40, h - 32, WHITE, LINE, 1)
        self.text(x + w / 2, y + 56, title, 18, DARK, "700", "middle", title=True)
        self.mark("form-title", (x + 40, y + 28, w - 80, 36))
        if number:
            self.text(x + 36, y + 88, number, 12, MUTED, "600")
            nw = _tw(number, 12)
            self.mark("form-number", (x + 36, y + 68, nw, 28))
        fy = y + 116
        for field in (fields or []):
            label = field["label"] if isinstance(field, dict) else str(field)
            value = field.get("value", "") if isinstance(field, dict) else ""
            self.text(x + 36, fy, label, 13, MID, "600")
            self.rect(x + 36, fy + 8, w - 92, 32, WHITE, LINE, 1)
            if value:
                self.text(x + 44, fy + 31, value, 13, DARK, "600")
            self.mark(f"field:{label}", (x + 36, fy + 8, w - 92, 32))
            fy += 56
        self.mark("pdf", (x, y, w, h))
        self.max_y = max(self.max_y, y + h)
        return y + h

    def task_manager(self, y, apps=None):
        x, w, h = UI_LEFT, self.ui_right - UI_LEFT, 340
        body_top = self.window_chrome("Task Manager", x, y, w)
        self.rect(x, body_top, w, h - CHROME_H, WHITE, LINE, 1)
        self.text(x + 16, body_top + 32, "Processes", 14, DARK, "700", title=True)
        self.mark("processes", (x + 16, body_top + 8, _tw("Processes", title=True), 32))
        self.text(x + 16, body_top + 68, "Name", 12, MUTED, "600")
        self.text(x + 420, body_top + 68, "CPU", 12, MUTED, "600")
        self.text(x + 540, body_top + 68, "Memory", 12, MUTED, "600")
        yy = body_top + 84
        for app in (apps or [{"name": "Microsoft Edge", "cpu": "12%", "mem": "410 MB"},
                             {"name": "File Explorer", "cpu": "2%", "mem": "80 MB"},
                             {"name": "Mail", "cpu": "1%", "mem": "95 MB"}]):
            self.text(x + 16, yy + 22, app["name"], 13, DARK, "600")
            self.text(x + 420, yy + 22, app.get("cpu", ""), 13, MID)
            self.text(x + 540, yy + 22, app.get("mem", ""), 13, MID)
            self.mark(f"proc:{app['name']}", (x + 12, yy, w - 24, 32))
            yy += 40
        self.rect(x + w - 150, y + h - 48, 130, 32, ACCENT, None, 0, 4)
        self.text(x + w - 85, y + h - 26, "End task", 13, WHITE, "700", "middle")
        self.mark("end-task", (x + w - 150, y + h - 48, 130, 32))
        self.mark("task-manager", (x, y, w, h))
        self.max_y = max(self.max_y, y + h)
        return y + h

    def devices(self, y, items=None):
        x, w = UI_LEFT, self.ui_right - UI_LEFT
        items = items or [
            {"name": "Desktop", "note": "Stays on a desk"},
            {"name": "Laptop", "note": "Built-in screen"},
            {"name": "Tablet", "note": "Mostly touch"},
            {"name": "Smartphone", "note": "A small computer"},
        ]
        box_w = 190
        gap = 16
        total = len(items) * box_w + (len(items) - 1) * gap
        left = x + (w - total) / 2
        h = 200
        for i, item in enumerate(items):
            bx = left + i * (box_w + gap)
            self.rect(bx, y, box_w, h, WHITE, LINE, 1, 10)
            if item["name"] == "Desktop":
                self.rect(bx + 50, y + 24, 90, 60, HEAD, LINE, 1, 2)
                self.rect(bx + 84, y + 84, 22, 12, GRID)
                self.rect(bx + 60, y + 96, 70, 8, LINE)
            elif item["name"] == "Laptop":
                self.rect(bx + 44, y + 28, 102, 58, HEAD, LINE, 1, 2)
                self.rect(bx + 34, y + 86, 122, 16, GRID, LINE, 1, 2)
            elif item["name"] == "Tablet":
                self.rect(bx + 60, y + 20, 70, 100, HEAD, LINE, 1, 8)
            else:
                self.rect(bx + 70, y + 20, 50, 100, HEAD, LINE, 1, 10)
            self.text(bx + box_w / 2, y + 148, item["name"], 14, DARK, "700", "middle")
            self.text(bx + box_w / 2, y + 176, item.get("note", ""), 11, MUTED, "400", "middle")
            self.mark(f"device:{item['name']}", (bx, y, box_w, h))
        self.mark("devices", (left, y, total, h))
        self.max_y = max(self.max_y, y + h)
        return y + h

    def dialog(self, y, title, rows=None, buttons=None):
        x, w = UI_LEFT + 60, 660
        parsed = []
        for row in (rows or []):
            if isinstance(row, tuple):
                label, value = row
            elif isinstance(row, dict):
                label, value = row.get("label", ""), row.get("value", "")
            else:
                label, value = str(row), ""
            parsed.append((label, value))
        max_label = max([_tw(lb, 13) for lb, _ in parsed] + [80])
        max_value = max([_tw(str(v), 13) for _, v in parsed if v] + [0])
        stack = max_label > 220 or max_value > (w - 60 - max(160, max_label + 16))
        row_h = 72 if stack else 48
        h = 64 + row_h * max(1, len(parsed)) + 64
        self.rect(x, y, w, 44, ACCENT, None, 0, 6)
        self.rect(x, y + 24, w, 20, ACCENT)
        self.text(x + 16, y + 30, title, 15, WHITE, "700", title=True)
        self.mark("dialog-title", (x, y, w, 44))
        self.rect(x, y + 44, w, h - 44, WHITE, LINE, 1)
        yy = y + 68
        for label, value in parsed:
            if stack:
                self.text(x + 20, yy + 18, label, 13, MUTED, "600")
                box = (x + 20, yy + 24, w - 50, 32)
                self.rect(*box, HEAD if not value else WHITE, GRID, 1, 4)
                if value:
                    self.text(x + 28, yy + 46, value, 13, DARK, "600")
                self.mark(f"row:{label}", box)
            else:
                label_col = max(160, max_label + 16)
                self.text(x + 20, yy + 24, label, 13, MUTED, "600")
                lw = _tw(label, 13)
                if x + 20 + lw > x + 16 + label_col:
                    raise ValueError(f"dialog label {label!r} is wider than its column")
                box = (x + 16 + label_col, yy, w - 36 - label_col, 32)
                self.rect(*box, HEAD if not value else WHITE, GRID, 1, 4)
                if value:
                    self.text(box[0] + 8, yy + 24, value, 13, DARK, "600")
                self.mark(f"row:{label}", box)
            yy += row_h
        btns = buttons or ["Cancel", "OK"]
        bx = x + w - 16
        by = y + h - 48
        if by < yy + 8:
            raise ValueError("dialog buttons overlap rows")
        for name in reversed(btns):
            tw = max(88, _tw(name, 13) + 28)
            bx -= tw
            fill = ACCENT if name in ("OK", "Save", "Connect", "Send") else HEAD
            fg = WHITE if fill == ACCENT else DARK
            self.rect(bx, by, tw, 32, fill, None if fill == ACCENT else GRID, 1, 4)
            self.text(bx + tw / 2, by + 22, name, 13, fg, "700", "middle")
            self.mark(f"button:{name}", (bx, by, tw, 32))
            bx -= 10
        self.mark("dialog", (x, y, w, h))
        self.max_y = max(self.max_y, y + h)
        return y + h

    def mac_desktop(self, y, apps=None):
        x, w, h = UI_LEFT, self.ui_right - UI_LEFT, 320
        self.rect(x, y, w, 32, "#F5F5F5", LINE, 1)
        self.text(x + 16, y + 22, "  Finder  File  Edit  View  Go  Window  Help", 12, DARK, "600")
        self.mark("menu-bar", (x, y, w, 32))
        self.mark("apple-menu", (x + 12, y + 2, 28, 28))
        self.rect(x, y + 32, w, h - 32, WIN_BG, LINE, 1)
        dock_apps = apps or ["Finder", "Safari", "Mail", "Settings", "Trash"]
        dw = 56 * len(dock_apps) + 20
        dx = x + (w - dw) / 2
        dy = y + h - 64
        self.rect(dx, dy, dw, 52, "#F8F8F8", LINE, 1, 10)
        for i, name in enumerate(dock_apps):
            ax = dx + 14 + i * 56
            self.rect(ax, dy + 8, 44, 36, HEAD, GRID, 1, 6)
            self.text(ax + 22, dy + 32, name[0], 13, DARK, "700", "middle")
            self.mark(f"dock:{name}", (ax, dy + 8, 44, 36))
        self.mark("dock", (dx, dy, dw, 52))
        self.mark("mac-desktop", (x, y, w, h))
        self.max_y = max(self.max_y, y + h)
        return y + h

    def caption_and_steps(self, y):
        cap = self.spec.get("caption") or ""
        steps = self.spec.get("steps") or []
        yy = y + 64  # leave a unique-lane band between the UI and the caption
        cap_size = _fs(20)
        if cap:
            max_w = UI_RIGHT - UI_LEFT - 12
            line = ""
            for word in str(cap).split():
                trial = (line + " " + word).strip()
                if _text_width(trial, cap_size) > max_w and line:
                    self.text(UI_LEFT, yy, line, 20, MUTED)
                    yy += 28
                    line = word
                else:
                    line = trial
            if line:
                self.text(UI_LEFT, yy, line, 20, MUTED)
                yy += 32
        step_size = _fs(20)
        for step in steps:
            max_w = UI_RIGHT - UI_LEFT - 12
            line = ""
            for word in str(step).split():
                trial = (line + " " + word).strip()
                if _text_width(trial, step_size) > max_w and line:
                    self.text(UI_LEFT, yy, line, 20, DARK)
                    yy += 28
                    line = word
                else:
                    line = trial
            if line:
                self.text(UI_LEFT, yy, line, 20, DARK)
                yy += 30
        self.max_y = max(self.max_y, yy)
        return yy

    def callouts(self, canvas_h):
        callouts = self.spec.get("callouts") or []
        if not callouts:
            return
        r = BADGE_R
        used = []
        leaders = []
        self.badges = []
        self.leaders = []
        n = len(callouts)
        prefer_ys = []
        for c in callouts:
            x, y, w, h = self.anchors[c["target"]]
            prefer_ys.append(y + h / 2)
        slot_span = 44
        cluster_top = min(prefer_ys) if prefer_ys else 28
        ui_bottom = max((box[1] + box[3] for box in self.anchors.values()), default=0)
        caption_top = min(
            (box[1] for box in self.text_boxes if box[1] >= ui_bottom + 6),
            default=canvas_h,
        )
        needed = (n - 1) * slot_span
        # Prefer stacking badges below the UI so their stubs do not cut
        # later corridor drops through the drawing.
        if ui_bottom + 20 + needed < caption_top - 16:
            start_y = ui_bottom + 20
        elif cluster_top + needed < canvas_h - 26:
            start_y = max(28, min(cluster_top, canvas_h - 26 - needed))
        else:
            start_y = max(26, canvas_h - 26 - needed)
        default_slots = [start_y + i * slot_span for i in range(n)]

        def _overlaps(a, b, pad=2):
            return not (a[0] + a[2] + pad < b[0] or b[0] + b[2] + pad < a[0]
                        or a[1] + a[3] + pad < b[1] or b[1] + b[3] + pad < a[1])

        def routing_boxes(target_key):
            """Letters on a *different* numbered control, and the highlight
            boxes of those controls, are barriers. This keeps a leader off a
            form number, a title bar, or a wide row it does not point to.
            """
            target_box = self.anchors[target_key]
            other = []
            for c in callouts:
                if c["target"] == target_key:
                    continue
                if c["target"] in self.anchors:
                    ox, oy, ow, oh = self.anchors[c["target"]]
                    # Inflate past the drawn highlight so a leader cannot graze
                    # the side of a neighbouring title or form-number box.
                    other.append((ox - 10, oy - 10, ow + 20, oh + 20))
            out = []
            for box in self.text_boxes:
                if box[1] >= ui_bottom + 6:
                    continue
                if _overlaps(box, target_box, pad=4):
                    continue
                # Every UI label is a barrier, not only letters on another
                # numbered control, so a leader cannot cut through a neighbouring
                # tab, the clock, or Recycle Bin on the way around.
                out.append(box)
            out.extend(other)
            return out

        def on_target(px, py, box, pad=8):
            x, y, w, h = box
            return (x - pad <= px <= x + w + pad) and (y - pad <= py <= y + h + pad)

        def start_candidates_for(boxes, box, prefer_y):
            x, y, w, h = box
            pts = []
            # Right, top, bottom and left edges of the target only — never a
            # free-floating point in the gutter or in a neighbouring card.
            for sy in (prefer_y, y + 6, y + h - 6, y + h * 0.3, y + h * 0.7):
                pts.append((x + w + 3, sy))
            for sx in (x + w / 2, x + w - 8, x + 8):
                pts.append((sx, y - 4))
                pts.append((sx, y + h + 4))
            pts.append((x - 4, prefer_y))
            clear, seen = [], set()
            for px, py in pts:
                key = (round(px, 1), round(py, 1))
                if key in seen:
                    continue
                seen.add(key)
                if not on_target(px, py, box, pad=8):
                    continue
                if any(_point_in_rect(px, py, ob, pad=2) for ob in boxes):
                    continue
                clear.append((px, py))
            return clear or [(x + w + 3, prefer_y)]

        def compact_path(path):
            out = [path[0]]
            for pt in path[1:]:
                if abs(pt[0] - out[-1][0]) > 0.2 or abs(pt[1] - out[-1][1]) > 0.2:
                    out.append(pt)
            return out

        def gutter_verticals(path):
            segs = []
            for a, b in zip(path, path[1:]):
                if abs(a[0] - b[0]) < 1.2 and min(a[0], b[0]) >= UI_RIGHT - 1:
                    segs.append((round(a[0], 1), min(a[1], b[1]), max(a[1], b[1])))
            return segs

        def vertical_segs(path):
            segs = []
            for a, b in zip(path, path[1:]):
                if abs(a[0] - b[0]) < 1.2:
                    y0, y1 = sorted((a[1], b[1]))
                    if y1 - y0 < 4:
                        continue
                    segs.append((round((a[0] + b[0]) / 2, 1), y0, y1))
            return segs

        def shares_vertical_trunk(path_a, path_b):
            for x1, a0, a1 in vertical_segs(path_a):
                for x2, b0, b1 in vertical_segs(path_b):
                    if abs(x1 - x2) < 1.2 and not (a1 <= b0 + 0.6 or b1 <= a0 + 0.6):
                        return True
            return False

        def horizontal_segs(path):
            segs = []
            for a, b in zip(path, path[1:]):
                if abs(a[1] - b[1]) < 1.2:
                    x0, x1 = sorted((a[0], b[0]))
                    if x1 - x0 < 4:
                        continue
                    segs.append((round((a[1] + b[1]) / 2, 1), x0, x1))
            return segs

        def shares_horizontal_rail(path_a, path_b):
            # Overlapping horizontals closer than 10px cannot be told apart.
            for y1, a0, a1 in horizontal_segs(path_a):
                for y2, b0, b1 in horizontal_segs(path_b):
                    if abs(y1 - y2) < 10 - 0.01 and not (a1 <= b0 + 0.6 or b1 <= a0 + 0.6):
                        return True
            return False

        def shares_rail(path_a, path_b):
            return shares_vertical_trunk(path_a, path_b) or shares_horizontal_rail(path_a, path_b)

        def is_orthogonal(path):
            for a, b in zip(path, path[1:]):
                if abs(a[0] - b[0]) > 0.6 and abs(a[1] - b[1]) > 0.6:
                    return False
            return True

        def shares_gutter_x(path, prior_leaders):
            mine = {gx for gx, _, _ in gutter_verticals(path)}
            for prev in prior_leaders:
                for gx, _, _ in gutter_verticals(prev):
                    if gx in mine:
                        return True
            return False

        def blocks_later_rails(path, index):
            """Do not stab a later leader's reserved rail. Each later leader
            reserves the horizontal from its preferred rise x to its corridor
            at its unique rail_y — not the full width — so a left-side or
            mid-target rise is legal when it stays off that segment.
            """
            if index >= n - 1:
                return False
            reserved = []
            for j in range(index + 1, n):
                rx = pref_rise[j]
                cx = corridors[j]
                ry = rail_ys[j]
                # Keep the reservation short and in the gutter so a mid-canvas
                # rise or an earlier (lefter) corridor drop does not get
                # treated as stabbing a full-width later rail.
                x0 = min(cx, max(rx, cx - 6, UI_RIGHT - 4))
                reserved.append((ry, min(x0, cx), max(x0, cx)))
            for a, b in zip(path, path[1:]):
                if abs(a[0] - b[0]) <= 1.2:
                    x = a[0]
                    y0, y1 = sorted((a[1], b[1]))
                    for ry, x0, x1 in reserved:
                        if y0 - 0.6 < ry < y1 + 0.6 and not (x < x0 - 1.2 or x > x1 + 1.2):
                            return True
                elif abs(a[1] - b[1]) <= 1.2:
                    y = a[1]
                    xa, xb = sorted((a[0], b[0]))
                    for ry, x0, x1 in reserved:
                        if abs(y - ry) < 1.2 and not (xb < x0 - 0.6 or xa > x1 + 0.6):
                            return True
            return False

        def bars_later_corridor(path, index):
            """A mid-height horizontal may not run across a later corridor
            (that later leader still has to drop there). Travelling past
            later corridors is only allowed on THIS leader's unique rail_y.
            """
            later_cxs = [corridors[j] for j in range(index + 1, n)]
            if not later_cxs:
                return False
            my_rail = rail_ys[index]
            stub_y = path[-1][1] if path else None
            for a, b in zip(path, path[1:]):
                if abs(a[1] - b[1]) > 1.2:
                    continue
                y = a[1]
                if abs(y - my_rail) < 1.2:
                    continue
                # The final badge stub must cross later (righter) corridors;
                # later drops are responsible for not stabbing this stub_y.
                if stub_y is not None and abs(y - stub_y) < 1.2:
                    continue
                x0, x1 = sorted((a[0], b[0]))
                for cx in later_cxs:
                    if x0 - 1.2 <= cx <= x1 + 1.2:
                        return True
            return False

        def uses_reserved_left_highway(path, index):
            """Leave the left-margin full-height rise free so a later target
            on the left (e.g. Settings in the Start menu) can escape.
            Later targets that sit mid-canvas or to the right do not need it.
            """
            if index >= n - 1:
                return False
            later_left = min((anchor_boxes[j][0] for j in range(index + 1, n)), default=W)
            if later_left > 200:
                return False
            for a, b in zip(path, path[1:]):
                if abs(a[0] - b[0]) <= 1.2 and a[0] <= 80 and abs(a[1] - b[1]) > 80:
                    return True
            return False

        def stabs_earlier_stubs(path, index):
            """Later corridor drops must not cut through an earlier badge
            stub (the horizontal from that badge's corridor to the badge).
            """
            for j in range(index):
                if j >= len(used):
                    break
                jx, jy = used[j]
                jcx = corridors[j]
                stub_x0, stub_x1 = min(jcx, jx), max(jcx, jx)
                for a, b in zip(path, path[1:]):
                    if abs(a[0] - b[0]) > 1.2:
                        continue
                    x = a[0]
                    y0, y1 = sorted((a[1], b[1]))
                    if y0 - 0.6 < jy < y1 + 0.6 and not (x < stub_x0 - 1.2 or x > stub_x1 + 1.2):
                        return True
            return False

        def try_route(bx, by, corridor_x, start, boxes, prior_leaders, target_box, index, y_rank_i, allow_dip=False, rail_y=12):
            """Unique top rail per leader (rail_y, >=10px apart), unique rise x,
            and a unique gutter corridor per badge. Leftmost targets get the
            highest rail so their long horizontals stay above later rise
            verticals and never share a rail.
            """
            badge = (bx, by)
            sx, sy = start
            bus_y = rail_y
            tx, ty, tw, th = target_box
            clear_xs = [pref_rise[index], corridor_x, sx]
            if y_rank_i < len(right_band):
                clear_xs.append(right_band[y_rank_i])
            clear_xs.extend(right_band)
            # Gaps between gutter corridors: a later leader can rise here
            # without stabbing an earlier rail, or being stabbed by one.
            clear_xs.extend(gap_xs)
            clear_xs.extend([tx + tw + 16, tx + tw + 32, tx + tw + 48,
                             (tx + tw + UI_RIGHT) / 2, UI_RIGHT - 8])
            for k in range(1, 8):
                clear_xs.append(tx + tw + 8 + k * 10)
                clear_xs.append(UI_RIGHT - 4 - k * 8)
            # Left-margin risers last, so a top-edge start goes up instead of
            # skimming left across neighbouring tabs.
            if y_rank_i < len(left_band):
                clear_xs.append(left_band[y_rank_i])
            clear_xs.extend(left_band)
            clear_xs.extend([tx - 16, tx - 32])
            for k in range(1, 8):
                clear_xs.append(tx - 8 - k * 10)
            seen = set()
            candidates = []
            def add_path(points):
                path = compact_path(points)
                key = tuple((round(px, 1), round(py, 1)) for px, py in path)
                if key in seen:
                    return
                seen.add(key)
                candidates.append(path)

            # Direct lane to this corridor at the start y, plus a rise that
            # stays left of later corridors then travels on the unique rail.
            later_min = min([corridors[j] for j in range(index + 1, n)], default=corridor_x)
            safe_rise = min(later_min - 8, corridor_x)
            add_path([start, (corridor_x, sy), (corridor_x, by), badge])
            add_path([start, (sx, sy), (safe_rise, sy), (safe_rise, bus_y),
                      (corridor_x, bus_y), (corridor_x, by), badge])
            add_path([start, (safe_rise, sy), (safe_rise, bus_y),
                      (corridor_x, bus_y), (corridor_x, by), badge])
            add_path([start, (pref_rise[index], sy), (pref_rise[index], bus_y),
                      (corridor_x, bus_y), (corridor_x, by), badge])

            # One unique bottom lane per leader (>=12px apart) so later
            # leaders are not forced to share an earlier dip rail.
            extra_ys = [ui_bottom + 16 + index * 12]
            extra_ys.extend([ui_bottom + 16 + k * 12 for k in range(n)])
            extra_ys.extend([ui_bottom + 10 + k * 8 for k in range(10)])
            extra_ys.extend([by, sy, ty + th + 16, ty + th + 28, ty - 16])
            for _jx, jy in used:
                extra_ys.extend([jy + 12, jy - 12, jy + 20, jy - 20, (jy + by) / 2])
            earlier_cx = min([corridors[j] for j in range(index)], default=corridor_x)
            later_min = min([corridors[j] for j in range(index + 1, n)], default=corridor_x)
            safe_gutter = min(later_min - 8, UI_RIGHT + 10)
            rise_xs = {sx, earlier_cx - 8, 24, UI_RIGHT - 8, UI_RIGHT + 10, safe_gutter, corridor_x}
            seen_uy = set()
            for uy in extra_ys:
                if not (8 <= uy <= caption_top - 8):
                    continue
                key = round(uy, 1)
                if key in seen_uy:
                    continue
                seen_uy.add(key)
                add_path([start, (sx, uy), (corridor_x, uy), (corridor_x, by), badge])
                add_path([start, (corridor_x, sy), (corridor_x, uy), (corridor_x, by), badge])
                for rx in rise_xs:
                    add_path([
                        start, (rx, sy), (rx, uy), (corridor_x, uy),
                        (corridor_x, by), badge
                    ])
                    # Drop to this badge on a safe-gutter x (left of later
                    # stubs) instead of a full-height rise on the corridor.
                    add_path([
                        start, (sx, uy), (rx, uy), (rx, by),
                        (corridor_x, by), badge
                    ])

            used_cx = set()
            for cx in clear_xs:
                if cx < 8 or cx > GUTTER_X - r - 2:
                    continue
                k = round(cx, 1)
                if k in used_cx:
                    continue
                used_cx.add(k)
                add_path([
                    start, (cx, sy), (cx, bus_y), (corridor_x, bus_y),
                    (corridor_x, by), badge
                ])
            # Shallow dip below the UI (still above the caption), then right
            # and up. Used when the taskbar is blocked on both sides (clock
            # to the right, other icons to the left).
            if allow_dip:
                dip_ys = [ui_bottom + 10 + k * 8 for k in range(6)]
                dip_ys.extend([ty + th + 16, sy + 20, sy + 36])
                dip_cxs = []
                dip_cxs.extend(right_band)
                dip_cxs.extend(used_cx)
                dip_cxs.extend(left_band)
                for dip in dip_ys:
                    if dip > caption_top - 8 or dip < ty + th - 2:
                        continue
                    seen_cx = set()
                    for cx in dip_cxs:
                        k = round(cx, 1)
                        if k in seen_cx or cx < 8 or cx > GUTTER_X - r - 2:
                            continue
                        seen_cx.add(k)
                        add_path([
                            start, (sx, dip), (cx, dip), (cx, bus_y),
                            (corridor_x, bus_y), (corridor_x, by), badge
                        ])
            good = []
            for path in candidates:
                if not is_orthogonal(path):
                    continue
                if not on_target(path[0][0], path[0][1], target_box, pad=8):
                    continue
                if abs(path[-1][0] - bx) > 0.6 or abs(path[-1][1] - by) > 0.6:
                    continue
                if interior_over_caption(path):
                    continue
                # Never run a horizontal through the inside of the target
                # (e.g. a right-edge start heading to a left-margin riser).
                ox, oy, ow, oh = target_box
                if ow > 8 and oh > 8:
                    own_inner = (ox + 3, oy + 3, ow - 6, oh - 6)
                    if _path_hits(path, [own_inner], pad=0, ignore=()):
                        continue
                if _path_hits(path, boxes, pad=2, ignore=()):
                    continue
                if any(_leaders_cross(path, prev) for prev in prior_leaders):
                    continue
                if any(shares_rail(path, prev) for prev in prior_leaders):
                    continue
                if shares_gutter_x(path, prior_leaders):
                    continue
                if blocks_later_rails(path, index):
                    continue
                if bars_later_corridor(path, index):
                    continue
                if uses_reserved_left_highway(path, index):
                    continue
                if stabs_earlier_stubs(path, index):
                    continue
                # A rise just outside another numbered box (but not in the
                # reserved left margin, and not already to the right of every
                # control) grazes that box. Force those leaders further out.
                too_close = False
                tx, ty, tw, th = target_box
                others_h = [b for key, b in all_highlights if key != callouts[index]["target"]]
                left_all = min((b[0] for b in others_h), default=UI_LEFT)
                right_all = max((b[0] + b[2] for b in others_h), default=UI_RIGHT)
                for a, b in zip(path, path[1:]):
                    if abs(a[0] - b[0]) > 1.2:
                        continue
                    x = a[0]
                    if tx - 4 <= x <= tx + tw + 4:
                        continue  # rising from the target's own top/bottom
                    if x >= right_all - 1:
                        continue  # already to the right of every control
                    if x >= UI_RIGHT - 4:
                        continue  # in the badge gutter
                    if any(abs(x - cx) < 2 for cx in corridors):
                        continue  # unique corridor drop
                    if x <= 40:
                        continue  # reserved left margin
                    # If the rise is just left of the leftmost other control,
                    # it must drop into the reserved left margin instead of
                    # grazing the frame. A rise far to the left (e.g. Settings
                    # exiting into the menu margin) is fine.
                    if 40 < x <= left_all and (left_all - x) <= 80:
                        too_close = True
                        break
                    if left_all - 24 < x < left_all + 24 or right_all - 24 < x < right_all + 24:
                        too_close = True
                        break
                if too_close:
                    continue
                good.append(path)
            if not good:
                return None
            def path_score(path):
                total = 0
                penalty = 0
                for a, b in zip(path, path[1:]):
                    total += abs(a[0] - b[0]) + abs(a[1] - b[1])
                    if (abs(a[0] - b[0]) <= 1.2 and a[0] >= UI_RIGHT - 24
                            and abs(a[1] - b[1]) > 120):
                        penalty += 800
                return total + penalty
            return min(good, key=path_score)

        def interior_over_caption(path):
            interior = path[:-1] if len(path) > 1 else path
            return bool(interior and max(pt[1] for pt in interior) > caption_top - 4)

        # Unique gutter x per badge, rightmost corridor closest to the badge
        # so later (lefter) drops never cut an earlier badge stub.
        corridors = [GUTTER_X - r - 12 - i * 9 for i in range(n)]
        # Unique top rails, 10px apart. Leftmost target gets the highest rail
        # (smallest y) so its long horizontal passes above later rise verticals.
        anchor_boxes = [self.anchors[c["target"]] for c in callouts if c["target"] in self.anchors]
        right_of_all = max((b[0] + b[2] for b in anchor_boxes), default=UI_RIGHT)
        leftmost_corridor = min(corridors) if corridors else GUTTER_X
        # y-rank 0 is the topmost target. Top ranks take the leftmost rise in
        # the right band (or the rightmost rise in the left band) so a lower
        # leader's vertical stays outside an earlier horizontal.
        mid_y = [(b[1] + b[3] / 2) for b in anchor_boxes]
        order_by_y = sorted(range(len(anchor_boxes)), key=lambda i: mid_y[i])
        y_rank = [0] * n
        for rank, idx in enumerate(order_by_y):
            y_rank[idx] = rank
        # Unique top rails (>=10px apart), aligned with badge/corridor order:
        # badge 1 gets the highest rail and the rightmost corridor so its
        # drop never stabs a lower rail.
        rail_ys = [8 + i * 10 for i in range(n)]
        gap_xs = []
        cxs = sorted(set(corridors + [GUTTER_X - r - 4]))
        for a, b in zip(cxs, cxs[1:]):
            if b - a >= 6:
                gap_xs.append((a + b) / 2)
        if cxs:
            gap_xs.append(cxs[-1] + 6)
        # Preferred rise x. Wide, full-width rows rise in their own gutter
        # corridor so their reserved rail is a short right-edge segment and
        # a mid-canvas rise on an earlier row does not stab it. Compact
        # targets rise at mid-x.
        pref_rise = []
        taken_rise = []
        for i_pr, box in enumerate(anchor_boxes):
            px, py, pw, ph = box
            if pw >= 200 or px + pw >= UI_RIGHT - 40:
                x = corridors[i_pr]
            else:
                x = px + pw / 2
            for _ in range(24):
                if all(abs(x - t) >= 8 for t in taken_rise):
                    break
                x -= 8
            pref_rise.append(x)
            taken_rise.append(x)
        # Pack unique rise xs between the rightmost control and the first
        # gutter corridor. Drop the UI_RIGHT cap so full-width rows can still
        # rise in that narrow margin. Spacing is at least 5px when it fits.
        right_band = []
        lo = right_of_all + 10
        hi = leftmost_corridor - 4
        if hi >= lo:
            if n == 1:
                right_band = [lo]
            else:
                spacing = (hi - lo) / (n - 1)
                if spacing >= 5:
                    right_band = [lo + k * spacing for k in range(n)]
                else:
                    x = lo
                    while x <= hi + 0.1 and len(right_band) < n:
                        right_band.append(x)
                        x += 5
        left_band = [12 + k * 8 for k in range(n)]
        all_highlights = []
        for c in callouts:
            if c["target"] in self.anchors:
                ox, oy, ow, oh = self.anchors[c["target"]]
                all_highlights.append((c["target"], (ox - 10, oy - 10, ow + 20, oh + 20)))

        for i, c in enumerate(callouts, 1):
            target = c["target"]
            if target not in self.anchors:
                raise KeyError(f"callout target {target!r} not drawn in figure {self.spec.get('id')}")
            box = self.anchors[target]
            x, y, w, h = box
            self.add(f'<rect x="{x - 3:.1f}" y="{y - 3:.1f}" width="{w + 6:.1f}" height="{h + 6:.1f}" '
                     f'fill="none" stroke="{HILITE}" stroke-width="2.5" rx="4"/>')
            prefer_y = y + h / 2
            if "badge" in c:
                bx, by = c["badge"]
            else:
                bx, by = GUTTER_X, default_slots[i - 1]
            corridor_x = corridors[i - 1]
            boxes = routing_boxes(target)
            def path_score(path):
                total = 0
                penalty = 0
                for a, b in zip(path, path[1:]):
                    total += abs(a[0] - b[0]) + abs(a[1] - b[1])
                    if (abs(a[0] - b[0]) <= 1.2 and a[0] >= UI_RIGHT - 24
                            and abs(a[1] - b[1]) > 120):
                        penalty += 800
                return total + penalty

            def best_from(allow_dip):
                found = []
                for start in start_candidates_for(boxes, box, prefer_y):
                    route = try_route(bx, by, corridor_x, start, boxes, leaders, box, i - 1, y_rank[i - 1], allow_dip, rail_ys[i - 1])
                    if route:
                        found.append(route)
                if not found:
                    return None
                return min(found, key=path_score)

            def acceptable(path, boxes, prior_leaders, target_box):
                if not path:
                    return False
                if not is_orthogonal(path):
                    return False
                if not on_target(path[0][0], path[0][1], target_box, pad=8):
                    return False
                if abs(path[-1][0] - bx) > 0.6 or abs(path[-1][1] - by) > 0.6:
                    return False
                if interior_over_caption(path):
                    return False
                if _path_hits(path, boxes, pad=2, ignore=()):
                    return False
                if any(_leaders_cross(path, prev) for prev in prior_leaders):
                    return False
                if any(shares_rail(path, prev) for prev in prior_leaders):
                    return False
                if shares_gutter_x(path, prior_leaders):
                    return False
                if blocks_later_rails(path, i - 1):
                    return False
                if bars_later_corridor(path, i - 1):
                    return False
                if uses_reserved_left_highway(path, i - 1):
                    return False
                if stabs_earlier_stubs(path, i - 1):
                    return False
                return True

            def highway_route(start, boxes, prior_leaders, target_box):
                """Leave via a unique left or right riser, run along a unique
                bottom or top lane, then join this leader's rail and corridor."""
                sx, sy = start
                rail = rail_ys[i - 1]
                corridor = corridor_x
                bottoms = [ui_bottom + 12 + k * 8 for k in range(0, 8)]
                bottoms = [y for y in bottoms if 8 < y <= caption_top - 8]
                lefts = [12 + k * 8 for k in range(0, 6)]
                rights = [GUTTER_X - r - 8 - k * 8 for k in range(0, 8)]
                rights += gap_xs
                templates = []
                # Rise xs that can join this corridor without crossing a
                # more-right gutter drop (rail goes right-to-left only up to
                # this corridor).
                join_rights = [x for x in rights if x <= corridor + 1] or rights
                for bot in bottoms:
                    for lv in lefts:
                        for rv in join_rights:
                            templates.append([
                                start, (lv, sy), (lv, bot), (rv, bot), (rv, rail),
                                (corridor, rail), (corridor, by), (bx, by)
                            ])
                    for rv in join_rights:
                        templates.append([
                            start, (sx, bot), (rv, bot), (rv, rail),
                            (corridor, rail), (corridor, by), (bx, by)
                        ])
                        templates.append([
                            start, (rv, sy), (rv, rail), (corridor, rail),
                            (corridor, by), (bx, by)
                        ])
                    for lv in lefts:
                        templates.append([
                            start, (sx, bot), (lv, bot), (lv, rail),
                            (corridor, rail), (corridor, by), (bx, by)
                        ])
                for lv in lefts:
                    templates.append([
                        start, (lv, sy), (lv, rail), (corridor, rail),
                        (corridor, by), (bx, by)
                    ])
                for path in templates:
                    path = compact_path(path)
                    if acceptable(path, boxes, prior_leaders, target_box):
                        return path
                return None

            def astar_route(start, boxes, prior_leaders, target_box):
                """Grid search from the start (on the target) to the badge,
                avoiding labels, other callouts, and earlier leaders."""
                import heapq
                step = 8
                gx, gy = bx, by
                sx, sy = start
                cap = caption_top - 6
                thick = 4

                def blocked(x, y, ignore_start=False):
                    if x < 6 or x > GUTTER_X + 8 or y < 4 or y > cap:
                        return True
                    if _point_in_rect(x, y, target_box, pad=-2) and not (
                        ignore_start or (abs(x - sx) < step and abs(y - sy) < step)
                    ):
                        return True
                    if any(_point_in_rect(x, y, b, pad=2) for b in boxes):
                        return True
                    for prev in prior_leaders:
                        for a, bpt in zip(prev, prev[1:]):
                            if _seg_rect_hits(a[0], a[1], bpt[0], bpt[1],
                                              (x - thick, y - thick, 2 * thick, 2 * thick), pad=0):
                                return True
                    return False

                if blocked(gx, gy, ignore_start=True):
                    return None
                start_k = (int(round(sx / step) * step), int(round(sy / step) * step))
                goal_k = (int(round(gx / step) * step), int(round(gy / step) * step))
                # Keep the real start on the target as the first point.
                def h(k):
                    return abs(k[0] - goal_k[0]) + abs(k[1] - goal_k[1])
                openq = [(h(start_k), 0, start_k)]
                came = {start_k: None}
                cost = {start_k: 0}
                found = False
                for _ in range(40000):
                    if not openq:
                        break
                    _, g, cur = heapq.heappop(openq)
                    if cur == goal_k or (abs(cur[0] - gx) <= step and abs(cur[1] - gy) <= step):
                        found = True
                        goal_k = cur
                        break
                    if g > cost.get(cur, 1e9):
                        continue
                    for dx, dy in ((step, 0), (-step, 0), (0, step), (0, -step)):
                        nxt = (cur[0] + dx, cur[1] + dy)
                        if blocked(nxt[0], nxt[1], ignore_start=False):
                            continue
                        ng = g + step
                        if ng < cost.get(nxt, 1e9):
                            cost[nxt] = ng
                            came[nxt] = cur
                            heapq.heappush(openq, (ng + h(nxt), ng, nxt))
                if not found:
                    return None
                pts = []
                cur = goal_k
                while cur is not None:
                    pts.append(cur)
                    cur = came[cur]
                pts.reverse()
                path = compact_path([(sx, sy)] + pts + [(gx, gy)])
                if not on_target(path[0][0], path[0][1], target_box, pad=8):
                    return None
                if any(_leaders_cross(path, prev) for prev in prior_leaders):
                    return None
                if any(shares_rail(path, prev) for prev in prior_leaders):
                    return None
                if blocks_later_rails(path, i - 1):
                    return None
                if _path_hits(path, boxes, pad=2, ignore=()):
                    return None
                return path

            def channel_route(start, boxes, prior_leaders, target_box):
                """BFS on a sparse orthogonal grid of unique lanes."""
                from collections import deque
                tbox_x, tbox_y, tbox_w, tbox_h = target_box
                xs = {
                    start[0], corridor_x, bx, 24 + (i - 1) * 8,
                    UI_RIGHT - 8, UI_RIGHT + 4, pref_rise[i - 1],
                    tbox_x - 8, tbox_x + tbox_w + 8, tbox_x + tbox_w / 2,
                }
                for cx in corridors:
                    xs.add(cx)
                    xs.add(cx - 8)
                    xs.add(cx + 4)
                for j, abox in enumerate(anchor_boxes):
                    xs.add(abox[0] - 8)
                    xs.add(abox[0] + abox[2] + 8)
                tbox_x, tbox_y, tbox_w, tbox_h = target_box
                ys = {
                    start[1], by, rail_ys[i - 1],
                    tbox_y - 8, tbox_y + tbox_h + 16,
                }
                for k in range(12):
                    ys.add(ui_bottom + 16 + k * 12)
                for ry in rail_ys:
                    ys.add(ry)
                for jx, jy in used:
                    ys.add(jy + 12)
                    ys.add(jy - 12)
                    ys.add(jy + 20)
                    ys.add(jy - 20)
                    ys.add((jy + by) / 2)
                xs = sorted(x for x in xs if 4 <= x <= GUTTER_X + 8)
                ys = sorted(y for y in ys if 4 <= y <= caption_top - 8)
                if not xs or not ys:
                    return None
                def closer(val, opts):
                    return min(opts, key=lambda o: abs(o - val))
                start_k = (closer(start[0], xs), closer(start[1], ys))
                goal_k = (closer(bx, xs), closer(by, ys))
                def seg_ok(a, b):
                    if a == b:
                        return False
                    if a[0] != b[0] and a[1] != b[1]:
                        return False
                    seg = [a, b]
                    if _path_hits(seg, boxes, pad=2, ignore=()):
                        return False
                    if any(_leaders_cross(seg, prev) for prev in prior_leaders):
                        return False
                    if any(shares_rail(seg, prev) for prev in prior_leaders):
                        return False
                    if shares_gutter_x(seg, prior_leaders):
                        return False
                    if blocks_later_rails(seg, i - 1):
                        return False
                    if bars_later_corridor(compact_path(seg + [(bx, by)]), i - 1):
                        return False
                    if uses_reserved_left_highway(seg, i - 1):
                        return False
                    if stabs_earlier_stubs(compact_path(seg + [(bx, by)]), i - 1):
                        return False
                    return True
                nbrs = {}
                nodes = [(x, y) for x in xs for y in ys]
                for x, y in nodes:
                    adj = []
                    # neighbors along the same grid lines
                    x_opts = [ox for ox in xs if ox != x]
                    y_opts = [oy for oy in ys if oy != y]
                    for ox in x_opts:
                        adj.append((ox, y))
                    for oy in y_opts:
                        adj.append((x, oy))
                    nbrs[(x, y)] = adj
                q = deque([start_k])
                came = {start_k: None}
                found = None
                # Limit expansions
                steps = 0
                while q and steps < 20000:
                    cur = q.popleft()
                    steps += 1
                    if cur == goal_k:
                        found = cur
                        break
                    for nxt in nbrs[cur]:
                        if nxt in came:
                            continue
                        if not seg_ok(cur, nxt):
                            continue
                        came[nxt] = cur
                        q.append(nxt)
                if not found:
                    return None
                pts = []
                cur = found
                while cur is not None:
                    pts.append(cur)
                    cur = came[cur]
                pts.reverse()
                def ortho_join(p, q):
                    if abs(p[0] - q[0]) < 0.2 or abs(p[1] - q[1]) < 0.2:
                        return [p, q]
                    return [p, (p[0], q[1]), q]
                path = compact_path(ortho_join(start, pts[0]) + pts + ortho_join(pts[-1], (bx, by)))
                if acceptable(path, boxes, prior_leaders, target_box):
                    return path
                return None

            route = None
            _ov = LEADER_OVERRIDES.get(self.spec.get("id")) or []
            if i - 1 < len(_ov) and _ov[i - 1]:
                route = compact_path(_ov[i - 1])
            if not route:
                route = best_from(False) or best_from(True)
            if not route:
                for start in start_candidates_for(boxes, box, prefer_y):
                    route = highway_route(start, boxes, leaders, box)
                    if route:
                        break
            if not route:
                for start in start_candidates_for(boxes, box, prefer_y):
                    route = channel_route(start, boxes, leaders, box)
                    if route:
                        break
            if not route:
                raise ValueError(
                    f"figure {self.spec.get('id')}: no clear route from {target!r} to badge {i}"
                )
            # Endpoint-inside-target-box: the leader must start on this target.
            if not on_target(route[0][0], route[0][1], box, pad=8):
                raise ValueError(
                    f"figure {self.spec.get('id')}: leader {i} does not start on target {target!r}"
                )
            used.append((bx, by))
            leaders.append(route)
            self.badges.append((bx, by))
            self.leaders.append(route)
            pts = " ".join(f"{px:.1f},{py:.1f}" for px, py in route)
            self.add(f'<polyline points="{pts}" fill="none" stroke="{HILITE}" stroke-width="1.4"/>')
            self.add(f'<circle cx="{bx:.1f}" cy="{by:.1f}" r="{r}" fill="{HILITE}" stroke="#FFFFFF" stroke-width="2"/>')
            self.add(t(bx, by + 6, c.get("n", i), 18, WHITE, "700", "middle"))
            self.text_boxes.append((bx - r, by - r, 2 * r, 2 * r))

        badge_boxes = [(bx - r, by - r, 2 * r, 2 * r) for bx, by in used]
        caption_top = min((box[1] for box in self.text_boxes if box[1] >= ui_bottom + 6), default=9999)
        ui_labels = [box for box in self.text_boxes if box[1] < caption_top - 1]
        ui_labels = _label_boxes(ui_labels, badge_boxes, r)
        for i, (bx, by) in enumerate(used, 1):
            for box in ui_labels:
                if _circle_rect_hits(bx, by, r, box, pad=1):
                    raise ValueError(
                        f"figure {self.spec.get('id')}: badge {i} overlaps text at {box}"
                    )
            if _path_hits(leaders[i - 1], ui_labels, pad=2, ignore=()):
                raise ValueError(
                    f"figure {self.spec.get('id')}: leader {i} crosses a text label"
                )
        for i in range(len(leaders)):
            for j in range(i + 1, len(leaders)):
                if _leaders_cross_strict(leaders[i], leaders[j]):
                    raise ValueError(
                        f"figure {self.spec.get('id')}: leaders {i + 1} and {j + 1} cross each other"
                    )
        gutter_owner = {}
        for i, route in enumerate(leaders, 1):
            for gx, y0, y1 in gutter_verticals(route):
                if gx in gutter_owner and gutter_owner[gx] != i:
                    raise ValueError(
                        f"figure {self.spec.get('id')}: leaders {gutter_owner[gx]} and {i} share gutter x={gx}"
                    )
                gutter_owner.setdefault(gx, i)
        for i in range(len(leaders)):
            for j in range(i + 1, len(leaders)):
                if shares_vertical_trunk(leaders[i], leaders[j]):
                    raise ValueError(
                        f"figure {self.spec.get('id')}: leaders {i + 1} and {j + 1} share a vertical trunk"
                    )
                if shares_horizontal_rail(leaders[i], leaders[j]):
                    raise ValueError(
                        f"figure {self.spec.get('id')}: leaders {i + 1} and {j + 1} share a horizontal rail"
                    )
        # Overlapping horizontals of different leaders must be >=10px apart
        # (unique rails, including mid-canvas and bottom lanes).
        all_h = []
        for i, route in enumerate(leaders, 1):
            for y, x0, x1 in horizontal_segs(route):
                all_h.append((i, y, x0, x1))
        for a in range(len(all_h)):
            for b in range(a + 1, len(all_h)):
                i1, y1, a0, a1 = all_h[a]
                i2, y2, b0, b1 = all_h[b]
                if i1 == i2:
                    continue
                if a1 <= b0 + 0.6 or b1 <= a0 + 0.6:
                    continue
                if abs(y1 - y2) < 10 - 0.01:
                    raise ValueError(
                        f"figure {self.spec.get('id')}: leaders {i1} and {i2} "
                        f"have overlapping horizontals only {abs(y1 - y2):.1f}px apart"
                    )
        for i in range(len(used) - 1):
            if used[i][1] > used[i + 1][1] + 0.5:
                raise ValueError(
                    f"figure {self.spec.get('id')}: badges are out of order "
                    f"(badge {i + 1} is below badge {i + 2})"
                )

    def build_body(self):
        kind = self.spec.get("kind")
        y = 52  # reserved top band for unique leader lanes
        if kind == "win-desktop":
            self.rect(UI_LEFT, y, self.ui_right - UI_LEFT, 400, WIN_BG, LINE, 1)
            self.mark("desktop", (UI_LEFT, y, self.ui_right - UI_LEFT, 400))
            # Desktop icon sits to the right of the Start menu so "Recycle Bin"
            # is not clipped by the menu (QA: "Recycle B…").
            self.start_menu(y + 20, self.spec.get("pinned"))
            rx = self.ui_right - 130
            self.rect(rx, y + 24, 52, 44, WHITE, LINE, 1, 4)
            self.text(rx + 26, y + 88, "Recycle Bin", 12, DARK, "400", "middle")
            y = self.taskbar(y + 400, self.spec.get("apps"), self.spec.get("clock", "Tue 16:05"))
        elif kind == "win-settings":
            y = self.settings_app(y, self.spec.get("category", "System"), self.spec.get("items"))
        elif kind == "win-explorer":
            y = self.explorer(y, self.spec.get("path", "This PC › Documents › Library"), self.spec.get("files"))
        elif kind == "win-lock":
            y = self.lock_screen(y, self.spec.get("clock", "16:05"), self.spec.get("date", "Tuesday, 1 December"))
            y = self.taskbar(y + 8, self.spec.get("apps"))
        elif kind == "browser":
            y = self.browser(y, self.spec.get("tabs"), self.spec.get("url", "https://www.canada.ca"),
                             self.spec.get("title", "Canada.ca"))
        elif kind == "mail":
            y = self.mail(y, self.spec.get("to", ""), self.spec.get("subject", ""),
                          self.spec.get("attach"), self.spec.get("body_lines"))
        elif kind == "phone":
            y = self.phone(y, self.spec.get("title", "Settings"), self.spec.get("items"),
                           self.spec.get("time", "16:05"))
        elif kind == "wifi-list":
            y = self.wifi_list(y, self.spec.get("networks"))
        elif kind == "pdf-form":
            y = self.pdf_form(y, self.spec.get("title", "Hall booking form"),
                              self.spec.get("number", ""), self.spec.get("fields"))
        elif kind == "task-manager":
            y = self.task_manager(y, self.spec.get("apps"))
        elif kind == "devices":
            y = self.devices(y, self.spec.get("items"))
        elif kind == "dialog":
            y = self.dialog(y, self.spec.get("title", "Dialog"), self.spec.get("rows"),
                            self.spec.get("buttons"))
        elif kind == "mac-desktop":
            y = self.mac_desktop(y, self.spec.get("apps"))
        else:
            raise ValueError(f"Unknown figure kind: {kind!r}")
        y = self.caption_and_steps(y + 8)
        return y

    def render(self):
        y = self.build_body()
        h = max(self.max_y, y) + 16
        # Place callouts after height is known so gutter slots stay on the canvas.
        self.callouts(h)
        title = escape(self.spec.get("alt", "Illustration of a computer screen"))
        body = "\n".join(self.parts)
        self.h, self.body = h, body
        return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {h:.1f}" width="{W}" height="{h:.0f}" '
                f'role="img" aria-labelledby="t"><title id="t">{title}</title>'
                f'<rect width="{W}" height="{h:.1f}" fill="#FFFFFF" stroke="{LINE}"/>{body}</svg>')


def render(spec):
    return Diagram(spec).render()


def render_crops(spec, min_w=340):
    """Phone close-ups of each callout, width at or under 640px.

    The gutter badge on the full drawing may sit too far from a left-edge
    target to fit in 640px, so each crop draws a local numbered badge beside
    the target. No text box may straddle the crop window.
    """
    d = Diagram(spec)
    d.render()
    ui_bottom = max((box[1] + box[3] for box in d.anchors.values()), default=d.h)
    caption_top = min(
        (box[1] for box in d.text_boxes if box[1] >= ui_bottom + 6),
        default=d.h,
    )
    badge_boxes = [(bx - 12, by - 12, 24, 24) for bx, by in (d.badges or [])]
    def is_badge_box(box):
        for bb in badge_boxes:
            if abs(box[0] - bb[0]) < 2 and abs(box[1] - bb[1]) < 2:
                return True
        return False
    ui_text = [box for box in d.text_boxes if box[1] < caption_top - 1 and not is_badge_box(box)]
    max_w = 640
    r = 12

    def intersects(a, b, pad=0):
        ax, ay, aw, ah = a
        bx, by, bw, bh = b
        return ax < bx + bw + pad and bx < ax + aw + pad and ay < by + bh + pad and by < ay + ah + pad

    def contains(outer, inner, pad=1):
        ox, oy, ow, oh = outer
        ix, iy, iw, ih = inner
        return (ix >= ox - pad and iy >= oy - pad
                and ix + iw <= ox + ow + pad and iy + ih <= oy + oh + pad)

    def text_ok(cr):
        for box in ui_text:
            if intersects(cr, box) and not contains(cr, box, pad=1):
                return False
        return True

    out = []
    for i, c in enumerate(spec.get("callouts") or [], 1):
        x, y, w, h = d.anchors[c["target"]]
        # Tight window around the target, capped at 640px and above the caption.
        pad = 36
        left, right = x - pad, x + w + pad + 36  # room for a local badge on the right
        top, bottom = y - pad, y + h + pad
        bottom = min(bottom, caption_top - 2)
        cw = min(max_w, max(min_w, right - left))
        ch = max(120, bottom - top)
        x0 = max(0, min(W - cw, left))
        y0 = max(0, min(max(0, caption_top - 2) - ch, top))
        ch = min(ch, max(90, caption_top - 2 - y0))
        # A wide row (To, Subject, a file list) must stay fully inside the
        # crop when it already fits under 640px, so we do not slice mid-label.
        if w + 8 <= max_w:
            cw = max(cw, min(max_w, w + 12))
            x0 = max(0, min(x, x + w - cw))
            if x0 < 0:
                x0 = 0
            if x0 + cw < x + w:
                x0 = max(0, x + w - cw)
                cw = min(max_w, max(cw, x + w - x0))

        # Grow to include nearby UI labels that the window would otherwise clip,
        # then shrink to exclude labels that cannot fit under the 640px cap.
        guard = 0
        while guard < 40:
            guard += 1
            cr = (x0, y0, cw, ch)
            clipped = [box for box in ui_text if intersects(cr, box) and not contains(cr, box, pad=1)]
            if not clipped:
                break
            box = clipped[0]
            nx0 = min(x0, box[0] - 4)
            ny0 = min(y0, box[1] - 4)
            nx1 = max(x0 + cw, box[0] + box[2] + 4)
            ny1 = max(y0 + ch, box[1] + box[3] + 4)
            ny1 = min(ny1, caption_top - 2)
            if nx0 >= 0 and nx1 - nx0 <= max_w and nx1 <= W + 0.5 and ny1 - ny0 >= 90:
                x0, y0, cw, ch = nx0, max(0, ny0), nx1 - nx0, ny1 - max(0, ny0)
                continue
            # Exclude: move the intersecting edge past this box.
            options = [
                # Prefer vertical exclusion so a title or another row is
                # dropped without slicing a wide field mid-label.
                (x0, box[1] + box[3] + 2, cw, (y0 + ch) - (box[1] + box[3] + 2)),
                (x0, y0, cw, box[1] - 2 - y0),
                (box[0] + box[2] + 2, y0, (x0 + cw) - (box[0] + box[2] + 2), ch),
                (x0, y0, box[0] - 2 - x0, ch),
            ]
            moved = False
            for nx0, ny0, ncw, nch in options:
                if ncw < 160 or nch < 90 or nx0 < -0.5 or ny0 < -0.5:
                    continue
                if ncw > max_w or nx0 + ncw > W + 0.5:
                    continue
                if ny0 + nch > caption_top - 1:
                    nch = caption_top - 2 - ny0
                    if nch < 90:
                        continue
                opt = (nx0, ny0, ncw, nch)
                # Target must stay in view.
                if not intersects(opt, (x, y, w, h), pad=2):
                    continue
                if intersects(opt, box) and not contains(opt, box, pad=1):
                    continue
                # Keep a fitting target fully visible after an exclude.
                nx0, ny0, ncw, nch = opt
                if w + 8 <= max_w and (nx0 > x + 1 or nx0 + ncw < x + w - 1):
                    ncw = max(ncw, min(max_w, w + 12))
                    nx0 = max(0, min(x, x + w - ncw))
                    opt = (nx0, ny0, ncw, nch)
                    if intersects(opt, box) and not contains(opt, box, pad=1):
                        continue
                    if not intersects(opt, (x, y, w, h), pad=2):
                        continue
                x0, y0, cw, ch = opt
                moved = True
                break
            if not moved:
                raise ValueError(
                    f"figure {spec.get('id')}: phone crop {i} would clip text at {box} "
                    f"in a crop of width {cw:.0f}px"
                )

        cr = (x0, y0, cw, ch)
        if not intersects(cr, (x, y, w, h), pad=2):
            raise ValueError(
                f"figure {spec.get('id')}: phone crop {i} dropped its target"
            )
        if not text_ok(cr):
            bad = [box for box in ui_text if intersects(cr, box) and not contains(cr, box, pad=1)]
            raise ValueError(
                f"figure {spec.get('id')}: phone crop {i} clips or straddles text at {bad[0]}"
            )
        if cw > max_w + 0.5:
            raise ValueError(
                f"figure {spec.get('id')}: phone crop {i} is {cw:.0f}px wide; cap is {max_w}"
            )

        # Local badge: just right of the target if it fits, else just left,
        # then above or below, never covering a label.
        candidates = [
            (x + w + 16, y + h / 2),
            (x - 16, y + h / 2),
            (x + w / 2, y - 16),
            (x + w / 2, y + h + 16),
            (x0 + cw - 20, y + h / 2),
            (x0 + 20, y + h / 2),
        ]
        badge = None
        for px, py in candidates:
            if px - r < x0 + 2 or px + r > x0 + cw - 2 or py - r < y0 + 2 or py + r > y0 + ch - 2:
                continue
            bb = (px - r, py - r, 2 * r, 2 * r)
            if any(intersects(bb, box, pad=2) for box in ui_text):
                continue
            badge = (px, py)
            break
        if badge is None:
            # Forced corner of the crop, away from the target centre.
            badge = (x0 + cw - 20, min(max(y0 + 20, y + h / 2), y0 + ch - 20))
            bb = (badge[0] - r, badge[1] - r, 2 * r, 2 * r)
            if any(intersects(bb, box, pad=1) for box in ui_text):
                raise ValueError(
                    f"figure {spec.get('id')}: phone crop {i} has no clear local badge slot"
                )
        lx, ly = badge
        n = c.get("n", i)
        overlay = (
            f'<circle cx="{lx:.1f}" cy="{ly:.1f}" r="{r}" fill="{HILITE}" stroke="#FFFFFF" stroke-width="2"/>'
            f'<text x="{lx:.1f}" y="{ly + 5:.1f}" text-anchor="middle" font-size="13" '
            f'font-family="Segoe UI, system-ui, sans-serif" font-weight="700" fill="#FFFFFF">{n}</text>'
        )
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x0:.1f} {y0:.1f} {cw:.1f} {ch:.1f}" '
               f'width="{cw:.0f}" height="{ch:.0f}" aria-hidden="true">'
               f'<rect x="{x0:.1f}" y="{y0:.1f}" width="{cw:.1f}" height="{ch:.1f}" fill="#FFFFFF"/>{d.body}'
               f'{overlay}'
               f'<rect x="{x0 + 0.5:.1f}" y="{y0 + 0.5:.1f}" width="{cw - 1:.1f}" height="{ch - 1:.1f}" '
               f'fill="none" stroke="{LINE}"/></svg>')
        out.append((n, svg))
    return out



def validate_figures(figures):
    """Render every figure and re-check leader start, unique gutters/rails, and text crossings."""
    errors = []
    for fid, spec in figures.items():
        spec = dict(spec)
        spec.setdefault("id", fid)
        try:
            d = Diagram(spec)
            d.render()
            # Extra assertions already run inside callouts(); restate the
            # endpoint-inside-target rule for the report.
            callouts = spec.get("callouts") or []
            for i, c in enumerate(callouts, 1):
                box = d.anchors[c["target"]]
                x, y, w, h = box
                sx, sy = d.leaders[i - 1][0]
                pad = 8
                if not (x - pad <= sx <= x + w + pad and y - pad <= sy <= y + h + pad):
                    errors.append(f"{fid}: leader {i} start ({sx:.1f},{sy:.1f}) is not on {c['target']}")
        except Exception as exc:
            errors.append(f"{fid}: {exc}")
    if errors:
        raise ValueError("figure validation failed:\n- " + "\n- ".join(errors))
    return len(figures)
