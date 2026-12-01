"""Illustrated Word window diagrams (SVG) for LearnHere software lessons.

These are labelled drawings of Word for Microsoft 365 on Windows.
Every figure carries a small grey page caption: "Drawn to match Word for Microsoft 365."
Layout follows Word for Microsoft 365 on Windows (ribbon tab order, group
names and button names as published in Microsoft Support pages, November 2026).
"""
import re
from html import escape, unescape

W = 720
GUTTER = 44  # empty right margin for numbered callout badges
TOTAL_W = W + GUTTER
BLUE = "#2B579A"       # Word title bar
DARK = "#1F1F1F"
MID = "#4A4A4A"
LINE = "#8A8A8A"
GRID = "#C8C8C8"
HEAD = "#F3F3F3"
SEL = "#2B579A"
HILITE = "#B34700"     # callout orange-brown, 5.9:1 on white
PAGE_BG = "#605E5C"
PAGE = "#FFFFFF"

TABS = ["File", "Home", "Insert", "Draw", "Design", "Layout", "References", "Mailings", "Review", "View", "Help"]

# Group -> buttons, per tab. Names follow Microsoft Support wording.
RIBBON = {
    "Home": [
        ("Clipboard", ["Paste", "Cut", "Copy", "Format Painter"]),
        ("Font", ["Calibri", "11", "Bold", "Italic", "Underline", "Font Color", "Highlight"]),
        ("Paragraph", ["Bullets", "Numbering", "Align Left", "Center", "Align Right", "Line Spacing"]),
        ("Styles", ["Normal", "Heading 1", "Heading 2", "Heading 3", "Title"]),
        ("Editing", ["Find", "Replace", "Select"]),
    ],
    "Insert": [
        ("Pages", ["Cover Page", "Blank Page", "Page Break"]),
        ("Tables", ["Table"]),
        ("Illustrations", ["Pictures", "Shapes", "Icons", "Chart"]),
        ("Header & Footer", ["Header", "Footer", "Page Number"]),
        ("Text", ["Text Box", "WordArt", "Drop Cap"]),
        ("Symbols", ["Equation", "Symbol"]),
    ],
    "Design": [
        ("Document Formatting", ["Themes", "Colors", "Fonts", "Effects"]),
        ("Page Background", ["Watermark", "Page Color", "Page Borders"]),
    ],
    "Layout": [
        ("Page Setup", ["Margins", "Orientation", "Size", "Columns", "Breaks"]),
        ("Paragraph", ["Indent", "Spacing"]),
        ("Arrange", ["Position", "Wrap Text", "Bring Forward", "Send Backward"]),
    ],
    "References": [
        ("Table of Contents", ["Table of Contents"]),
        ("Footnotes", ["Insert Footnote"]),
        ("Captions", ["Insert Caption"]),
    ],
    "Mailings": [
        ("Create", ["Envelopes", "Labels"]),
        ("Start Mail Merge", ["Start Mail Merge", "Select Recipients"]),
        ("Write & Insert Fields", ["Insert Merge Field"]),
        ("Preview Results", ["Preview Results"]),
        ("Finish", ["Finish & Merge"]),
    ],
    "Review": [
        ("Proofing", ["Editor", "Thesaurus", "Word Count"]),
        ("Accessibility", ["Check Accessibility"]),
        ("Language", ["Language", "Translate"]),
        ("Comments", ["New Comment"]),
        ("Tracking", ["Track Changes", "Show Markup"]),
        ("Changes", ["Accept", "Reject", "Previous", "Next"]),
        ("Compare", ["Compare"]),
        ("Protect", ["Restrict Editing"]),
    ],
    "View": [
        ("Views", ["Read Mode", "Print Layout", "Web Layout", "Outline", "Draft"]),
        ("Show", ["Ruler", "Gridlines", "Navigation Pane"]),
        ("Zoom", ["Zoom", "100%", "Multiple Pages"]),
        ("Window", ["New Window", "Arrange All", "Split", "View Side by Side", "Synchronous Scrolling", "Switch Windows"]),
    ],
    "Help": [("Help", ["Help", "Feedback"])],
    "Draw": [("Drawing", ["Draw", "Eraser", "Pens"])],
    "File": [],
    "Table Design": [
        ("Table Style Options", ["Header Row", "First Column", "Banded Rows", "Total Row"]),
        ("Table Styles", ["Grid Table 1 Light", "List Table 1", "Plain Table"]),
    ],
    "Table Layout": [
        ("Rows & Columns", ["Insert Above", "Insert Below", "Delete"]),
        ("Merge", ["Merge Cells", "Split Cells"]),
        ("Cell Size", ["AutoFit", "Distribute Rows", "Distribute Columns"]),
        ("Alignment", ["Align Top", "Center", "Align Bottom"]),
        ("Data", ["Sort", "Formula"]),
    ],
}


def t(x, y, s, size=15, fill=DARK, weight="400", anchor="start"):
    return (f'<text x="{x}" y="{y}" font-size="{size}" fill="{fill}" font-weight="{weight}" '
            f'text-anchor="{anchor}" font-family="Segoe UI, Arial, sans-serif">{escape(str(s))}</text>')


class Diagram:
    def __init__(self, spec):
        self.spec = spec
        self.parts = []
        self.anchors = {}
        self.y = 0
        self.max_y = 0
        self.text_boxes = []
        self.badge_xy = {}

    def add(self, s):
        self.parts.append(s)
        if "<text " in s:
            for m in re.finditer(
                r'<text x="([^"]+)" y="([^"]+)" font-size="([^"]+)"[^>]*?text-anchor="([^"]+)"[^>]*>(.*?)</text>',
                s,
            ):
                x, y, size, anchor, raw = m.groups()
                self._record_text(float(x), float(y), unescape(raw), float(size), anchor)

    def _record_text(self, x, y, s, size, anchor):
        if not str(s).strip():
            return
        # Slightly generous width so overlap checks stay conservative vs real glyphs.
        w = max(4.0, len(str(s)) * size * 0.62)
        if anchor == "middle":
            left = x - w / 2
        elif anchor == "end":
            left = x - w
        else:
            left = x
        top = y - size * 0.88
        self.text_boxes.append((left, top, w, size * 1.2, str(s)))

    def _badge_hits_text(self, cx, cy, r=11.5):
        # Match QA: AABB of the badge circle vs every non-badge text label.
        bx, by, bw, bh = cx - r, cy - r, 2 * r, 2 * r
        for x, y, w, h, _label in self.text_boxes:
            ix = max(0.0, min(bx + bw, x + w) - max(bx, x))
            iy = max(0.0, min(by + bh, y + h) - max(by, y))
            if ix > 1 and iy > 1:
                return True
        return False

    def title_bar(self):
        name = self.spec.get("file", "Document1")
        self.add(f'<rect x="0" y="0" width="{W}" height="34" fill="{BLUE}"/>')
        self.add(t(14, 23, f"{name} - Word", 15, "#FFFFFF", "600"))
        self.y = 34

    def tabs(self):
        active = self.spec.get("tab", "Home")
        x = 8
        self.add(f'<rect x="0" y="{self.y}" width="{W}" height="34" fill="#F3F3F3"/>')
        tab_names = list(TABS)
        if active in ("Table Design", "Table Layout"):
            # Contextual tabs appear after Layout in current Word 365
            i = tab_names.index("Layout") + 1
            tab_names[i:i] = ["Table Design", "Table Layout"]
        for name in tab_names:
            tw = 10 + len(name) * 7.4
            if name == active:
                self.add(f'<rect x="{x}" y="{self.y + 30}" width="{tw - 6}" height="3" fill="{SEL}"/>')
            self.add(t(x + 2, self.y + 22, name, 13.5, SEL if name == active else DARK, "700" if name == active else "400"))
            self.anchors["tab:" + name] = (x, self.y + 4, tw - 6, 26)
            x += tw + 2
        self.y += 34

    def ribbon(self):
        active = self.spec.get("tab", "Home")
        groups = list(RIBBON.get(active, []))
        only = self.spec.get("groups")
        hl = set(self.spec.get("highlight", []))
        if only:
            groups = [g for g in groups if g[0] in only]
        # Keep the official group order (do not move highlighted groups to the front).
        def has_hl(g):
            return any(b in hl for b in g[1])
        # If the ribbon would overflow, drop unhighlighted groups from the end first.
        top = self.y
        h = 112
        self.add(f'<rect x="0" y="{top}" width="{W}" height="{h}" fill="#FFFFFF" stroke="{GRID}"/>')
        x = 6
        charw = 6.4
        for gname, buttons in groups:
            # drop unhighlighted buttons from the end until the group fits
            use = list(buttons)
            while True:
                cols = [use[i:i + 3] for i in range(0, len(use), 3)] or [[]]
                colw = [max((len(b) * charw + 14) for b in col) if col else 40 for col in cols]
                gw = max(sum(colw) + 6, len(gname) * 6.6 + 12)
                if x + gw <= W - 4 or (len(use) <= sum(1 for b in use if b in hl) and has_hl((gname, buttons))):
                    break
                # remove the last non-highlighted button
                cut = next((i for i in range(len(use) - 1, -1, -1) if use[i] not in hl), None)
                if cut is None:
                    break
                use.pop(cut)
            if x + gw > W - 4:
                # still no room: shrink the group to highlighted buttons only
                use = [b for b in buttons if b in hl] or use[:1]
                cols = [use[i:i + 3] for i in range(0, len(use), 3)]
                colw = [max((len(b) * charw + 14) for b in col) for col in cols]
                gw = max(sum(colw) + 6, len(gname) * 6.6 + 12)
                if x + gw > W - 4:
                    gw = max(40, W - 4 - x)
            bx = x + 3
            for ci, col in enumerate(cols):
                for ri, b in enumerate(col):
                    by = top + 8 + ri * 26
                    bw = colw[ci] - 4
                    on = b in hl
                    self.add(f'<rect x="{bx}" y="{by}" width="{bw}" height="22" rx="3" fill="{"#FFF1E6" if on else "#F7F7F7"}" stroke="{HILITE if on else "#D0D0D0"}" stroke-width="{2.5 if on else 1}"/>')
                    self.add(t(bx + 4, by + 16, b, 11.5, DARK, "700" if on else "400"))
                    self.anchors["btn:" + b] = (bx, by, bw, 22)
                bx += colw[ci]
            self.add(f'<line x1="{x + gw}" y1="{top + 8}" x2="{x + gw}" y2="{top + h - 8}" stroke="{GRID}"/>')
            self.add(t(x + gw / 2, top + h - 10, gname, 11.5, MID, "400", "middle"))
            self.anchors["group:" + gname] = (x, top, gw, h)
            x += gw + 4
        missing = [b for b in hl if "btn:" + b not in self.anchors and "tab:" + b not in self.anchors]
        if missing:
            raise KeyError(f"highlighted buttons not drawn: {missing} (tab {active}, figure {self.spec.get('id')})")
        self.y += h

    def ruler(self):
        y = self.y
        self.add(f'<rect x="0" y="{y}" width="{W}" height="22" fill="#F7F7F7" stroke="{GRID}"/>')
        # grey margins, white typing area
        mx = self.spec.get("rulerMargins", (90, W - 90))
        self.add(f'<rect x="0" y="{y}" width="{mx[0]}" height="22" fill="#E4E4E4"/>')
        self.add(f'<rect x="{mx[1]}" y="{y}" width="{W - mx[1]}" height="22" fill="#E4E4E4"/>')
        # Canadian lessons use centimetres on the ruler (English (Canada)).
        writable = max(40, mx[1] - mx[0])
        px_per_cm = writable / 16.5  # Letter width 21.59 cm minus ~5.08 cm Normal margins
        for cm_i in range(0, 17):
            x = mx[0] + cm_i * px_per_cm
            if x >= mx[1] - 2:
                break
            long = (cm_i % 2 == 0)
            self.add(f'<line x1="{x}" y1="{y + (6 if long else 12)}" x2="{x}" y2="{y + 22}" stroke="{MID}"/>')
            if long:
                self.add(t(x + 2, y + 13, str(cm_i), 9, MID))
        self.anchors["ruler"] = (0, y, W, 22)
        # tab stop markers (values in cm)
        for ts in self.spec.get("tabStops", []):
            tx = mx[0] + float(ts) * px_per_cm
            self.add(f'<polygon points="{tx},{y + 20} {tx - 5},{y + 10} {tx + 5},{y + 10}" fill="{SEL}"/>')
            self.anchors.setdefault("tabstop", (tx - 6, y + 8, 12, 14))
        self.y = y + 22

    def _draw_page(self, x, y, w, h, page, prefix=""):
        """Draw one white page with header, lines of text, optional table or picture."""
        self.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{PAGE}" stroke="{LINE}"/>')
        self.anchors[prefix + "page"] = (x, y, w, h)
        pad = 28
        yy = y + 18
        header = page.get("header") or self.spec.get("header")
        if header:
            self.add(t(x + pad, yy, header, 11, MID, "400"))
            self.add(f'<line x1="{x + pad}" y1="{yy + 6}" x2="{x + w - pad}" y2="{yy + 6}" stroke="{GRID}"/>')
            self.anchors[prefix + "header"] = (x + pad, yy - 12, w - 2 * pad, 20)
            yy += 22
        # title
        title = page.get("title")
        if title:
            size = 20 if page.get("titleStyle", "Heading 1") in ("Heading 1", "Title") else 16
            self.add(t(x + pad, yy + size, title, size, DARK, "700"))
            tw = min(w - 2 * pad, len(title) * size * 0.55)
            self.anchors[prefix + "page-title"] = (x + pad, yy, tw, size + 10)
            if page.get("select") == "title":
                self.add(f'<rect x="{x + pad - 2}" y="{yy}" width="{tw + 4}" height="{size + 8}" fill="none" stroke="{SEL}" stroke-width="2"/>')
            yy += size + 16
        for i, line in enumerate(page.get("lines", [])):
            if isinstance(line, str):
                line = {"text": line}
            text = line.get("text", "")
            style = line.get("style", "Normal")
            size = 13 if style not in ("Heading 2", "Heading 3") else (16 if style == "Heading 2" else 14)
            weight = "700" if style.startswith("Heading") or line.get("bold") else "400"
            fill = "#1F4E79" if style.startswith("Heading") else (line.get("color") or DARK)
            italic = " italic" if line.get("italic") else ""
            # underline or highlight
            tw = min(w - 2 * pad, max(40, len(text) * size * 0.52))
            if line.get("highlight"):
                self.add(f'<rect x="{x + pad}" y="{yy}" width="{tw}" height="{size + 6}" fill="#FFF2A8"/>')
            if line.get("revision") == "ins":
                self.add(t(x + pad, yy + size, text, size, "#C45911", weight))
                self.add(f'<line x1="{x + pad}" y1="{yy + size + 2}" x2="{x + pad + tw}" y2="{yy + size + 2}" stroke="#C45911"/>')
            elif line.get("revision") == "del":
                self.add(t(x + pad, yy + size, text, size, "#C00000", weight))
                self.add(f'<line x1="{x + pad}" y1="{yy + size - 4}" x2="{x + pad + tw}" y2="{yy + size - 4}" stroke="#C00000"/>')
            else:
                extra = f' font-style="italic"' if italic else ""
                self.add(f'<text x="{x + pad}" y="{yy + size}" font-size="{size}" fill="{fill}" font-weight="{weight}" '
                         f'text-anchor="start" font-family="Calibri, Segoe UI, Arial, sans-serif"{extra}>{escape(str(text))}</text>')
            if line.get("underline") or style == "Hyperlink":
                self.add(f'<line x1="{x + pad}" y1="{yy + size + 2}" x2="{x + pad + tw}" y2="{yy + size + 2}" stroke="{fill}"/>')
            self.anchors[prefix + f"para:{i}"] = (x + pad, yy, tw, size + 8)
            if line.get("comment"):
                # comment balloon to the right
                cx = x + w - 8
                cy = yy + 4
                self.add(f'<rect x="{cx - 4}" y="{cy}" width="8" height="{size + 4}" fill="#E8F2DA"/>')
                self.anchors[prefix + "comment"] = (cx - 4, cy, 8, size + 4)
            yy += size + 8
            if yy > y + h - 50:
                break
        table = page.get("table")
        if table:
            rows, cols = len(table), max(len(r) for r in table)
            cw, rh = (w - 2 * pad) / cols, 22
            ty = yy
            for r, row in enumerate(table):
                for c in range(cols):
                    cell = row[c] if c < len(row) else ""
                    fill = "#1F4E79" if r == 0 and page.get("tableHeader", True) else "#FFFFFF"
                    ink = "#FFFFFF" if r == 0 and page.get("tableHeader", True) else DARK
                    self.add(f'<rect x="{x + pad + c * cw}" y="{ty + r * rh}" width="{cw}" height="{rh}" fill="{fill}" stroke="{LINE}"/>')
                    self.add(t(x + pad + c * cw + 6, ty + r * rh + 16, cell, 12, ink, "700" if r == 0 else "400"))
            self.anchors[prefix + "table"] = (x + pad, ty, w - 2 * pad, rows * rh)
            yy = ty + rows * rh + 10
        pic = page.get("image")
        if pic:
            pw, ph = pic.get("width", 160), pic.get("height", 90)
            px = x + pad + pic.get("dx", 0)
            self.add(f'<rect x="{px}" y="{yy}" width="{pw}" height="{ph}" fill="#D9E2F3" stroke="{SEL}"/>')
            self.add(t(px + pw / 2, yy + ph / 2, pic.get("label", "Picture"), 13, SEL, "600", "middle"))
            if pic.get("alt") and not (self.spec.get("panel") or {}).get("title") == "Alt Text":
                shown = pic["alt"]
                if len(shown) > 42:
                    shown = shown[:40] + "…"
                self.add(t(px, yy + ph + 14, "Alt: " + shown, 11, MID))
            self.anchors[prefix + "image"] = (px, yy, pw, ph)
            yy += ph + 20
        footer = page.get("footer") or self.spec.get("footer")
        if footer:
            fy = y + h - 18
            self.add(f'<line x1="{x + pad}" y1="{fy - 10}" x2="{x + w - pad}" y2="{fy - 10}" stroke="{GRID}"/>')
            self.add(t(x + w / 2, fy, footer, 11, MID, "400", "middle"))
            self.anchors[prefix + "footer"] = (x + pad, fy - 16, w - 2 * pad, 20)
        # columns gutter
        if page.get("columns") == 2:
            mid = x + w / 2
            self.add(f'<line x1="{mid}" y1="{y + 40}" x2="{mid}" y2="{y + h - 30}" stroke="{GRID}" stroke-dasharray="4 3"/>')
            self.anchors[prefix + "columns"] = (mid - 6, y + 40, 12, h - 70)

    def document(self):
        y = self.y
        # height of document area
        h = self.spec.get("docHeight", 340)
        self.add(f'<rect x="0" y="{y}" width="{W}" height="{h}" fill="{PAGE_BG}"/>')
        self.anchors["workspace"] = (0, y, W, h)
        split = self.spec.get("split")
        pages = self.spec.get("pages")
        if split:
            # two documents side by side
            pw, ph = 310, h - 24
            self._draw_page(16, y + 12, pw, ph, split.get("left", {}), prefix="left-")
            self._draw_page(16 + pw + 16, y + 12, pw, ph, split.get("right", {}), prefix="right-")
        elif pages and len(pages) >= 2:
            pane_w = (self.spec.get("panel") or {}).get("width", 220) if (self.spec.get("panel") or {}).get("kind") == "taskpane" else 0
            nav_w = 168 if self.spec.get("nav") or self.spec.get("navSearch") is not None else 0
            avail = W - 40 - nav_w - pane_w
            pw, ph = min(300, (avail - 20) / 2), h - 24
            self._draw_page(nav_w + 16, y + 12, pw, ph, pages[0], prefix="p1-")
            self._draw_page(nav_w + 28 + pw, y + 20, pw, ph - 8, pages[1], prefix="p2-")
        else:
            page = self.spec.get("page") or (pages[0] if pages else {})
            pane_w = (self.spec.get("panel") or {}).get("width", 220) if (self.spec.get("panel") or {}).get("kind") == "taskpane" else 0
            nav_w = 168 if self.spec.get("nav") or self.spec.get("navSearch") is not None else 0
            pw, ph = min(520, W - 80 - nav_w - pane_w), h - 24
            px = nav_w + (W - nav_w - pane_w - pw) / 2
            self._draw_page(px, y + 12, pw, ph, page)
        # optional comment pane
        balloon = self.spec.get("commentPane")
        if balloon:
            bx, by, bw, bh = W - 210, y + 40, 200, 110
            self.add(f'<rect x="{bx}" y="{by}" width="{bw}" height="{bh}" fill="#FFFBEA" stroke="{LINE}"/>')
            self.add(t(bx + 10, by + 20, balloon.get("author", "Jordan Lee"), 12, SEL, "700"))
            self.add(t(bx + 10, by + 42, balloon.get("text", ""), 12, DARK))
            self.anchors["comment-pane"] = (bx, by, bw, bh)
        self.y = y + h

    def _word_count_label(self):
        texts = []
        def collect(page):
            for key in ("title", "header", "footer"):
                if page.get(key):
                    texts.append(str(page[key]))
            for line in page.get("lines") or []:
                texts.append(str(line.get("text") or ""))
            for row in page.get("table") or []:
                texts.extend(str(c) for c in row)
        page = self.spec.get("page")
        if page:
            collect(page)
        for page in self.spec.get("pages") or []:
            collect(page)
        n = len([w for w in " ".join(texts).split() if w])
        return f"{n} words"

    def status(self):
        y = self.y
        st = self.spec.get("status") or {}
        self.add(f'<rect x="0" y="{y}" width="{W}" height="28" fill="#F3F3F3" stroke="{GRID}"/>')
        pages = self.spec.get("pages") or []
        default_page = "Page 1 of 2" if pages and len(pages) >= 2 else "Page 1 of 1"
        page = st.get("page") or default_page
        words = st.get("words") or self._word_count_label()
        lang = st.get("lang", "English (Canada)")
        zoom = st.get("zoom", "100%")
        self.add(t(12, y + 19, page, 12.5, DARK))
        self.add(t(150, y + 19, words, 12.5, DARK))
        self.add(t(280, y + 19, lang, 12.5, DARK))
        self.add(t(W - 16, y + 19, zoom, 12.5, DARK, "400", "end"))
        self.anchors["status"] = (0, y, W, 28)
        self.anchors["status:page"] = (8, y + 2, 130, 24)
        self.anchors["status:words"] = (140, y + 2, 120, 24)
        self.anchors["status:lang"] = (270, y + 2, 180, 24)
        self.anchors["status:zoom"] = (W - 70, y + 2, 60, 24)
        self.y = y + 28

    def panel(self):
        p = self.spec.get("panel")
        if not p:
            return
        if p.get("kind") == "backstage":
            self.add(f'<rect x="0" y="34" width="{W}" height="{self.y - 34}" fill="#FFFFFF"/>')
            self.add(f'<rect x="0" y="34" width="170" height="{self.y - 34}" fill="{BLUE}"/>')
            yy = 70
            for item in p.get("menu", []):
                on = item == p.get("active")
                if on:
                    self.add(f'<rect x="0" y="{yy - 20}" width="170" height="30" fill="#1B3A68"/>')
                self.add(t(20, yy, item, 15, "#FFFFFF", "700" if on else "400"))
                self.anchors["menu:" + item] = (0, yy - 20, 170, 30)
                yy += 30
            yy = 76
            self.add(t(196, yy, p.get("title", ""), 22, DARK, "600"))
            yy += 36
            for row in p.get("rows", []):
                label, value = row
                self.add(f'<rect x="196" y="{yy - 20}" width="{W - 220}" height="32" fill="#FAFAFA" stroke="{GRID}"/>')
                self.add(t(206, yy, label, 14, MID))
                if value:
                    self.add(t(W - 34, yy, value, 14, DARK, "600", "end"))
                self.anchors["row:" + label] = (196, yy - 20, W - 220, 32)
                yy += 40
            for b in p.get("buttons", []):
                bw = len(b) * 8.5 + 30
                self.add(f'<rect x="196" y="{yy - 20}" width="{bw}" height="34" rx="4" fill="{SEL}"/>')
                self.add(t(196 + bw / 2, yy + 2, b, 15, "#FFFFFF", "600", "middle"))
                self.anchors["button:" + b] = (196, yy - 20, bw, 34)
                yy += 44
            return
        kind = p.get("kind", "dialog")
        # Floating Paste Options gallery (current Word 365): a compact icon row, not a dialog.
        if kind == "paste-options":
            x = p.get("x", 420)
            top = p.get("top", 230)
            options = p.get("options") or ["Keep Source Formatting", "Merge Formatting", "Keep Text Only", "Paste Special…"]
            n = len(options)
            cell_w, cell_h = 46, 44
            w = 16 + n * cell_w
            h = 64
            self.max_y = max(self.max_y, top + h + 8)
            self.add(f'<rect x="{x}" y="{top}" width="{w}" height="{h}" fill="#FFFFFF" stroke="{MID}" rx="3"/>')
            self.add(t(x + 8, top + 14, "Paste Options", 10, MID))
            for i, name in enumerate(options):
                cx = x + 8 + i * cell_w
                cy = top + 18
                on = name == p.get("active") or (i == 0 and not p.get("active"))
                fill = SEL if on else "#F3F3F7"
                self.add(f'<rect x="{cx}" y="{cy}" width="40" height="36" fill="{fill}" stroke="{MID}" rx="3"/>')
                # simple clipboard glyph
                self.add(f'<rect x="{cx + 12}" y="{cy + 8}" width="16" height="18" fill="#FFFFFF" stroke="{"#FFFFFF" if on else MID}"/>')
                self.anchors["paste:" + name] = (cx, cy, 40, 36)
                self.anchors["button:" + name] = (cx, cy, 40, 36)
            return
        # Docked task panes (Alt Text, Accessibility) sit on the right, with no OK/Cancel footer.
        if kind == "taskpane":
            w = p.get("width", 220)
            x = p.get("x", W - w)
            top = p.get("top", 34 + 34 + (112 if self.spec.get("ribbon", True) else 0) + (22 if self.spec.get("ruler", True) else 0))
            h = p.get("height") or max(200, self.y - top - 28)
            self.max_y = max(self.max_y, top + h + 8)
            self.add(f'<rect x="{x}" y="{top}" width="{w}" height="{h}" fill="#FAFAFA" stroke="{GRID}"/>')
            self.add(t(x + 12, top + 22, p.get("title", ""), 14, DARK, "700"))
            self.add(t(x + w - 16, top + 22, "×", 16, MID, "400", "middle"))
            yy = top + 48
            for row in p.get("rows", []):
                label, value = row
                self.add(t(x + 12, yy, label, 12, MID))
                yy += 16
                if value is not None:
                    # wrap long alt text so it stays inside the pane
                    box_h = 70 if len(str(value)) > 40 else 36
                    self.add(f'<rect x="{x + 12}" y="{yy}" width="{w - 24}" height="{box_h}" fill="#FFFFFF" stroke="{LINE}"/>')
                    text = str(value)
                    # crude wrap
                    words = text.split()
                    lines, cur = [], ""
                    max_ch = max(18, int((w - 36) / 7.2))
                    for wd in words:
                        trial = (cur + " " + wd).strip()
                        if len(trial) > max_ch and cur:
                            lines.append(cur)
                            cur = wd
                        else:
                            cur = trial
                    if cur:
                        lines.append(cur)
                    ly = yy + 16
                    for ln in lines[:6]:
                        self.add(t(x + 18, ly, ln, 12, DARK))
                        ly += 14
                    self.anchors["field:" + label] = (x + 12, yy, w - 24, box_h)
                    yy += box_h + 14
                else:
                    yy += 8
            for chk in p.get("checks", []):
                on = bool(chk.get("on"))
                self.add(f'<rect x="{x + 12}" y="{yy}" width="14" height="14" fill="{"#FFFFFF" if not on else SEL}" stroke="{MID}"/>')
                if on:
                    self.add(t(x + 19, yy + 12, "✓", 12, "#FFFFFF", "700", "middle"))
                self.add(t(x + 32, yy + 12, chk.get("label", ""), 12, DARK))
                self.anchors["check:" + chk.get("label", "")] = (x + 12, yy, w - 24, 18)
                yy += 24
            for b in p.get("buttons", []):
                bw = min(w - 24, len(b) * 8.5 + 24)
                self.add(f'<rect x="{x + 12}" y="{yy}" width="{bw}" height="28" rx="3" fill="#F3F3F7" stroke="{MID}"/>')
                self.add(t(x + 12 + bw / 2, yy + 19, b, 12, DARK, "600", "middle"))
                self.anchors["button:" + b] = (x + 12, yy, bw, 28)
                yy += 36
            self.anchors["panel"] = (x, top, w, h)
            return
        # Modal dialogs (Paragraph, Font, Replace, Page Setup, etc.)
        top = p.get("top", 160)
        h = p.get("height", 280)
        x = p.get("x", 160)
        w = p.get("width", 400)
        self.max_y = max(self.max_y, top + h + 8)
        self.add(f'<rect x="{x + 4}" y="{top + 4}" width="{w}" height="{h}" fill="#000" opacity="0.18"/>')
        self.add(f'<rect x="{x}" y="{top}" width="{w}" height="{h}" fill="#FFFFFF" stroke="{MID}"/>')
        self.add(f'<rect x="{x}" y="{top}" width="{w}" height="34" fill="#F3F3F3" stroke="{MID}"/>')
        self.add(t(x + 12, top + 23, p.get("title", ""), 15, DARK, "600"))
        yy = top + 62
        for row in p.get("rows", []):
            label, value = row
            self.add(t(x + 14, yy, label, 14, MID))
            if value is not None:
                self.add(f'<rect x="{x + w * 0.45}" y="{yy - 18}" width="{w * 0.5}" height="26" fill="#FFF" stroke="{LINE}"/>')
                self.add(t(x + w * 0.45 + 8, yy, value, 14))
                self.anchors["field:" + label] = (x + w * 0.45, yy - 18, w * 0.5, 26)
            yy += 38
        default_buttons = p.get("buttons")
        if default_buttons is None:
            default_buttons = ["OK", "Cancel"]
        bx = x + w - 14
        for b in reversed(default_buttons):
            bw = len(b) * 8.5 + 30
            bx -= bw
            self.add(f'<rect x="{bx}" y="{top + h - 46}" width="{bw}" height="32" rx="4" fill="{SEL if b in ("OK", "Replace All", "Replace", "Print") else "#F3F3F7"}" stroke="{MID}"/>')
            self.add(t(bx + bw / 2, top + h - 25, b, 14.5, "#FFFFFF" if b in ("OK", "Replace All", "Replace", "Print") else DARK, "600", "middle"))
            self.anchors["button:" + b] = (bx, top + h - 46, bw, 32)
            bx -= 10

    def nav_pane(self):
        nav = self.spec.get("nav") or []
        search = self.spec.get("navSearch")
        if not nav and search is None:
            return
        # starts below ribbon/ruler
        top = 34 + 34 + (112 if self.spec.get("ribbon", True) else 0)
        if self.spec.get("ruler", True):
            top += 22
        h = self.y - top - 28
        w = 168
        self.add(f'<rect x="0" y="{top}" width="{w}" height="{h}" fill="#FAFAFA" stroke="{GRID}"/>')
        self.add(t(12, top + 22, "Navigation", 14, DARK, "700"))
        yy = top + 44
        if search is not None:
            self.add(f'<rect x="10" y="{yy}" width="{w - 20}" height="26" fill="#FFFFFF" stroke="{LINE}"/>')
            self.add(t(16, yy + 18, search or "Search document", 12, DARK if search else MID))
            self.anchors["navSearch"] = (10, yy, w - 20, 26)
            yy += 34
            if self.spec.get("navResults"):
                self.add(t(16, yy, self.spec["navResults"], 11, MID))
                self.anchors["navResults"] = (10, yy - 12, w - 20, 18)
                yy += 20
        for i, item in enumerate(nav):
            on = item.get("on")
            indent = 16 + 10 * (int(item.get("level", 1)) - 1)
            self.add(t(indent, yy, item["text"], 13, SEL if on else DARK, "700" if item.get("level", 1) == 1 else "400"))
            self.anchors[f"nav:{i}"] = (8, yy - 14, w - 16, 20)
            yy += 24
        self.anchors["nav"] = (0, top, w, h)

    def callouts(self):
        """Numbered badges sit in the empty right margin, never on highlight corners."""
        used = []
        self.badge_xy = {}
        start_y = 28
        gap = 28
        badge_x = W + GUTTER / 2
        for i, c in enumerate(self.spec.get("callouts", []), 1):
            target = c["target"]
            if target not in self.anchors:
                raise KeyError(f"callout target {target!r} not drawn in figure {self.spec.get('id')}")
            x, y, w, h = self.anchors[target]
            self.add(f'<rect x="{x - 3}" y="{y - 3}" width="{w + 6}" height="{h + 6}" fill="none" stroke="{HILITE}" stroke-width="3" rx="4"/>')
            dx = badge_x
            dy = start_y + (i - 1) * gap
            # Nudge down if a label somehow reaches the gutter (should be empty).
            for _ in range(48):
                if not self._badge_hits_text(dx, dy) and all((dx - ux) ** 2 + (dy - uy) ** 2 > 24 ** 2 for ux, uy in used):
                    break
                dy += 6
            else:
                raise AssertionError(
                    f"badge {i} in figure {self.spec.get('id')} could not find clear margin space"
                )
            if self._badge_hits_text(dx, dy):
                raise AssertionError(
                    f"badge {i} in figure {self.spec.get('id')} overlaps a text label at ({dx:.1f},{dy:.1f})"
                )
            used.append((dx, dy))
            self.badge_xy[i] = (dx, dy)
            # Leader from the badge to the nearest point on the highlight box.
            lx = min(max(dx, x), x + w)
            ly = min(max(dy, y), y + h)
            self.add(f'<line x1="{dx - 11.5}" y1="{dy}" x2="{lx}" y2="{ly}" stroke="{HILITE}" stroke-width="1.25"/>')
            self.add(f'<circle cx="{dx}" cy="{dy}" r="11.5" fill="{HILITE}" stroke="#FFFFFF" stroke-width="2"/>')
            self.add(t(dx, dy + 5, c.get("n", i), 13.5, "#FFFFFF", "700", "middle"))
            self.max_y = max(self.max_y, dy + 16)

    def render(self):
        self.title_bar()
        self.tabs()
        if self.spec.get("ribbon", True):
            self.ribbon()
        if self.spec.get("ruler", True) and not self.spec.get("panel", {}).get("kind") == "backstage":
            self.ruler()
        if self.spec.get("document", True) and self.spec.get("panel", {}).get("kind") != "backstage":
            self.document()
            self.status()
        else:
            # still advance so backstage has height
            if self.spec.get("panel", {}).get("kind") == "backstage":
                self.y += self.spec.get("docHeight", 360)
                self.status()
        self.nav_pane()
        self.panel()
        self.callouts()
        h = max(self.y, self.max_y) + 8
        title = escape(self.spec.get("alt", "Illustration of the Word window"))
        gutter = f'<rect x="{W}" y="0" width="{GUTTER}" height="{h}" fill="#F7F7F7" stroke="none"/>'
        body = gutter + "\n" + "\n".join(self.parts)
        self.h, self.body = h, body
        self.total_w = TOTAL_W
        return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {TOTAL_W} {h}" width="{TOTAL_W}" height="{h}" role="img" aria-labelledby="t">'
                f'<title id="t">{title}</title><rect width="{TOTAL_W}" height="{h}" fill="#FFFFFF" stroke="{LINE}"/>{body}</svg>')


def render(spec):
    return Diagram(spec).render()


def render_crops(spec, min_w=340):
    """Close-up drawings, one per numbered callout, for phones."""
    d = Diagram(spec)
    d.render()
    out = []
    for i, c in enumerate(spec.get("callouts", []), 1):
        x, y, w, h = d.anchors[c["target"]]
        bx, by = d.badge_xy.get(i, c.get("badge", (x + w, y)))
        left, right = min(x, bx - 14) - 24, max(x + w, bx + 14) + 24
        top, bottom = min(y, by - 14) - 30, max(y + h, by + 14) + 30
        cw = min(TOTAL_W, max(min_w, right - left))
        ch = max(120, bottom - top)
        x0 = max(0, min(TOTAL_W - cw, (left + right) / 2 - cw / 2))
        y0 = max(0, min(d.h - ch, (top + bottom) / 2 - ch / 2)) if d.h > ch else 0
        ch = min(ch, d.h)
        n = c.get("n", i)
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x0:.1f} {y0:.1f} {cw:.1f} {ch:.1f}" width="{cw:.0f}" height="{ch:.0f}" aria-hidden="true">'
               f'<rect x="{x0:.1f}" y="{y0:.1f}" width="{cw:.1f}" height="{ch:.1f}" fill="#FFFFFF"/>{d.body}'
               f'<rect x="{x0 + 0.5:.1f}" y="{y0 + 0.5:.1f}" width="{cw - 1:.1f}" height="{ch - 1:.1f}" fill="none" stroke="{LINE}"/></svg>')
        out.append((n, svg))
    return out
