"""Inspect and help build checkable Word practice files (python-docx).

Fields a learner can read off in Word, and that we can verify:
  title          File > Info title (core property)
  author         File > Info author
  heading1       text of the first Heading 1
  heading2       text of the first Heading 2
  heading1count  how many Heading 1 paragraphs
  style0         style name of the first body paragraph (index 0)
  styleHeading   style name of the first Heading 1
  header         first header paragraph with text
  footer         first footer paragraph with text
  firstLine      first non-empty paragraph text
  lastLine       last non-empty paragraph text
  table0r        number of rows in the first table
  table0c        number of columns in the first table
  table0         text of first table cell (0,0)
  table0last     text of the last cell in the first table
  count:<word>   how many times a whole word appears (case-insensitive)
  sections       number of sections
  orientation    portrait or landscape (first section)
  columns        number of columns in the first section (1 if not set)
"""
from __future__ import annotations

import re
from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.shared import Cm, Inches, Pt, RGBColor
from docx.oxml import OxmlElement


def _paras(doc):
    return [p for p in doc.paragraphs]


def _style_name(p):
    return p.style.name if p.style is not None else ""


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


def inspect(path):
    doc = Document(path)
    paras = _paras(doc)
    texts = [p.text for p in paras]
    nonempty = [(i, p) for i, p in enumerate(paras) if (p.text or "").strip()]
    h1 = [p for p in paras if _style_name(p) == "Heading 1"]
    h2 = [p for p in paras if _style_name(p) == "Heading 2"]
    headers, footers = [], []
    orients, cols = [], []
    for sec in doc.sections:
        for p in sec.header.paragraphs:
            if p.text.strip():
                headers.append(p.text.strip())
        for p in sec.footer.paragraphs:
            if p.text.strip():
                footers.append(p.text.strip())
        orients.append("landscape" if sec.orientation == WD_ORIENT.LANDSCAPE else "portrait")
        sectPr = sec._sectPr
        grid = sectPr.find(qn("w:cols"))
        n = 1
        if grid is not None:
            n = int(grid.get(qn("w:num"), "1"))
        cols.append(n)
    out = {
        "title": (doc.core_properties.title or "").strip(),
        "author": (doc.core_properties.author or "").strip(),
        "heading1": (h1[0].text.strip() if h1 else ""),
        "heading2": (h2[0].text.strip() if h2 else ""),
        "heading1count": len(h1),
        "heading2count": len(h2),
        "style0": (_style_name(nonempty[0][1]) if nonempty else ""),
        "styleHeading": (_style_name(h1[0]) if h1 else ""),
        "header": headers[0] if headers else "",
        "footer": footers[0] if footers else "",
        "firstLine": (nonempty[0][1].text.strip() if nonempty else ""),
        "lastLine": (nonempty[-1][1].text.strip() if nonempty else ""),
        "sections": len(doc.sections),
        "orientation": orients[0] if orients else "portrait",
        "columns": cols[0] if cols else 1,
        "tableCount": len(doc.tables),
        "header2": headers[1] if len(headers) > 1 else ("" if len(doc.sections) < 2 else ""),
        "greeting": next((p.text.strip() for p in paras if p.text.strip().startswith("Dear ")), ""),
        "dateLine": next((p.text.strip() for p in paras if re.search(r"\b(January|February|March|April|May|June|July|August|September|October|November|December)\b", p.text) and re.search(r"\d{4}", p.text)), ""),
        "alt0": "",
    }
    try:
        for shape in doc.inline_shapes:
            docPr = shape._inline.docPr
            desc = (docPr.get("descr") or docPr.get("name") or "").strip()
            if desc:
                out["alt0"] = desc
                break
    except Exception:
        pass
    # header of section 2 specifically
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
        # first header-looking row, second row first cell
        if rows > 1 and cols_n:
            out["table0r2c1"] = t0.cell(1, 0).text.strip()
    bits = _all_text_bits(doc)
    out["words"] = word_count_bits(bits)
    # Pre-count common words, and leave a hook so practice files can request others via count:word
    for w in ("colour", "center", "centre", "centerpieces", "centrepieces", "color",
              "favorite", "favourite", "organization", "organisation", "practice",
              "practise", "Castor", "Paintearth", "Stettler"):
        out["count:" + w.lower()] = count_word(bits, w)
    return out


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


def set_letter_page(section):
    section.page_width = Inches(8.5)
    section.page_height = Inches(11)
    section.orientation = WD_ORIENT.PORTRAIT
    section.top_margin = Cm(2.5)
    section.bottom_margin = Cm(2.5)
    section.left_margin = Cm(2.5)
    section.right_margin = Cm(2.5)


def set_landscape(section):
    section.orientation = WD_ORIENT.LANDSCAPE
    # swap if needed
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
    cols.set(qn("w:space"), str(int(space_cm * 567)))  # twips, ~567 per cm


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
