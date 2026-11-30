"""Illustrated Excel window diagrams (SVG) for LearnHere software lessons.

These are drawings, not screenshots. Every image carries the words
a plain caption on the page ("Drawn to match Excel for Microsoft 365."), and the page caption
says the same. Swap in real annotated screenshots when they exist
(see the open item in the course report).

Layout follows Excel for Microsoft 365 on Windows (ribbon tab order,
group names and button names as published in Microsoft Support pages).
"""
from html import escape

W = 720
GREEN = "#185C37"      # title bar
DARK = "#1F1F1F"
MID = "#4A4A4A"
LINE = "#8A8A8A"
GRID = "#C8C8C8"
HEAD = "#EFEFEF"
SEL = "#107C41"
HILITE = "#B34700"     # callout orange-brown, 5.9:1 on white
FILL_SEL = "#DCEFE3"

TABS = ["File", "Home", "Insert", "Page Layout", "Formulas", "Data", "Review", "View", "Help"]

# Group -> buttons, per tab. Names follow Microsoft Support wording.
RIBBON = {
    "Home": [
        ("Clipboard", ["Paste", "Cut", "Copy", "Format Painter"]),
        ("Font", ["Bold", "Italic", "Borders", "Fill Color", "Font Color"]),
        ("Alignment", ["Wrap Text", "Merge & Center", "Align Left", "Center"]),
        ("Number", ["Number Format", "Accounting", "Percent", "Comma", "Increase Decimal", "Decrease Decimal"]),
        ("Styles", ["Conditional Formatting", "Format as Table", "Cell Styles"]),
        ("Cells", ["Insert", "Delete", "Format"]),
        ("Editing", ["AutoSum", "Fill", "Clear", "Sort & Filter", "Find & Select"]),
    ],
    "Insert": [
        ("Tables", ["PivotTable", "Table"]),
        ("Illustrations", ["Pictures", "Shapes"]),
        ("Charts", ["Recommended Charts", "Column or Bar", "Line or Area", "Pie or Doughnut"]),
        ("Text", ["Text Box", "Header & Footer"]),
    ],
    "Page Layout": [
        ("Page Setup", ["Margins", "Orientation", "Size", "Print Area", "Print Titles"]),
        ("Scale to Fit", ["Width", "Height", "Scale"]),
        ("Sheet Options", ["Gridlines: Print", "Headings: Print"]),
    ],
    "Formulas": [
        ("Function Library", ["Insert Function", "AutoSum", "Recently Used", "Financial", "Logical", "Lookup & Reference", "Math & Trig"]),
        ("Formula Auditing", ["Show Formulas", "Error Checking"]),
    ],
    "Data": [
        ("Get & Transform Data", ["Get Data", "From Text/CSV"]),
        ("Sort & Filter", ["Sort A to Z", "Sort Z to A", "Sort", "Filter"]),
        ("Data Tools", ["Text to Columns", "Flash Fill", "Remove Duplicates", "Data Validation"]),
    ],
    "Review": [
        ("Proofing", ["Spelling"]),
        ("Accessibility", ["Check Accessibility"]),
        ("Protect", ["Protect Sheet", "Protect Workbook", "Allow Edit Ranges"]),
    ],
    "View": [
        ("Workbook Views", ["Normal", "Page Break Preview", "Page Layout"]),
        ("Show", ["Gridlines", "Formula Bar", "Headings"]),
        ("Zoom", ["Zoom", "100%"]),
        ("Window", ["New Window", "Arrange All", "Freeze Panes", "Split", "Switch Windows"]),
    ],
    "Help": [("Help", ["Help", "Feedback"])],
}


def t(x, y, s, size=15, fill=DARK, weight="400", anchor="start"):
    return (f'<text x="{x}" y="{y}" font-size="{size}" fill="{fill}" font-weight="{weight}" '
            f'text-anchor="{anchor}" font-family="Segoe UI, Arial, sans-serif">{escape(str(s))}</text>')


def col_letter(i):
    return "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[i]


def parse_cell(ref):
    ref = ref.upper()
    c = ord(ref[0]) - 65
    r = int(ref[1:])
    return c, r


class Diagram:
    def __init__(self, spec):
        self.spec = spec
        self.parts = []
        self.anchors = {}   # name -> (x, y, w, h)
        self.y = 0

    def add(self, s):
        self.parts.append(s)

    def title_bar(self):
        name = self.spec.get("file", "Book1")
        self.add(f'<rect x="0" y="0" width="{W}" height="34" fill="{GREEN}"/>')
        self.add(t(14, 23, f"{name} - Excel", 15, "#FFFFFF", "600"))
        self.y = 34

    def tabs(self):
        active = self.spec.get("tab", "Home")
        x = 8
        self.add(f'<rect x="0" y="{self.y}" width="{W}" height="34" fill="#F3F3F3"/>')
        for name in TABS:
            w = 11 + len(name) * 8.2
            if name == active:
                self.add(f'<rect x="{x}" y="{self.y + 30}" width="{w - 6}" height="3" fill="{SEL}"/>')
            self.add(t(x + 2, self.y + 22, name, 14.5, SEL if name == active else DARK, "700" if name == active else "400"))
            self.anchors["tab:" + name] = (x, self.y + 4, w - 6, 26)
            x += w + 4
        self.y += 34

    def ribbon(self):
        active = self.spec.get("tab", "Home")
        groups = RIBBON.get(active, [])
        only = self.spec.get("groups")
        if only:
            groups = [g for g in groups if g[0] in only]
        top = self.y
        h = 112
        self.add(f'<rect x="0" y="{top}" width="{W}" height="{h}" fill="#FFFFFF" stroke="{GRID}"/>')
        x = 8
        hl = set(self.spec.get("highlight", []))
        for gname, buttons in groups:
            # two columns of buttons max 3 rows
            cols = [buttons[i:i + 3] for i in range(0, len(buttons), 3)]
            colw = []
            for col in cols:
                colw.append(max(len(b) for b in col) * 7.6 + 18)
            gw = max(sum(colw) + 8, len(gname) * 7.4 + 16)
            if x + gw > W - 6:
                break
            bx = x + 4
            for ci, col in enumerate(cols):
                for ri, b in enumerate(col):
                    by = top + 8 + ri * 26
                    bw = colw[ci] - 6
                    on = b in hl
                    self.add(f'<rect x="{bx}" y="{by}" width="{bw}" height="22" rx="3" fill="{"#FFF1E6" if on else "#F7F7F7"}" stroke="{HILITE if on else "#D0D0D0"}" stroke-width="{2.5 if on else 1}"/>')
                    self.add(t(bx + 6, by + 16, b, 13, DARK, "700" if on else "400"))
                    self.anchors["btn:" + b] = (bx, by, bw, 22)
                bx += colw[ci]
            self.add(f'<line x1="{x + gw}" y1="{top + 8}" x2="{x + gw}" y2="{top + h - 8}" stroke="{GRID}"/>')
            self.add(t(x + gw / 2, top + h - 10, gname, 12.5, MID, "400", "middle"))
            self.anchors["group:" + gname] = (x, top, gw, h)
            x += gw + 6
        self.y += h

    def formula_bar(self):
        y = self.y + 6
        ref = self.spec.get("namebox", "A1")
        formula = self.spec.get("formula", "")
        self.add(f'<rect x="8" y="{y}" width="92" height="28" fill="#FFF" stroke="{LINE}"/>')
        self.add(t(16, y + 19, ref, 14.5))
        self.anchors["namebox"] = (8, y, 92, 28)
        self.add(t(112, y + 19, "fx", 15, MID, "600"))
        self.add(f'<rect x="138" y="{y}" width="{W - 146}" height="28" fill="#FFF" stroke="{LINE}"/>')
        self.add(t(146, y + 19, formula, 14.5))
        self.anchors["formulabar"] = (138, y, W - 146, 28)
        self.y = y + 36

    def grid(self):
        cells = self.spec.get("cells", {})
        ncols = self.spec.get("cols", 6)
        nrows = self.spec.get("rows", 8)
        widths = self.spec.get("widths") or [120] * ncols
        rowh = 26
        x0, y0 = 44, self.y
        sel = self.spec.get("select")
        rng = self.spec.get("range")
        bold_rows = set(self.spec.get("boldRows", [1]))
        hidden_cols = set(self.spec.get("hiddenCols", []))
        frozen = self.spec.get("freezeRow")
        # header row
        self.add(f'<rect x="0" y="{y0}" width="{W}" height="{rowh}" fill="{HEAD}"/>')
        xs = [x0]
        for w in widths:
            xs.append(xs[-1] + w)
        for i in range(ncols):
            self.add(f'<rect x="{xs[i]}" y="{y0}" width="{widths[i]}" height="{rowh}" fill="{HEAD}" stroke="{GRID}"/>')
            self.add(t(xs[i] + widths[i] / 2, y0 + 18, col_letter(i), 13.5, MID, "400", "middle"))
            self.anchors["col:" + col_letter(i)] = (xs[i], y0, widths[i], rowh)
        for r in range(1, nrows + 1):
            yy = y0 + r * rowh
            self.add(f'<rect x="0" y="{yy}" width="{x0}" height="{rowh}" fill="{HEAD}" stroke="{GRID}"/>')
            self.add(t(x0 / 2, yy + 18, r, 13.5, MID, "400", "middle"))
            self.anchors["row:" + str(r)] = (0, yy, x0, rowh)
            for c in range(ncols):
                ref = f"{col_letter(c)}{r}"
                fill = "#FFFFFF"
                if rng and in_range(ref, rng):
                    fill = FILL_SEL
                self.add(f'<rect x="{xs[c]}" y="{yy}" width="{widths[c]}" height="{rowh}" fill="{fill}" stroke="{GRID}"/>')
                self.anchors["cell:" + ref] = (xs[c], yy, widths[c], rowh)
                v = cells.get(ref)
                if v is not None:
                    s = str(v)
                    num = is_num(s)
                    tx = xs[c] + widths[c] - 6 if num else xs[c] + 6
                    self.add(t(tx, yy + 18, s, 14, DARK, "700" if r in bold_rows else "400", "end" if num else "start"))
            if frozen and r == frozen:
                self.add(f'<line x1="0" y1="{yy + rowh}" x2="{W}" y2="{yy + rowh}" stroke="{MID}" stroke-width="2.5"/>')
        if sel:
            c, r = parse_cell(sel)
            if c < ncols and r <= nrows:
                self.add(f'<rect x="{xs[c]}" y="{y0 + r * rowh}" width="{widths[c]}" height="{rowh}" fill="none" stroke="{SEL}" stroke-width="3"/>')
                fx, fy = xs[c] + widths[c], y0 + r * rowh + rowh
                self.add(f'<rect x="{fx - 4}" y="{fy - 4}" width="8" height="8" fill="{SEL}" stroke="#FFF"/>')
                self.anchors["fillhandle"] = (fx - 6, fy - 6, 12, 12)
        self.y = y0 + (nrows + 1) * rowh

    def sheet_tabs(self):
        names = self.spec.get("sheets", ["Sheet1"])
        active = self.spec.get("activeSheet", names[0])
        y = self.y + 4
        self.add(f'<rect x="0" y="{y}" width="{W}" height="30" fill="#F3F3F3"/>')
        x = 12
        for n in names:
            w = len(n) * 8.5 + 22
            on = n == active
            self.add(f'<rect x="{x}" y="{y + 2}" width="{w}" height="24" fill="{"#FFFFFF" if on else "#F3F3F3"}" stroke="{GRID}"/>')
            if on:
                self.add(f'<rect x="{x}" y="{y + 23}" width="{w}" height="3" fill="{SEL}"/>')
            self.add(t(x + 11, y + 19, n, 13.5, SEL if on else DARK, "700" if on else "400"))
            self.anchors["sheet:" + n] = (x, y + 2, w, 24)
            x += w + 4
        self.add(f'<circle cx="{x + 14}" cy="{y + 14}" r="11" fill="#FFF" stroke="{LINE}"/>')
        self.add(t(x + 14, y + 19, "+", 16, DARK, "700", "middle"))
        self.anchors["sheet:+"] = (x + 3, y + 3, 22, 22)
        self.y = y + 34

    def panel(self):
        """A dialog or File (backstage) panel drawn over the lower part."""
        p = self.spec.get("panel")
        if not p:
            return
        top = self.spec.get("panelTop", 120)
        h = p.get("height", 300)
        x = p.get("x", 150)
        w = p.get("width", 420)
        if p.get("kind") == "backstage":
            self.add(f'<rect x="0" y="34" width="{W}" height="{self.y - 34}" fill="#FFFFFF"/>')
            self.add(f'<rect x="0" y="34" width="170" height="{self.y - 34}" fill="{GREEN}"/>')
            yy = 70
            for item in p.get("menu", []):
                on = item == p.get("active")
                if on:
                    self.add(f'<rect x="0" y="{yy - 20}" width="170" height="30" fill="#0E3F24"/>')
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
        self.max_y = max(getattr(self, "max_y", 0), top + h + 8)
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
        bx = x + w - 14
        for b in reversed(p.get("buttons", ["OK", "Cancel"])):
            bw = len(b) * 8.5 + 30
            bx -= bw
            self.add(f'<rect x="{bx}" y="{top + h - 46}" width="{bw}" height="32" rx="4" fill="{SEL if b == "OK" else "#F3F3F3"}" stroke="{MID}"/>')
            self.add(t(bx + bw / 2, top + h - 25, b, 14.5, "#FFFFFF" if b == "OK" else DARK, "600", "middle"))
            self.anchors["button:" + b] = (bx, top + h - 46, bw, 32)
            bx -= 10

    def chart(self):
        ch = self.spec.get("chart")
        if not ch:
            return
        x, y, w, h = ch.get("box", (360, 230, 340, 230))
        self.max_y = max(getattr(self, "max_y", 0), y + h + 8)
        self.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="#FFFFFF" stroke="{MID}"/>')
        self.add(t(x + w / 2, y + 26, ch.get("title", "Chart Title"), 15, DARK, "600", "middle"))
        vals = ch["values"]
        labels = ch["labels"]
        mn = ch.get("min", 0)
        mx = (max(vals) - mn) or 1
        n = len(vals)
        px, py, pw, ph = x + 40, y + 56, w - 56, h - 92
        self.add(f'<line x1="{px}" y1="{py + ph}" x2="{px + pw}" y2="{py + ph}" stroke="{LINE}"/>')
        bw = pw / n * 0.6
        pts = []
        for i, v in enumerate(vals):
            bh = ph * (v - mn) / mx
            bx = px + pw / n * i + (pw / n - bw) / 2
            if ch.get("type", "column") == "column":
                self.add(f'<rect x="{bx:.1f}" y="{py + ph - bh:.1f}" width="{bw:.1f}" height="{bh:.1f}" fill="#2E6DB4"/>')
            pts.append((bx + bw / 2, py + ph - bh))
            if ch.get("labelsOn"):
                self.add(t(bx + bw / 2, py + ph - bh - 5, v, 12.5, DARK, "600", "middle"))
            self.add(t(bx + bw / 2, py + ph + 17, labels[i], 12.5, MID, "400", "middle"))
        if ch.get("type") == "line":
            d = " ".join(f"{'M' if i == 0 else 'L'}{a:.1f},{b:.1f}" for i, (a, b) in enumerate(pts))
            self.add(f'<path d="{d}" fill="none" stroke="#2E6DB4" stroke-width="3"/>')
        self.anchors["chart"] = (x, y, w, h)

    def callouts(self):
        for i, c in enumerate(self.spec.get("callouts", []), 1):
            target = c["target"]
            if target not in self.anchors:
                raise KeyError(f"callout target {target!r} not drawn in figure {self.spec.get('id')}")
            x, y, w, h = self.anchors[target]
            self.add(f'<rect x="{x - 3}" y="{y - 3}" width="{w + 6}" height="{h + 6}" fill="none" stroke="{HILITE}" stroke-width="3" rx="4"/>')
            dx, dy = c.get("badge", (x + w, y))
            dx = min(max(dx, 16), W - 16)
            self.add(f'<circle cx="{dx}" cy="{dy}" r="11.5" fill="{HILITE}" stroke="#FFFFFF" stroke-width="2"/>')
            self.add(t(dx, dy + 5, c.get("n", i), 13.5, "#FFFFFF", "700", "middle"))

    def render(self):
        self.title_bar()
        self.tabs()
        if self.spec.get("ribbon", True):
            self.ribbon()
        if self.spec.get("formulaBar", True):
            self.formula_bar()
        if self.spec.get("grid", True):
            self.grid()
            self.sheet_tabs()
        self.chart()
        self.panel()
        self.callouts()
        h = max(self.y, getattr(self, "max_y", 0)) + 30
        self.add(f'<rect x="0" y="{h - 26}" width="{W}" height="26" fill="#FFFFFF"/>')
        title = escape(self.spec.get("alt", "Illustration of the Excel window"))
        body = "\n".join(self.parts)
        self.h, self.body = h, body
        return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {h}" width="{W}" height="{h}" role="img" aria-labelledby="t">'
                f'<title id="t">{title}</title><rect width="{W}" height="{h}" fill="#FFFFFF" stroke="{LINE}"/>{body}</svg>')


def in_range(ref, rng):
    a, b = rng.split(":")
    c1, r1 = parse_cell(a)
    c2, r2 = parse_cell(b)
    c, r = parse_cell(ref)
    return c1 <= c <= c2 and r1 <= r <= r2


def is_num(s):
    s2 = s.replace("$", "").replace(",", "").replace("%", "").strip()
    try:
        float(s2)
        return True
    except ValueError:
        return False


def render(spec):
    return Diagram(spec).render()


def render_crops(spec, min_w=340):
    """Close-up drawings, one per numbered callout, for phones.
    Same drawing as the full figure, cropped with a viewBox, so a 320 px phone
    shows each part at a readable size without sideways scrolling."""
    d = Diagram(spec)
    d.render()
    out = []
    for i, c in enumerate(spec.get("callouts", []), 1):
        x, y, w, h = d.anchors[c["target"]]
        bx, by = c.get("badge", (x + w, y))
        left, right = min(x, bx - 14) - 24, max(x + w, bx + 14) + 24
        top, bottom = min(y, by - 14) - 30, max(y + h, by + 14) + 30
        cw = min(W, max(min_w, right - left))
        ch = max(120, bottom - top)
        x0 = max(0, min(W - cw, (left + right) / 2 - cw / 2))
        y0 = max(0, min(d.h - 26 - ch, (top + bottom) / 2 - ch / 2)) if d.h - 26 > ch else 0
        ch = min(ch, d.h - 26)
        n = c.get("n", i)
        strip = f'<rect x="{x0:.1f}" y="{y0 + ch:.1f}" width="{cw:.1f}" height="22" fill="#FFFFFF"/>'
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x0:.1f} {y0:.1f} {cw:.1f} {ch + 22:.1f}" width="{cw:.0f}" height="{ch + 22:.0f}" aria-hidden="true">'
               f'<rect x="{x0:.1f}" y="{y0:.1f}" width="{cw:.1f}" height="{ch + 22:.1f}" fill="#FFFFFF"/>{d.body}{strip}'
               f'<rect x="{x0 + 0.5:.1f}" y="{y0 + 0.5:.1f}" width="{cw - 1:.1f}" height="{ch + 21:.1f}" fill="none" stroke="{LINE}"/></svg>')
        out.append((n, svg))
    return out
