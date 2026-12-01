"""Inspect and help build checkable Word practice files (python-docx).

Fields a learner can read off in Word, and that we can verify:
  title, author, heading1, heading2, heading1count, heading2count,
  style0, styleHeading, header, footer, header2, firstLine, lastLine,
  table0r, table0c, table0, table0last, table0r2c1, tableCount,
  count:<word>, sections, orientation, columns, words, greeting, dateLine,
  alt0, comments, comment0, revisions, watermark, pageBorder, tab0cm,
  marginLeft, marginRight, marginTop, marginBottom, shapes, shape0,
  markAsFinal, footerHasPage.
"""
from __future__ import annotations

import io
import re
import zipfile
from datetime import datetime
from pathlib import Path

from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT, WD_TAB_LEADER
from docx.oxml import OxmlElement
from docx.oxml.ns import qn, nsmap
from docx.shared import Cm, Emu, Inches, Pt, RGBColor, Twips

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
CT_NS = "http://schemas.openxmlformats.org/package/2006/content-types"
DEFAULT_AUTHOR = "Castor Community Hall"


def _paras(doc):
    return [p for p in doc.paragraphs]


def _style_name(p):
    return p.style.name if p.style is not None else ""


def visible_text(p):
    """Paragraph text a reader sees (skip Track Changes deletions)."""
    texts = []
    for t_el in p._p.iter(qn("w:t")):
        parent_tags = {anc.tag for anc in t_el.iterancestors()}
        if qn("w:del") in parent_tags:
            continue
        texts.append(t_el.text or "")
    return "".join(texts).strip()


def _all_text_bits(doc):
    bits = []
    for p in doc.paragraphs:
        bits.append(p.text)
    for sec in doc.sections:
        for part in (sec.header, sec.footer):
            for p in part.paragraphs:
                bits.append(p.text)
    for tbl in doc.tables:
        for row in tbl.rows:
            for cell in row.cells:
                bits.append(cell.text)
    return bits


def word_count_bits(texts):
    n = 0
    for t in texts:
        n += len(re.findall(r"[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)?", t or ""))
    return n


def count_word(texts, word):
    pat = re.compile(r"\b" + re.escape(word) + r"\b", re.I)
    return sum(len(pat.findall(t or "")) for t in texts)


def _zip_read(path, name):
    with zipfile.ZipFile(path) as z:
        if name not in z.namelist():
            return None
        return z.read(name)


def _zip_xml(path, name):
    raw = _zip_read(path, name)
    if not raw:
        return None
    from lxml import etree
    return etree.fromstring(raw)


def _cm(twips_or_emu, already_cm=None):
    if already_cm is not None:
        return already_cm
    if twips_or_emu is None:
        return ""
    # twips: 1440 per inch, 567 per cm
    return round(int(twips_or_emu) / 567.0, 1)


def inspect(path):
    doc = Document(path)
    paras = _paras(doc)
    nonempty = [(i, p) for i, p in enumerate(paras) if visible_text(p)]
    h1 = [p for p in paras if _style_name(p) == "Heading 1"]
    h2 = [p for p in paras if _style_name(p) == "Heading 2"]
    headers, footers = [], []
    orients, cols = [], []
    footer_has_page = False
    tab_cm = ""
    for sec in doc.sections:
        for p in sec.header.paragraphs:
            if p.text.strip():
                headers.append(p.text.strip())
        for p in sec.footer.paragraphs:
            xml = p._p.xml
            if "PAGE" in xml:
                footer_has_page = True
            if p.text.strip():
                footers.append(p.text.strip())
        orients.append("landscape" if sec.orientation == WD_ORIENT.LANDSCAPE else "portrait")
        sectPr = sec._sectPr
        grid = sectPr.find(qn("w:cols"))
        n = 1
        if grid is not None:
            n = int(grid.get(qn("w:num"), "1"))
        cols.append(n)
    # first tab stop on any paragraph, in whole centimetres
    for p in paras:
        tabs = p.paragraph_format.tab_stops
        if tabs and len(tabs) > 0:
            # length in EMUs; 360000 EMU = 1 cm? 914400 = 1 inch, 360000 = 1 cm
            pos = tabs[0].position
            tab_cm = str(int(round(int(pos) / 360000.0)))
            break

    out = {
        "title": (doc.core_properties.title or "").strip(),
        "author": (doc.core_properties.author or "").strip(),
        "heading1": (visible_text(h1[0]) if h1 else ""),
        "heading2": (visible_text(h2[0]) if h2 else ""),
        "heading1count": len(h1),
        "heading2count": len(h2),
        "style0": (_style_name(nonempty[0][1]) if nonempty else ""),
        "styleHeading": (_style_name(h1[0]) if h1 else ""),
        "header": headers[0] if headers else "",
        "footer": footers[0] if footers else "",
        "firstLine": (visible_text(nonempty[0][1]) if nonempty else ""),
        "lastLine": (visible_text(nonempty[-1][1]) if nonempty else ""),
        "para1": (visible_text(nonempty[0][1]) if len(nonempty) > 0 else ""),
        "para2": (visible_text(nonempty[1][1]) if len(nonempty) > 1 else ""),
        "para3": (visible_text(nonempty[2][1]) if len(nonempty) > 2 else ""),
        "para4": (visible_text(nonempty[3][1]) if len(nonempty) > 3 else ""),
        "para5": (visible_text(nonempty[4][1]) if len(nonempty) > 4 else ""),
        "para6": (visible_text(nonempty[5][1]) if len(nonempty) > 5 else ""),
        "sections": len(doc.sections),
        "orientation": orients[0] if orients else "portrait",
        "columns": cols[0] if cols else 1,
        "tableCount": len(doc.tables),
        "header2": headers[1] if len(headers) > 1 else "",
        "greeting": next((visible_text(p) for p in paras if visible_text(p).startswith("Dear ")), ""),
        "dateLine": next((visible_text(p) for p in paras if re.search(r"\b(January|February|March|April|May|June|July|August|September|October|November|December)\b", visible_text(p)) and re.search(r"\d{4}", visible_text(p))), ""),
        "alt0": "",
        "tab0cm": tab_cm,
        "footerHasPage": "yes" if footer_has_page else "no",
        "markAsFinal": "no",
        "comments": 0,
        "comment0": "",
        "revisions": 0,
        "watermark": "",
        "pageBorder": "no",
        "shapes": 0,
        "shape0": "",
        "marginLeft": "",
        "marginRight": "",
        "marginTop": "",
        "marginBottom": "",
    }
    try:
        sec0 = doc.sections[0]
        out["marginTop"] = str(round(sec0.top_margin.cm, 2))
        out["marginBottom"] = str(round(sec0.bottom_margin.cm, 2))
        out["marginLeft"] = str(round(sec0.left_margin.cm, 2))
        out["marginRight"] = str(round(sec0.right_margin.cm, 2))
    except Exception:
        pass
    try:
        for shape in doc.inline_shapes:
            docPr = shape._inline.docPr
            desc = (docPr.get("descr") or docPr.get("name") or "").strip()
            if desc:
                out["alt0"] = desc
                break
    except Exception:
        pass
    if len(doc.sections) > 1:
        h2s = [p.text.strip() for p in doc.sections[1].header.paragraphs if p.text.strip()]
        out["header2"] = h2s[0] if h2s else ""
    if doc.tables:
        t0 = doc.tables[0]
        rows, cols_n = len(t0.rows), len(t0.columns)
        out["table0r"] = rows
        out["table0c"] = cols_n
        out["table0"] = t0.cell(0, 0).text.strip() if rows and cols_n else ""
        out["table0last"] = t0.cell(rows - 1, cols_n - 1).text.strip() if rows and cols_n else ""
        if rows > 1 and cols_n:
            out["table0r2c1"] = t0.cell(1, 0).text.strip()
        for ri in range(rows):
            for ci in range(cols_n):
                out[f"table0r{ri+1}c{ci+1}"] = t0.cell(ri, ci).text.strip()
    bits = _all_text_bits(doc)
    out["words"] = word_count_bits(bits)
    for w in ("colour", "center", "centre", "centerpieces", "centrepieces", "color",
              "favorite", "favourite", "organization", "organisation", "practice",
              "practise", "Castor", "Paintearth", "Stettler",
              "cheque", "check", "neighbour", "neighbor", "honour", "honor",
              "programme", "program", "licence", "license", "grey", "gray",
              "utilize", "facilitate", "subsequent", "applicant",
              "decided", "notified", "theater", "theatre", "enroll", "enrol",
              "book", "tell", "reply", "cannot", "fee", "ask", "apply",
              "aforementioned", "individuals", "needed"):
        out["count:" + w.lower()] = count_word(bits, w)

    def _nw(text, n):
        return " ".join(str(text or "").split()[:n])
    for key in ("heading1", "header", "firstLine", "lastLine",
                "para1", "para2", "para3", "para4", "para5", "para6"):
        out[key + "first2"] = _nw(out.get(key, ""), 2)
        out[key + "first3"] = _nw(out.get(key, ""), 3)
        out[key + "first5"] = _nw(out.get(key, ""), 5)

    # OOXML-only fields
    from lxml import etree
    raw = _zip_read(path, "word/document.xml")
    if raw:
        root = etree.fromstring(raw)
        ins = root.xpath("//w:ins", namespaces={"w": W_NS})
        dels = root.xpath("//w:del", namespaces={"w": W_NS})
        out["revisions"] = len(ins) + len(dels)
        drawings = root.xpath("//w:drawing", namespaces={"w": W_NS})
        picts = root.xpath("//w:pict", namespaces={"w": W_NS})
        out["shapes"] = len(drawings) + len(picts)
        # text inside a text box / shape
        boxes = root.xpath("//w:txbxContent", namespaces={"w": W_NS})
        for box in boxes:
            texts = [t.text or "" for t in box.xpath(".//w:t", namespaces={"w": W_NS})]
            joined = "".join(texts).strip()
            if joined:
                out["shape0"] = joined
                break
        borders = root.xpath("//w:pgBorders", namespaces={"w": W_NS})
        out["pageBorder"] = "yes" if borders else "no"
    comments = _zip_xml(path, "word/comments.xml")
    if comments is not None:
        nodes = comments.xpath("//w:comment", namespaces={"w": W_NS})
        out["comments"] = len(nodes)
        if nodes:
            texts = [t.text or "" for t in nodes[0].xpath(".//w:t", namespaces={"w": W_NS})]
            out["comment0"] = "".join(texts).strip()
    # watermark in any header
    with zipfile.ZipFile(path) as z:
        for name in z.namelist():
            if not name.startswith("word/header") or not name.endswith(".xml"):
                continue
            hroot = etree.fromstring(z.read(name))
            # VML textpath
            for tp in hroot.xpath("//*[local-name()='textpath']"):
                s = (tp.get("string") or "").strip()
                if s:
                    out["watermark"] = s
                    break
            if out["watermark"]:
                break
            for t in hroot.xpath(".//w:t", namespaces={"w": W_NS}):
                # skip normal header text? custom watermark sometimes in a shape
                pass
    # Mark as Final
    custom = _zip_read(path, "docProps/custom.xml")
    if custom and b"_MarkAsFinal" in custom and (b">true<" in custom.lower() or b">1<" in custom):
        out["markAsFinal"] = "yes"
    return out


STAMP_TIME = datetime(2026, 11, 15, 14, 30, 0)
SAMPLE_COMMENTS = "Sample only for a LearnHere course. Not a real workplace document, notice, letter or legal advice."

def stamp_identity(doc, author=DEFAULT_AUTHOR, title=None):
    """Set File > Info fields so a learner never sees python-docx or User."""
    cp = doc.core_properties
    if title is not None:
        cp.title = title
    current = (cp.author or "").strip()
    if not current or current in ("python-docx", "User"):
        cp.author = author
    cp.last_modified_by = (cp.author or author or DEFAULT_AUTHOR)
    # python-docx defaults comments to "generated by python-docx" and a 2013 created date
    if not (cp.comments or "").strip() or "python-docx" in (cp.comments or "").lower():
        cp.comments = SAMPLE_COMMENTS
    if not (cp.subject or "").strip() or "python-docx" in (cp.subject or "").lower():
        cp.subject = "LearnHere Word Basics (Canada) · Sample only"
    try:
        if cp.created is None or cp.created.year < 2020:
            cp.created = STAMP_TIME
        if cp.modified is None or cp.modified.year < 2020:
            cp.modified = STAMP_TIME
    except Exception:
        cp.created = STAMP_TIME
        cp.modified = STAMP_TIME
    return doc


def set_header_footer(section, header=None, footer=None, different_first=False):
    section.different_first_page_header_footer = different_first
    if header is not None:
        hp = section.header.paragraphs[0] if section.header.paragraphs else section.header.add_paragraph()
        hp.text = header
        hp.alignment = WD_ALIGN_PARAGRAPH.LEFT
    if footer is not None:
        fp = section.footer.paragraphs[0] if section.footer.paragraphs else section.footer.add_paragraph()
        fp.text = footer
        fp.alignment = WD_ALIGN_PARAGRAPH.CENTER


def add_page_number_footer(section, prefix=""):
    """Insert > Page Number style footer (a real PAGE field), not typed 'Page 1 of 1'."""
    footer = section.footer
    p = footer.paragraphs[0] if footer.paragraphs else footer.add_paragraph()
    p.clear()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    if prefix:
        run = p.add_run(prefix)
    # PAGE field
    def _r():
        r = OxmlElement("w:r")
        return r
    r1 = _r()
    fc1 = OxmlElement("w:fldChar")
    fc1.set(qn("w:fldCharType"), "begin")
    r1.append(fc1)
    r2 = _r()
    instr = OxmlElement("w:instrText")
    instr.set(qn("xml:space"), "preserve")
    instr.text = " PAGE "
    r2.append(instr)
    r3 = _r()
    fc2 = OxmlElement("w:fldChar")
    fc2.set(qn("w:fldCharType"), "end")
    r3.append(fc2)
    p._p.append(r1)
    p._p.append(r2)
    p._p.append(r3)
    return p


def set_letter_page(section):
    section.page_width = Inches(8.5)
    section.page_height = Inches(11)
    section.orientation = WD_ORIENT.PORTRAIT
    set_normal_margins(section)


def set_normal_margins(section):
    """Normal: 2.54 cm (1 inch) on all sides."""
    section.top_margin = Inches(1)
    section.bottom_margin = Inches(1)
    section.left_margin = Inches(1)
    section.right_margin = Inches(1)


def set_moderate_margins(section):
    """Moderate: 2.54 cm top/bottom, 1.91 cm (0.75 inch) left/right."""
    section.top_margin = Inches(1)
    section.bottom_margin = Inches(1)
    section.left_margin = Inches(0.75)
    section.right_margin = Inches(0.75)


def set_landscape(section):
    section.orientation = WD_ORIENT.LANDSCAPE
    w, h = section.page_width, section.page_height
    if w < h:
        section.page_width, section.page_height = h, w


def set_columns(section, num, space_cm=1.0):
    sectPr = section._sectPr
    cols = sectPr.find(qn("w:cols"))
    if cols is None:
        cols = OxmlElement("w:cols")
        sectPr.append(cols)
    cols.set(qn("w:num"), str(num))
    cols.set(qn("w:space"), str(int(space_cm * 567)))


def add_horizontal_line(paragraph):
    p = paragraph._p
    pPr = p.get_or_add_pPr()
    pBdr = OxmlElement("w:pBdr")
    bottom = OxmlElement("w:bottom")
    bottom.set(qn("w:val"), "single")
    bottom.set(qn("w:sz"), "12")
    bottom.set(qn("w:space"), "1")
    bottom.set(qn("w:color"), "1F4E79")
    pBdr.append(bottom)
    pPr.append(pBdr)


def add_right_tab(paragraph, cm_pos, leader="dots"):
    fmt = paragraph.paragraph_format
    leader_enum = WD_TAB_LEADER.DOTS if leader == "dots" else WD_TAB_LEADER.SPACES
    fmt.tab_stops.add_tab_stop(Cm(cm_pos), WD_TAB_ALIGNMENT.RIGHT, leader_enum)


def add_page_border(section, color="1F4E79", sz="12"):
    sectPr = section._sectPr
    borders = sectPr.find(qn("w:pgBorders"))
    if borders is None:
        borders = OxmlElement("w:pgBorders")
        borders.set(qn("w:offsetFrom"), "page")
        sectPr.append(borders)
    for edge in ("top", "left", "bottom", "right"):
        el = OxmlElement("w:" + edge)
        el.set(qn("w:val"), "single")
        el.set(qn("w:sz"), sz)
        el.set(qn("w:space"), "24")
        el.set(qn("w:color"), color)
        borders.append(el)


def mark_as_final(doc):
    """File > Info > Protect Document > Mark as Final."""
    extras = getattr(doc, "_lh_extras", [])
    extras.append(("markAsFinal", {}))
    doc._lh_extras = extras


def queue_comment(doc, paragraph, text, author="Jordan Lee"):
    extras = getattr(doc, "_lh_extras", [])
    extras.append(("comment", {"paragraph": paragraph, "text": text, "author": author}))
    doc._lh_extras = extras


def queue_revision(doc, paragraph, old, new, author="Mona Gill"):
    extras = getattr(doc, "_lh_extras", [])
    extras.append(("revision", {"paragraph": paragraph, "old": old, "new": new, "author": author}))
    doc._lh_extras = extras


def queue_watermark(doc, text):
    extras = getattr(doc, "_lh_extras", [])
    extras.append(("watermark", {"text": text}))
    doc._lh_extras = extras


def queue_textbox(doc, text):
    extras = getattr(doc, "_lh_extras", [])
    extras.append(("textbox", {"text": text}))
    doc._lh_extras = extras


def _patch_zip(path, updates):
    """updates: {arcname: bytes} to replace or add. Also merge [Content_Types].xml and rels if provided."""
    src = Path(path).read_bytes()
    buf = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(src), "r") as zin, zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zout:
        names = set(updates)
        for item in zin.infolist():
            data = updates[item.filename] if item.filename in updates else zin.read(item.filename)
            zout.writestr(item, data)
            names.discard(item.filename)
        for name in names:
            zout.writestr(name, updates[name])
    Path(path).write_bytes(buf.getvalue())


def flush_extras(path, extras):
    """Write comments, revisions, watermark, text box, Mark as Final into a saved .docx."""
    if not extras:
        return
    from lxml import etree

    def parse(data):
        return etree.fromstring(data)

    def dumps(el):
        return etree.tostring(el, xml_declaration=True, encoding="UTF-8", standalone=True)

    updates = {}
    with zipfile.ZipFile(path, "r") as z:
        files = {n: z.read(n) for n in z.namelist()}

    comments = [e for k, e in extras if k == "comment"]
    if comments:
        # comments.xml
        croot = etree.Element("{%s}comments" % W_NS, nsmap={"w": W_NS})
        for i, c in enumerate(comments, 1):
            node = etree.SubElement(croot, "{%s}comment" % W_NS)
            node.set(qn("w:id"), str(i))
            node.set(qn("w:author"), c["author"])
            node.set(qn("w:date"), "2026-11-30T10:00:00Z")
            node.set(qn("w:initials"), "".join(p[0] for p in c["author"].split()[:2]) or "J")
            p = etree.SubElement(node, "{%s}p" % W_NS)
            r = etree.SubElement(p, "{%s}r" % W_NS)
            t = etree.SubElement(r, "{%s}t" % W_NS)
            t.text = c["text"]
            t.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")
        updates["word/comments.xml"] = dumps(croot)
        # content types
        ct = parse(files["[Content_Types].xml"])
        if not ct.xpath("//*[local-name()='Override' and contains(@PartName, 'comments.xml')]"):
            ov = etree.SubElement(ct, "{%s}Override" % CT_NS)
            ov.set("PartName", "/word/comments.xml")
            ov.set("ContentType", "application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml")
        updates["[Content_Types].xml"] = dumps(ct)
        # document.xml.rels
        rels_name = "word/_rels/document.xml.rels"
        rels = parse(files[rels_name])
        rid = "rIdCmtLH"
        if not rels.xpath("//*[local-name()='Relationship' and contains(@Target, 'comments.xml')]"):
            rel = etree.SubElement(rels, "{http://schemas.openxmlformats.org/package/2006/relationships}Relationship")
            rel.set("Id", rid)
            rel.set("Type", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments")
            rel.set("Target", "comments.xml")
        else:
            rid = rels.xpath("//*[local-name()='Relationship' and contains(@Target, 'comments.xml')]")[0].get("Id")
        updates[rels_name] = dumps(rels)
        # mark paragraphs
        doc_el = parse(files["word/document.xml"])
        body_ps = doc_el.xpath("//w:body/w:p", namespaces={"w": W_NS})
        for i, c in enumerate(comments, 1):
            para = c["paragraph"]
            # find matching paragraph by text
            target = None
            want = (para.text or "").strip()
            for bp in body_ps:
                texts = "".join(bp.xpath(".//w:t/text()", namespaces={"w": W_NS}))
                if texts.strip() == want:
                    target = bp
                    break
            if target is None and body_ps:
                target = body_ps[0]
            start = OxmlElement("w:commentRangeStart")
            start.set(qn("w:id"), str(i))
            end = OxmlElement("w:commentRangeEnd")
            end.set(qn("w:id"), str(i))
            ref_r = OxmlElement("w:r")
            ref = OxmlElement("w:commentReference")
            ref.set(qn("w:id"), str(i))
            ref_r.append(ref)
            target.insert(0, start)
            target.append(end)
            target.append(ref_r)
        files["word/document.xml"] = dumps(doc_el)
        updates["word/document.xml"] = files["word/document.xml"]

    revisions = [e for k, e in extras if k == "revision"]
    if revisions:
        doc_el = parse(updates.get("word/document.xml", files["word/document.xml"]))
        body_ps = doc_el.xpath("//w:body/w:p", namespaces={"w": W_NS})
        cid = 1
        for rev in revisions:
            want = (rev["paragraph"].text or "").strip()
            target = None
            for bp in body_ps:
                texts = "".join(bp.xpath(".//w:t/text()", namespaces={"w": W_NS}))
                if texts.strip() == want or rev["old"] in texts:
                    target = bp
                    break
            if target is None:
                continue
            # Keep prefix/suffix; wrap only the changed span.
            full = "".join(target.xpath(".//w:t/text()", namespaces={"w": W_NS}))
            new, old = rev.get("new") or "", rev.get("old") or ""
            if new and new in full:
                pre, _, post = full.partition(new)
            elif old and old in full:
                pre, _, post = full.partition(old)
            else:
                pre, post = "", ""
            for child in list(target):
                if child.tag in (qn("w:r"),):
                    target.remove(child)
            def run_plain(text):
                r = OxmlElement("w:r")
                t = OxmlElement("w:t")
                t.set(qn("xml:space"), "preserve")
                t.text = text
                r.append(t)
                return r
            def run_el(tag, text, author, rid):
                el = OxmlElement(tag)
                el.set(qn("w:id"), str(rid))
                el.set(qn("w:author"), author)
                el.set(qn("w:date"), "2026-11-30T10:00:00Z")
                r = OxmlElement("w:r")
                t = OxmlElement("w:t")
                t.set(qn("xml:space"), "preserve")
                t.text = text
                r.append(t)
                el.append(r)
                return el
            if pre:
                target.append(run_plain(pre))
            if old:
                target.append(run_el("w:del", old, rev["author"], cid))
                cid += 1
            if new:
                target.append(run_el("w:ins", new, rev["author"], cid))
                cid += 1
            if post:
                target.append(run_plain(post))
        # enable trackRevisions in settings if present
        if "word/settings.xml" in files:
            settings = parse(files["word/settings.xml"])
            if not settings.xpath("//w:trackRevisions", namespaces={"w": W_NS}):
                settings.append(OxmlElement("w:trackRevisions"))
            updates["word/settings.xml"] = dumps(settings)
        updates["word/document.xml"] = dumps(doc_el)

    marks = [e for k, e in extras if k == "markAsFinal"]
    if marks:
        # custom.xml property
        custom_xml = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"
 xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
  <property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="_MarkAsFinal">
    <vt:bool>true</vt:bool>
  </property>
</Properties>'''
        updates["docProps/custom.xml"] = custom_xml.encode("utf-8")
        ct = parse(updates.get("[Content_Types].xml", files["[Content_Types].xml"]))
        if not ct.xpath("//*[local-name()='Override' and contains(@PartName, 'custom.xml')]"):
            ov = etree.SubElement(ct, "{%s}Override" % CT_NS)
            ov.set("PartName", "/docProps/custom.xml")
            ov.set("ContentType", "application/vnd.openxmlformats-officedocument.custom-properties+xml")
        updates["[Content_Types].xml"] = dumps(ct)
        rels = parse(files["_rels/.rels"])
        if not rels.xpath("//*[local-name()='Relationship' and contains(@Target, 'custom.xml')]"):
            rel = etree.SubElement(rels, "{http://schemas.openxmlformats.org/package/2006/relationships}Relationship")
            rel.set("Id", "rIdCustomLH")
            rel.set("Type", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties")
            rel.set("Target", "docProps/custom.xml")
        updates["_rels/.rels"] = dumps(rels)

    marks_w = [e for k, e in extras if k == "watermark"]
    if marks_w:
        text = marks_w[0]["text"]
        # ensure header1
        header_name = "word/header1.xml"
        header_xml = f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
 xmlns:v="urn:schemas-microsoft-com:vml"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:p>
    <w:r>
      <w:pict>
        <v:shapetype id="_x0000_t136" coordsize="21600,21600" o:spt="136" adj="10800" path="m@7,0l@8,0@8,21600@7,21600xe">
          <v:path textpathok="t"/>
        </v:shapetype>
        <v:shape id="PowerPlusWaterMarkObject" o:spid="_x0000_s1025" type="#_x0000_t136"
          style="position:absolute;margin-left:0;margin-top:0;width:500pt;height:150pt;rotation:315;z-index:-251654144;mso-position-horizontal:center;mso-position-vertical:center"
          fillcolor="#C0C0C0" stroked="f">
          <v:fill opacity=".5"/>
          <v:textpath style="font-family:Calibri;font-size:1pt" string="{text}"/>
        </v:shape>
      </w:pict>
    </w:r>
  </w:p>
</w:hdr>'''
        # If a header already exists, inject the pict into it; else add header1 and a sectPr reference
        existing_headers = [n for n in files if n.startswith("word/header") and n.endswith(".xml")]
        if existing_headers:
            hroot = parse(files[existing_headers[0]])
            # append a paragraph with the pict from the template
            tmpl = parse(header_xml.encode("utf-8"))
            for p in tmpl.xpath("//w:p", namespaces={"w": W_NS}):
                hroot.append(p)
            updates[existing_headers[0]] = dumps(hroot)
        else:
            updates[header_name] = header_xml.encode("utf-8")
            ct = parse(updates.get("[Content_Types].xml", files["[Content_Types].xml"]))
            if not ct.xpath("//*[local-name()='Override' and contains(@PartName, 'header1.xml')]"):
                ov = etree.SubElement(ct, "{%s}Override" % CT_NS)
                ov.set("PartName", "/word/header1.xml")
                ov.set("ContentType", "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml")
            updates["[Content_Types].xml"] = dumps(ct)
            rels = parse(updates.get("word/_rels/document.xml.rels", files["word/_rels/document.xml.rels"]))
            rid = "rIdHdrLH"
            rel = etree.SubElement(rels, "{http://schemas.openxmlformats.org/package/2006/relationships}Relationship")
            rel.set("Id", rid)
            rel.set("Type", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/header")
            rel.set("Target", "header1.xml")
            updates["word/_rels/document.xml.rels"] = dumps(rels)
            doc_el = parse(updates.get("word/document.xml", files["word/document.xml"]))
            sect = doc_el.xpath("//w:sectPr", namespaces={"w": W_NS})
            if sect:
                href = OxmlElement("w:headerReference")
                href.set(qn("w:type"), "default")
                href.set(qn("r:id"), rid)
                sect[0].insert(0, href)
            updates["word/document.xml"] = dumps(doc_el)

    boxes = [e for k, e in extras if k == "textbox"]
    if boxes:
        text = boxes[0]["text"]
        doc_el = parse(updates.get("word/document.xml", files["word/document.xml"]))
        body = doc_el.xpath("//w:body", namespaces={"w": W_NS})[0]
        sect = body.xpath("./w:sectPr", namespaces={"w": W_NS})
        p = OxmlElement("w:p")
        r = OxmlElement("w:r")
        drawing = etree.fromstring(f'''
        <w:drawing xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
                   xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
                   xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
                   xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
                   xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
                   xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">
          <wp:inline distT="0" distB="0" distL="0" distR="0">
            <wp:extent cx="2743200" cy="685800"/>
            <wp:docPr id="20" name="Rectangle 1"/>
            <a:graphic>
              <a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">
                <wps:wsp>
                  <wps:cNvSpPr txBox="1"/>
                  <wps:spPr>
                    <a:xfrm>
                      <a:off x="0" y="0"/>
                      <a:ext cx="2743200" cy="685800"/>
                    </a:xfrm>
                    <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
                    <a:ln><a:solidFill><a:srgbClr val="2B579A"/></a:solidFill></a:ln>
                  </wps:spPr>
                  <wps:txbx>
                    <w:txbxContent>
                      <w:p>
                        <w:r>
                          <w:t xml:space="preserve">{text}</w:t>
                        </w:r>
                      </w:p>
                    </w:txbxContent>
                  </wps:txbx>
                  <wps:bodyPr/>
                </wps:wsp>
              </a:graphicData>
            </a:graphic>
          </wp:inline>
        </w:drawing>''')
        r.append(drawing)
        p.append(r)
        if sect:
            body.insert(list(body).index(sect[0]), p)
        else:
            body.append(p)
        updates["word/document.xml"] = dumps(doc_el)

    if updates:
        # start from current path bytes, apply updates
        _patch_zip(path, updates)


def save_and_flush(doc, path):
    extras = getattr(doc, "_lh_extras", [])
    doc.save(path)
    if extras:
        flush_extras(path, extras)
