"""PowerPoint (.pptx) helpers for LearnHere practice files: build with python-pptx, read back with inspect().

Public kit file. It holds no answers: the private practice.py for a course decides what to build and
which facts are the typed answers. inspect() reads a .pptx (slides, titles, notes, hidden slides,
sections, pictures and alt text, shapes, groups, tables, charts, theme, master, footers, transitions,
animations, modern comments, print settings, File Info) so verify_pptx.py can re-check every answer
file against expected-answers.json.

Modern comments (ppt/comments/modernComment_*.xml + ppt/authors.xml) follow the part and
relationship types published in Microsoft's Open XML SDK (PowerPointCommentPart, PowerPointAuthorsPart)
and the CT_Comment structure in [MS-PPTX] 2.16.3.3.
"""
from __future__ import annotations

import copy
import datetime as _dt
import hashlib
import io
import math
import re
import uuid
import zipfile

from lxml import etree
from pptx import Presentation
from pptx.opc.constants import RELATIONSHIP_TYPE as RT
from pptx.opc.package import Part, XmlPart
from pptx.opc.packuri import PackURI
from pptx.oxml.ns import qn
from pptx.util import Emu, Pt

NS = {
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "c": "http://schemas.openxmlformats.org/drawingml/2006/chart",
    "p14": "http://schemas.microsoft.com/office/powerpoint/2010/main",
    "p15": "http://schemas.microsoft.com/office/powerpoint/2012/main",
    "p188": "http://schemas.microsoft.com/office/powerpoint/2018/8/main",
    "pc": "http://schemas.microsoft.com/office/powerpoint/2013/main/command",
    "mc": "http://schemas.openxmlformats.org/markup-compatibility/2006",
    "adec": "http://schemas.microsoft.com/office/drawing/2017/decorative",
}
RT_AUTHORS = "http://schemas.microsoft.com/office/2018/10/relationships/authors"
RT_MODERN_COMMENTS = "http://schemas.microsoft.com/office/2018/10/relationships/comments"
CT_AUTHORS = "application/vnd.ms-powerpoint.authors+xml"
CT_MODERN_COMMENTS = "application/vnd.ms-powerpoint.comments+xml"
EXT_SLIDE_COMMENTS = "{6950BFC3-D8DA-4A85-94F7-54DA5524770B}"
EXT_SECTIONS = "{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"
EXT_DECORATIVE = "{C183D7F6-B498-43B3-948B-1728B52AA6E4}"
WIDE = (12192000, 6858000)   # Widescreen 16:9, 13.333 in x 7.5 in
STANDARD = (9144000, 6858000)  # Standard 4:3, 10 in x 7.5 in
FIXED_TIME = _dt.datetime(2026, 12, 7, 9, 0, 0)


def _x(el, path):
    return etree.ElementBase.xpath(el, path, namespaces=NS) if isinstance(el, etree.ElementBase) else el.xpath(path, namespaces=NS)


def _guid(seed):
    """Stable GUID in braces from a seed string, so rebuilds give the same ids."""
    return "{" + str(uuid.UUID(hashlib.md5(seed.encode()).hexdigest())).upper() + "}"


# ---------------------------------------------------------------- building
def new_presentation(size=WIDE, body_pt=24, title_font=None, body_font=None):
    """Office-theme deck from python-pptx's default template, resized with its masters and layouts."""
    prs = Presentation()
    # drop python-pptx's Mac printer-settings blob; PowerPoint does not need it
    for rid, rel in list(prs.part.rels.items()):
        if rel.reltype.endswith("/printerSettings"):
            prs.part.drop_rel(rid)
    w, h = size
    fx = w / prs.slide_width
    fy = h / prs.slide_height
    if fx != 1 or fy != 1:
        for master in prs.slide_masters:
            for shp in list(master.shapes) + [s for lay in master.slide_layouts for s in lay.shapes]:
                # only shapes with their own position; layout placeholders that inherit from the master follow it
                if not _x(shp._element, "./p:spPr/a:xfrm | ./p:xfrm | ./p:grpSpPr/a:xfrm"):
                    continue
                l, t, wd, ht = shp.left, shp.top, shp.width, shp.height
                shp.left, shp.top = int(l * fx), int(t * fy)
                shp.width, shp.height = int(wd * fx), int(ht * fy)
    prs.slide_width, prs.slide_height = w, h
    master = prs.slide_masters[0]
    body = _x(master._element, "./p:txStyles/p:bodyStyle")[0]
    sizes = {1: body_pt, 2: max(body_pt - 4, 14), 3: max(body_pt - 6, 14), 4: max(body_pt - 6, 14), 5: max(body_pt - 6, 14)}
    for lvl, pt in sizes.items():
        for d in _x(body, f"./a:lvl{lvl}pPr/a:defRPr"):
            d.set("sz", str(int(pt * 100)))
    set_theme_fonts(prs, title_font or "Calibri Light", body_font or "Calibri")
    cp = prs.core_properties
    cp.author = "LearnHere"
    cp.last_modified_by = "LearnHere"
    cp.comments = ""  # python-pptx writes a "generated using ..." description; keep File > Info clean
    cp.created = FIXED_TIME
    cp.modified = FIXED_TIME
    cp.revision = 1
    cp.language = "en-CA"
    return prs


def theme_element(prs):
    part = prs.slide_masters[0].part.part_related_by(RT.THEME)
    return part, etree.fromstring(part.blob)


def _save_theme(part, root):
    part._blob = etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)


def set_theme_fonts(prs, major, minor):
    part, root = theme_element(prs)
    for tag, face in (("majorFont", major), ("minorFont", minor)):
        lat = _x(root, f".//a:fontScheme/a:{tag}/a:latin")[0]
        lat.set("typeface", face)
        for k in ("panose", "pitchFamily", "charset"):
            lat.attrib.pop(k, None)
    _save_theme(part, root)


def set_theme_name(prs, name):
    part, root = theme_element(prs)
    root.set("name", name)
    _save_theme(part, root)


def set_core(prs, title, author=None, subject=None, keywords=None):
    cp = prs.core_properties
    cp.title = title
    if author:
        cp.author = author
    if subject:
        cp.subject = subject
    if keywords:
        cp.keywords = keywords


def layout(prs, name):
    for lay in prs.slide_layouts:
        if lay.name == name:
            return lay
    raise KeyError(name)


def _lang_runs(tf, lang):
    for r in tf._txBody.iter(qn("a:rPr")):
        r.set("lang", lang)
    for r in tf._txBody.iter(qn("a:endParaRPr")):
        r.set("lang", lang)


def fill_text(tf, lines, lang="en-CA", size_pt=None):
    """lines: str or (level, str). Level 1 is the first bullet level."""
    tf.clear()
    first = True
    for item in lines:
        lvl, text = (item if isinstance(item, tuple) else (1, item))
        p = tf.paragraphs[0] if first else tf.add_paragraph()
        first = False
        p.level = lvl - 1
        r = p.add_run()
        r.text = text
        if size_pt:
            r.font.size = Pt(size_pt)
    _lang_runs(tf, lang)


def add_slide(prs, layout_name, title=None, body=None, notes=None, subtitle=None, lang="en-CA", body_pt=None, title_font=None):
    s = prs.slides.add_slide(layout(prs, layout_name))
    if title is not None and s.shapes.title is not None:
        s.shapes.title.text = title
        _lang_runs(s.shapes.title.text_frame, lang)
        if title_font:
            for r in s.shapes.title.text_frame.paragraphs[0].runs:
                r.font.name = title_font
    phs = [ph for ph in s.placeholders if ph.placeholder_format.idx != 0]
    if subtitle is not None and phs:
        fill_text(phs[0].text_frame, [subtitle], lang)
    elif body is not None and phs:
        fill_text(phs[0].text_frame, body, lang, body_pt)
    if notes:
        set_notes(s, notes, lang)
    return s


def remove_empty_placeholders(slide):
    for ph in list(slide.placeholders):
        if ph.placeholder_format.idx != 0 and ph.has_text_frame and not ph.text_frame.text.strip():
            ph._element.getparent().remove(ph._element)


def delete_title(slide):
    t = slide.shapes.title
    if t is not None:
        t._element.getparent().remove(t._element)


def set_notes(slide, text, lang="en-CA"):
    tf = slide.notes_slide.notes_text_frame
    tf.text = text
    _lang_runs(tf, lang)


def hide_slide(slide, hidden=True):
    if hidden:
        slide._element.set("show", "0")
    else:
        slide._element.attrib.pop("show", None)


def move_slide(prs, slide, new_index):
    lst = prs.slides._sldIdLst
    for sid in list(lst):
        if prs.part.related_part(sid.rId) is slide.part:
            lst.remove(sid)
            lst.insert(new_index, sid)
            return
    raise ValueError("slide not found")


def delete_slide(prs, slide):
    lst = prs.slides._sldIdLst
    for sid in list(lst):
        if prs.part.related_part(sid.rId) is slide.part:
            prs.part.drop_rel(sid.rId)
            lst.remove(sid)
            return
    raise ValueError("slide not found")


def _cnvpr(shape):
    return _x(shape._element, "./*[1]/p:cNvPr")[0]


def set_alt(shape, text):
    c = _cnvpr(shape)
    if text:
        c.set("descr", text)
    else:
        c.attrib.pop("descr", None)


def set_name(shape, name):
    _cnvpr(shape).set("name", name)


def mark_decorative(shape, on=True):
    c = _cnvpr(shape)
    for ext in _x(c, "./a:extLst/a:ext[@uri='%s']" % EXT_DECORATIVE):
        ext.getparent().remove(ext)
    if not on:
        return
    lst = c.find(qn("a:extLst"))
    if lst is None:
        lst = etree.SubElement(c, qn("a:extLst"))
    ext = etree.SubElement(lst, qn("a:ext"), uri=EXT_DECORATIVE)
    d = etree.SubElement(ext, "{%s}decorative" % NS["adec"], nsmap={"adec": NS["adec"]})
    d.set("val", "1")


def set_hidden_shape(shape, hidden=True):
    c = _cnvpr(shape)
    if hidden:
        c.set("hidden", "1")
    else:
        c.attrib.pop("hidden", None)


def add_picture(slide, path, left, top, width=None, height=None, name=None, alt=None, decorative=False):
    pic = slide.shapes.add_picture(path, left, top, width, height)
    if name:
        set_name(pic, name)
    set_alt(pic, alt or "")
    if decorative:
        mark_decorative(pic)
    return pic


def add_master_picture(prs, path, left, top, width, height, name, alt="", decorative=False):
    """Put a picture on the top slide master (e.g. a logo that shows on every slide)."""
    from pptx.oxml.shapes.picture import CT_Picture
    master = prs.slide_masters[0]
    _img, rid = master.part.get_or_add_image_part(path)
    tree = master.shapes._spTree
    ids = [int(x) for x in tree.xpath(".//p:cNvPr/@id")]
    pic = CT_Picture.new_pic(max(ids) + 1, name, alt, rid, left, top, width, height)
    tree.append(pic)
    return pic


def master_title_font(prs, face):
    master = prs.slide_masters[0]
    for d in _x(master._element, "./p:txStyles/p:titleStyle/a:lvl1pPr/a:defRPr"):
        lat = d.find(qn("a:latin"))
        if lat is None:
            lat = etree.SubElement(d, qn("a:latin"))
        lat.set("typeface", face)


def _clone_layout_ph(slide, ph_type):
    lay = slide.slide_layout
    for shp in lay.placeholders:
        if shp.placeholder_format.type is not None and _x(shp._element, f".//p:ph[@type='{ph_type}']"):
            el = copy.deepcopy(shp._element)
            tree = slide.shapes._spTree
            ids = [int(x) for x in tree.xpath(".//p:cNvPr/@id")] or [1]
            _x(el, "./p:nvSpPr/p:cNvPr")[0].set("id", str(max(ids) + 1))
            for txb in _x(el, "./p:txBody"):
                el.remove(txb)
            tree.append(el)
            return el
    raise KeyError(ph_type)


def _txbody(el, paras_xml):
    txb = etree.SubElement(el, qn("p:txBody"))
    etree.SubElement(txb, qn("a:bodyPr"))
    etree.SubElement(txb, qn("a:lstStyle"))
    for x in paras_xml:
        txb.append(etree.fromstring(x))
    return txb


def add_slide_number(slide, number):
    el = _clone_layout_ph(slide, "sldNum")
    _txbody(el, [f'<a:p xmlns:a="{NS["a"]}"><a:fld id="{_guid("sldnum")}" type="slidenum"><a:rPr lang="en-CA"/><a:t>{number}</a:t></a:fld><a:endParaRPr lang="en-CA"/></a:p>'])


def add_footer_text(slide, text):
    el = _clone_layout_ph(slide, "ftr")
    _txbody(el, [f'<a:p xmlns:a="{NS["a"]}"><a:r><a:rPr lang="en-CA"/><a:t>{_esc(text)}</a:t></a:r></a:p>'])


def add_date(slide, fixed_text=None):
    el = _clone_layout_ph(slide, "dt")
    if fixed_text:
        p = f'<a:p xmlns:a="{NS["a"]}"><a:r><a:rPr lang="en-CA"/><a:t>{_esc(fixed_text)}</a:t></a:r></a:p>'
    else:
        p = (f'<a:p xmlns:a="{NS["a"]}"><a:fld id="{_guid("dt")}" type="datetime1"><a:rPr lang="en-CA"/>'
             f'<a:t>2026-12-07</a:t></a:fld><a:endParaRPr lang="en-CA"/></a:p>')
    _txbody(el, [p])


def _esc(s):
    return (str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;"))


def set_hf(slide, sld_num=True, ftr=False, dt=False):
    """Slide-level header/footer flags (p:hf) are kept on the master in PowerPoint files; nothing to set per slide."""
    return None


def set_background(slide, rgb_hex):
    cSld = slide._element.find(qn("p:cSld"))
    for bg in cSld.findall(qn("p:bg")):
        cSld.remove(bg)
    bg = etree.fromstring(f'<p:bg xmlns:p="{NS["p"]}" xmlns:a="{NS["a"]}"><p:bgPr><a:solidFill><a:srgbClr val="{rgb_hex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>')
    cSld.insert(0, bg)


def _slide_child_insert(slide, el, before_tags):
    sld = slide._element
    for tag in before_tags:
        found = sld.find(qn(tag))
        if found is not None:
            found.addprevious(el)
            return
    sld.append(el)


TRANSITIONS = {
    # name: (xml for the transition child, needs)
    "fade": ('<p:fade/>', None),
    "vortex": ('<p14:vortex dir="r"/>', "p14"),
    "ripple": ('<p14:ripple/>', "p14"),
    "origami": ('<p15:prstTrans prst="origami"/>', "p15"),
    "curtains": ('<p15:prstTrans prst="curtains"/>', "p15"),
}


def set_transition(slide, kind="fade", adv_after_ms=None, adv_click=True, sound_rid=None, sound_name=None):
    sld = slide._element
    for old in list(sld):
        if old.tag in (qn("p:transition"), "{%s}AlternateContent" % NS["mc"]):
            sld.remove(old)
    child, needs = TRANSITIONS[kind]
    attrs = ' spd="med"'
    if not adv_click:
        attrs += ' advClick="0"'
    if adv_after_ms is not None:
        attrs += f' advTm="{int(adv_after_ms)}"'
    snd = ""
    if sound_rid:
        snd = f'<p:sndAc><p:stSnd><p:snd r:embed="{sound_rid}" name="{_esc(sound_name or "sound.wav")}"/></p:stSnd></p:sndAc>'
    ns = f'xmlns:p="{NS["p"]}" xmlns:r="{NS["r"]}" xmlns:p14="{NS["p14"]}" xmlns:p15="{NS["p15"]}" xmlns:mc="{NS["mc"]}"'
    if needs is None:
        xml = f'<p:transition {ns}{attrs}>{child}{snd}</p:transition>'
    else:
        dur = ' p14:dur="2000"'
        xml = (f'<mc:AlternateContent {ns}><mc:Choice Requires="{needs}">'
               f'<p:transition{attrs}{dur}>{child}{snd}</p:transition></mc:Choice>'
               f'<mc:Fallback><p:transition{attrs}><p:fade/>{snd}</p:transition></mc:Fallback></mc:AlternateContent>')
    el = etree.fromstring(xml)
    _slide_child_insert(slide, el, ["p:timing", "p:extLst"])


def add_wav(slide, wav_bytes, name="applause.wav"):
    part = Part(PackURI(f"/ppt/media/{name.replace('.wav', '')}_{slide.slide_id}.wav"), "audio/wav", slide.part.package, wav_bytes)
    return slide.part.relate_to(part, RT.AUDIO)


PRESETS = {
    # name: (presetID, presetClass, behaviour xml builder)
    "fade": (10, "entr"),
    "appear": (1, "entr"),
    "spin": (8, "emph"),
}


def _effect_xml(ids, spid, preset, node, para=None):
    pid, pclass = PRESETS[preset]
    tgt = f'<p:spTgt spid="{spid}">' + (f'<p:txEl><p:pRg st="{para}" end="{para}"/></p:txEl>' if para is not None else "") + '</p:spTgt>'
    a = next(ids)
    if pclass == "entr":
        b, c = next(ids), next(ids)
        inner = (f'<p:set><p:cBhvr><p:cTn id="{b}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>'
                 f'<p:tgtEl>{tgt}</p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr>'
                 f'<p:to><p:strVal val="visible"/></p:to></p:set>')
        if preset == "fade":
            inner += (f'<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="{c}" dur="500"/>'
                      f'<p:tgtEl>{tgt}</p:tgtEl></p:cBhvr></p:animEffect>')
    else:
        b = next(ids)
        inner = (f'<p:animRot by="21600000"><p:cBhvr><p:cTn id="{b}" dur="2000" fill="hold"/>'
                 f'<p:tgtEl>{tgt}</p:tgtEl><p:attrNameLst><p:attrName>r</p:attrName></p:attrNameLst></p:cBhvr></p:animRot>')
    grp = ' grpId="0"' if para is None or True else ""
    return (f'<p:par><p:cTn id="{a}" presetID="{pid}" presetClass="{pclass}" presetSubtype="0" fill="hold"{grp} nodeType="{node}">'
            f'<p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>{inner}</p:childTnLst></p:cTn></p:par>')


def set_animations(slide, effects):
    """effects: list of (shape, preset, start) with start in click/with/after; optional 4th item = paragraph index.
    Builds the main sequence the way PowerPoint stores it: one click group per On Click effect."""
    sld = slide._element
    for old in sld.findall(qn("p:timing")):
        sld.remove(old)
    if not effects:
        return
    counter = iter(range(3, 10000))
    groups = []  # each: list of (delay, [effects xml])
    for eff in effects:
        shape, preset, start = eff[:3]
        para = eff[3] if len(eff) > 3 else None
        node = {"click": "clickEffect", "with": "withEffect", "after": "afterEffect"}[start]
        if start == "click" or not groups:
            groups.append([[0, [(shape, preset, node, para)]]])
        elif start == "with":
            groups[-1][-1][1].append((shape, preset, node, para))
        else:
            prev_delay = groups[-1][-1][0]
            groups[-1].append([prev_delay + 500, [(shape, preset, node, para)]])
    body = []
    for g in groups:
        gid = next(counter)
        subs = []
        for delay, effs in g:
            sid = next(counter)
            inner = "".join(_effect_xml(counter, s.shape_id, pr, nd, pa) for s, pr, nd, pa in effs)
            subs.append(f'<p:par><p:cTn id="{sid}" fill="hold"><p:stCondLst><p:cond delay="{delay}"/></p:stCondLst><p:childTnLst>{inner}</p:childTnLst></p:cTn></p:par>')
        first_start = g[0][1][0][2]
        cond = "indefinite" if first_start == "clickEffect" else "0"
        body.append(f'<p:par><p:cTn id="{gid}" fill="hold"><p:stCondLst><p:cond delay="{cond}"/></p:stCondLst><p:childTnLst>{"".join(subs)}</p:childTnLst></p:cTn></p:par>')
    bld = "".join(f'<p:bldP spid="{s.shape_id}" grpId="0"' + (' build="p"' if any(len(e) > 3 and e[0] is s for e in effects) else "") + '/>'
                  for s in dict((e[0].shape_id, e[0]) for e in effects if e[0].has_text_frame).values())
    bld_xml = f"<p:bldLst>{bld}</p:bldLst>" if bld else ""
    xml = (f'<p:timing xmlns:p="{NS["p"]}"><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>'
           f'<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>{"".join(body)}</p:childTnLst></p:cTn>'
           f'<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>'
           f'<p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>'
           f'</p:childTnLst></p:cTn></p:par></p:tnLst>{bld_xml}</p:timing>')
    _slide_child_insert(slide, etree.fromstring(xml), ["p:extLst"])


def set_sections(prs, sections):
    """sections: list of (name, [slides]) in order."""
    pres = prs.part._element
    ext_lst = pres.find(qn("p:extLst"))
    if ext_lst is None:
        ext_lst = etree.SubElement(pres, qn("p:extLst"))
    for ext in _x(ext_lst, "./p:ext[@uri='%s']" % EXT_SECTIONS):
        ext_lst.remove(ext)
    ext = etree.Element(qn("p:ext"), uri=EXT_SECTIONS)
    sl = etree.SubElement(ext, "{%s}sectionLst" % NS["p14"], nsmap={"p14": NS["p14"]})
    for name, slides in sections:
        sec = etree.SubElement(sl, "{%s}section" % NS["p14"], name=name, id=_guid("section:" + name))
        ids = etree.SubElement(sec, "{%s}sldIdLst" % NS["p14"])
        for s in slides:
            etree.SubElement(ids, "{%s}sldId" % NS["p14"], id=str(s.slide_id))
    ext_lst.insert(0, ext)


def set_print(prs, prn_what="handouts3", clr_mode="gray"):
    """File > Print choices PowerPoint keeps in presProps (Print Layout and Color)."""
    part = prs.part.part_related_by(RT.PRES_PROPS)
    root = etree.fromstring(part.blob)
    for old in root.findall(qn("p:prnPr")):
        root.remove(old)
    prn = etree.Element(qn("p:prnPr"), prnWhat=prn_what, clrMode=clr_mode)
    # CT_PresentationProperties: htmlPubPr?, webPr?, prnPr?, showPr?, clrMru?, extLst?
    anchor = None
    for tag in ("p:showPr", "p:clrMru", "p:extLst"):
        anchor = root.find(qn(tag))
        if anchor is not None:
            break
    if anchor is not None:
        anchor.addprevious(prn)
    else:
        root.append(prn)
    data = etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)
    if isinstance(part, XmlPart):
        part._element = etree.fromstring(data)
    else:
        part._blob = data


def add_modern_comments(prs, threads):
    """threads: list of dicts {slide, author, initials, text, resolved, replies: [(author, initials, text)], created}.
    Writes ppt/authors.xml and one ppt/comments/modernComment_*.xml per slide (Microsoft 365 modern comments)."""
    if not threads:
        return
    authors = {}
    for t in threads:
        authors.setdefault(t["author"], t.get("initials", "".join(w[0] for w in t["author"].split())))
        for ra, ri, _ in t.get("replies", []):
            authors.setdefault(ra, ri)
    a_ids = {name: _guid("author:" + name) for name in authors}
    a_xml = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p188:authorLst xmlns:a="{NS["a"]}" xmlns:r="{NS["r"]}" xmlns:p188="{NS["p188"]}">'
             + "".join(f'<p188:author id="{a_ids[n]}" name="{_esc(n)}" initials="{_esc(i)}" userId="{_esc(n)}" providerId="None"/>' for n, i in authors.items())
             + "</p188:authorLst>")
    apart = Part(PackURI("/ppt/authors.xml"), CT_AUTHORS, prs.part.package, a_xml.encode())
    prs.part.relate_to(apart, RT_AUTHORS)
    by_slide = {}
    for t in threads:
        by_slide.setdefault(t["slide"].slide_id, (t["slide"], []))[1].append(t)
    for slide, items in by_slide.values():
        cms = []
        for k, t in enumerate(items):
            cid = _guid(f"cm:{slide.slide_id}:{k}:{t['text']}")
            when = t.get("created", "2026-12-01T10:00:00.000")
            status = ' status="resolved"' if t.get("resolved") else ""
            reps = ""
            if t.get("replies"):
                reps = "<p188:replyLst>" + "".join(
                    f'<p188:reply id="{_guid(f"rp:{cid}:{j}")}" authorId="{a_ids[ra]}" created="{when}"><p188:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-CA"/><a:t>{_esc(rt)}</a:t></a:r></a:p></p188:txBody></p188:reply>'
                    for j, (ra, ri, rt) in enumerate(t["replies"])) + "</p188:replyLst>"
            creation = slide_creation_id(slide)
            cms.append(
                f'<p188:cm id="{cid}" authorId="{a_ids[t["author"]]}"{status} created="{when}">'
                f'<pc:sldMkLst xmlns:pc="{NS["pc"]}"><pc:docMk/><pc:sldMk cId="{creation}" sldId="{slide.slide_id}"/></pc:sldMkLst>'
                f'{reps}'
                f'<p188:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-CA"/><a:t>{_esc(t["text"])}</a:t></a:r></a:p></p188:txBody></p188:cm>')
        xml = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p188:cmLst xmlns:a="{NS["a"]}" xmlns:r="{NS["r"]}" xmlns:p188="{NS["p188"]}">'
               + "".join(cms) + "</p188:cmLst>")
        cpart = Part(PackURI(f"/ppt/comments/modernComment_{slide.slide_id}_{slide_creation_id(slide):X}.xml"), CT_MODERN_COMMENTS, prs.part.package, xml.encode())
        rid = slide.part.relate_to(cpart, RT_MODERN_COMMENTS)
        sld = slide._element
        ext_lst = sld.find(qn("p:extLst"))
        if ext_lst is None:
            ext_lst = etree.SubElement(sld, qn("p:extLst"))
        ext = etree.SubElement(ext_lst, qn("p:ext"), uri=EXT_SLIDE_COMMENTS)
        rel = etree.SubElement(ext, "{%s}commentRel" % NS["p188"], nsmap={"p188": NS["p188"]})
        rel.set(qn("r:id"), rid)


EXT_CREATION_ID = "{BB962C8B-B14F-4D97-AF65-F5344CB8AC3E}"


def slide_creation_id(slide):
    """The slide's p14:creationId (added if missing), kept in p:cSld/p:extLst as PowerPoint writes it.
    Modern comments point at it from pc:sldMk cId."""
    cSld = slide._element.find(qn("p:cSld"))
    ext_lst = cSld.find(qn("p:extLst"))
    if ext_lst is None:
        ext_lst = etree.SubElement(cSld, qn("p:extLst"))
    found = _x(ext_lst, "./p:ext[@uri='%s']/p14:creationId/@val" % EXT_CREATION_ID)
    if found:
        return int(found[0])
    val = int(hashlib.md5(f"creation:{slide.part.partname}:{slide.slide_id}".encode()).hexdigest()[:8], 16) % 4000000000 + 1
    ext = etree.SubElement(ext_lst, qn("p:ext"), uri=EXT_CREATION_ID)
    cid = etree.SubElement(ext, "{%s}creationId" % NS["p14"], nsmap={"p14": NS["p14"]})
    cid.set("val", str(val))
    return val


def _fix_chart_axis_ids(prs):
    """python-pptx can write negative c:axId values; the schema wants unsigned ints. Map them to positive ids."""
    for part in prs.part.package.iter_parts():
        if not part.partname.startswith("/ppt/charts/chart"):
            continue
        el = part._element if hasattr(part, "_element") else None
        if el is None:
            continue
        mapping = {}
        for node in _x(el, ".//c:axId | .//c:crossAx"):
            v = int(node.get("val"))
            if v < 0:
                mapping.setdefault(v, (v & 0x7FFFFFFF) or 1)
                node.set("val", str(mapping[v]))


def save(prs, path):
    _fix_chart_axis_ids(prs)
    prs.save(path)
    _normalise_zip(path)


def _normalise_zip(path):
    """Fixed zip timestamps and order so a rebuild gives the same bytes."""
    with zipfile.ZipFile(path) as z:
        items = [(i.filename, z.read(i.filename)) for i in z.infolist()]
    first = [n for n in items if n[0] == "[Content_Types].xml"]
    rest = [n for n in items if n[0] != "[Content_Types].xml"]
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in first + rest:
            zi = zipfile.ZipInfo(name, date_time=(2026, 12, 7, 9, 0, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(zi, data)
    open(path, "wb").write(buf.getvalue())


# ---------------------------------------------------------------- reading
def _text(el):
    return "".join(el.itertext()).strip() if el is not None else ""


def _para_texts(sp):
    out = []
    for p in _x(sp, ".//p:txBody/a:p"):
        t = "".join(_x(p, "./a:r/a:t/text() | ./a:fld/a:t/text()")).strip()
        lvl = int((_x(p, "./a:pPr/@lvl") or ["0"])[0]) + 1
        if t:
            out.append((lvl, t))
    return out


def _ph(sp):
    ph = _x(sp, "./p:nvSpPr/p:nvPr/p:ph")
    if not ph:
        return None
    return ph[0].get("type", "body"), ph[0].get("idx", "0")


def _rgb_lum(hexv):
    def ch(v):
        v = v / 255
        return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = int(hexv[0:2], 16), int(hexv[2:4], 16), int(hexv[4:6], 16)
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)


def contrast(a, b):
    la, lb = _rgb_lum(a), _rgb_lum(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def inspect(path):
    prs = Presentation(path)
    z = zipfile.ZipFile(path)
    names = set(z.namelist())
    facts = {"file": path}
    facts["slideWidthIn"] = round(prs.slide_width / 914400, 3)
    facts["slideHeightIn"] = round(prs.slide_height / 914400, 3)
    tpart, troot = theme_element(prs)
    facts["themeName"] = troot.get("name", "")
    facts["themeMajor"] = (_x(troot, ".//a:fontScheme/a:majorFont/a:latin/@typeface") or [""])[0]
    facts["themeMinor"] = (_x(troot, ".//a:fontScheme/a:minorFont/a:latin/@typeface") or [""])[0]
    master = prs.slide_masters[0]
    mt = _x(master._element, "./p:txStyles/p:titleStyle/a:lvl1pPr/a:defRPr/a:latin/@typeface")
    mfont = mt[0] if mt else "+mj-lt"
    facts["masterTitleFont"] = facts["themeMajor"] if mfont.startswith("+mj") else (facts["themeMinor"] if mfont.startswith("+mn") else mfont)
    facts["masterPictures"] = [p.get("name") for p in _x(master._element, ".//p:pic/p:nvPicPr/p:cNvPr")]
    cp = prs.core_properties
    facts["author"] = cp.author or ""
    facts["title"] = cp.title or ""
    # print settings
    pp = prs.part.part_related_by(RT.PRES_PROPS)
    proot = etree.fromstring(pp.blob)
    prn = proot.find(qn("p:prnPr"))
    facts["printWhat"] = prn.get("prnWhat", "slides") if prn is not None else "slides"
    facts["printColor"] = prn.get("clrMode", "clr") if prn is not None else "clr"
    # sections
    secs = []
    id_to_n = {}
    for n, s in enumerate(prs.slides, 1):
        id_to_n[s.slide_id] = n
    for sec in _x(prs.part._element, ".//p14:sectionLst/p14:section"):
        secs.append((sec.get("name"), [id_to_n.get(int(i)) for i in _x(sec, "./p14:sldIdLst/p14:sldId/@id")]))
    facts["sections"] = secs
    # authors (modern comments)
    authors = {}
    for n in names:
        if n.startswith("ppt/authors") and n.endswith(".xml"):
            for a in etree.fromstring(z.read(n)).iter("{%s}author" % NS["p188"]):
                authors[a.get("id")] = a.get("name")
    slides = []
    for n, s in enumerate(prs.slides, 1):
        el = s._element
        info = {"n": n, "hidden": el.get("show") == "0", "layout": s.slide_layout.name}
        title_sp = None
        for sp in _x(el, ".//p:sp"):
            ph = _ph(sp)
            if ph and ph[0] in ("title", "ctrTitle"):
                title_sp = sp
        info["title"] = " ".join(t for _, t in _para_texts(title_sp)) if title_sp is not None else ""
        info["hasTitle"] = title_sp is not None and bool(info["title"])
        tf = (_x(title_sp, ".//a:rPr/a:latin/@typeface") if title_sp is not None else [])
        info["titleFont"] = tf[0] if tf else facts["masterTitleFont"]
        bodies = []
        sizes = []
        for sp in _x(el, "./p:cSld/p:spTree/p:sp"):
            ph = _ph(sp)
            if ph and ph[0] in ("body", "subTitle", "obj") or (ph and ph[0] == "body"):
                bodies.extend(_para_texts(sp))
                sizes.extend(int(v) / 100 for v in _x(sp, ".//a:r/a:rPr/@sz"))
        info["bullets"] = bodies
        info["bodySizes"] = sizes
        info["subtitle"] = " ".join(t for sp in _x(el, ".//p:sp") if (_ph(sp) or ("",))[0] == "subTitle" for _, t in _para_texts(sp))
        info["notes"] = s.notes_slide.notes_text_frame.text.strip() if s.has_notes_slide else ""
        tree = _x(el, "./p:cSld/p:spTree")[0]
        top = [c for c in tree if c.tag in (qn("p:sp"), qn("p:pic"), qn("p:grpSp"), qn("p:graphicFrame"), qn("p:cxnSp"))]
        info["readingOrder"] = [(_x(c, "./*[1]/p:cNvPr/@name") or [""])[0] for c in top]
        info["shapes"] = [{"name": (_x(c, "./*[1]/p:cNvPr/@name") or [""])[0], "hidden": (_x(c, "./*[1]/p:cNvPr/@hidden") or ["0"])[0] in ("1", "true"),
                           "kind": etree.QName(c).localname, "text": " ".join(t for _, t in _para_texts(c))} for c in top]
        info["groups"] = [{"name": (_x(g, "./p:nvGrpSpPr/p:cNvPr/@name") or [""])[0],
                           "count": len([c for c in g if c.tag in (qn("p:sp"), qn("p:pic"), qn("p:grpSp"), qn("p:cxnSp"))])}
                          for g in top if g.tag == qn("p:grpSp")]
        pics = []
        for p in _x(el, ".//p:pic"):
            c = _x(p, "./p:nvPicPr/p:cNvPr")[0]
            pics.append({"name": c.get("name", ""), "alt": c.get("descr", ""),
                         "decorative": bool(_x(c, ".//adec:decorative[@val='1']")),
                         "cx": int((_x(p, "./p:spPr/a:xfrm/a:ext/@cx") or ["0"])[0]),
                         "cy": int((_x(p, "./p:spPr/a:xfrm/a:ext/@cy") or ["0"])[0])})
        info["pictures"] = pics
        info["sldNum"] = bool(_x(el, ".//p:ph[@type='sldNum']"))
        info["sldNumText"] = "".join(_x(el, ".//p:sp[p:nvSpPr/p:nvPr/p:ph[@type='sldNum']]//a:t/text()"))
        info["footer"] = "".join(_x(el, ".//p:sp[p:nvSpPr/p:nvPr/p:ph[@type='ftr']]//a:t/text()"))
        dt = _x(el, ".//p:sp[p:nvSpPr/p:nvPr/p:ph[@type='dt']]")
        info["dateFixed"] = ("".join(_x(dt[0], ".//a:r/a:t/text()")) if dt and not _x(dt[0], ".//a:fld") else "")
        info["dateAuto"] = bool(dt and _x(dt[0], ".//a:fld"))
        bgc = _x(el, "./p:cSld/p:bg/p:bgPr/a:solidFill/a:srgbClr/@val")
        info["background"] = bgc[0] if bgc else "FFFFFF"
        info["textColors"] = sorted(set(_x(el, ".//a:rPr/a:solidFill/a:srgbClr/@val")))
        info["langs"] = sorted(set(_x(el, ".//a:rPr/@lang")))
        # tables and charts
        tables, charts = [], []
        for shp in s.shapes:
            if shp.has_table:
                tbl = shp.table
                tables.append({"rows": len(tbl.rows), "cols": len(tbl.columns),
                               "cells": [[c.text for c in r.cells] for r in tbl.rows]})
            if getattr(shp, "has_chart", False) and shp.has_chart:
                ch = shp.chart
                cel = ch.part._element
                ctitle = ch.chart_title.text_frame.text if ch.has_title else ""
                labels = [str(t) for t in _x(cel, ".//c:dLbl//a:t/text()")]
                try:
                    plot = ch.plots[0]
                    cats = [str(c) for c in plot.categories]
                    vals = list(plot.series[0].values) if plot.series else []
                    ctype = str(ch.chart_type).split(" ")[0].split(".")[-1]
                    dl = bool(plot.has_data_labels)
                except (KeyError, NotImplementedError, AttributeError, ValueError):
                    # chart kinds python-pptx cannot read (3-D bar/column): read the XML directly
                    pa = _x(cel, ".//c:plotArea/*[contains(local-name(), 'Chart')]")[0]
                    ctype = etree.QName(pa).localname
                    cats = [str(v) for v in _x(pa, "./c:ser[1]/c:cat//c:pt/c:v/text()")]
                    vals = [float(v) for v in _x(pa, "./c:ser[1]/c:val//c:pt/c:v/text()")]
                    dl = bool(_x(pa, ".//c:dLbls/c:showVal[@val='1']"))
                charts.append({"type": ctype, "title": ctitle, "categories": cats,
                               "values": vals, "dataLabels": dl, "labelTexts": labels})
        info["tables"], info["charts"] = tables, charts
        # transition
        tr = _x(el, "./p:transition | ./mc:AlternateContent/mc:Choice/p:transition")
        if tr:
            t = tr[0]
            kids = [etree.QName(k).localname if etree.QName(k).localname != "prstTrans" else k.get("prst") for k in t if etree.QName(k).localname not in ("sndAc", "extLst")]
            info["transition"] = {"type": kids[0] if kids else "none", "advTm": int(t.get("advTm")) if t.get("advTm") else None,
                                  "advClick": t.get("advClick", "1") not in ("0", "false"), "sound": bool(_x(t, ".//p:snd"))}
        else:
            info["transition"] = None
        # animations (main sequence effects)
        names_by_id = {c.get("id"): c.get("name") for c in _x(el, ".//p:cNvPr")}
        anims = []
        for ctn in _x(el, ".//p:timing//p:cTn[@presetClass]"):
            spid = (_x(ctn, ".//p:spTgt/@spid") or [""])[0]
            anims.append({"shape": names_by_id.get(spid, spid), "class": ctn.get("presetClass"), "preset": int(ctn.get("presetID")),
                          "start": {"clickEffect": "On Click", "withEffect": "With Previous", "afterEffect": "After Previous"}.get(ctn.get("nodeType"), ctn.get("nodeType"))})
        info["animations"] = anims
        # modern comments
        comments = []
        for rel in s.part.rels.values():
            if rel.reltype == RT_MODERN_COMMENTS:
                root = etree.fromstring(rel.target_part.blob)
                for cm in root.findall("{%s}cm" % NS["p188"]):
                    comments.append({"author": authors.get(cm.get("authorId"), ""), "resolved": cm.get("status") == "resolved",
                                     "text": "".join(_x(cm, "./p188:txBody//a:t/text()")),
                                     "replies": ["".join(_x(r, ".//a:t/text()")) for r in _x(cm, "./p188:replyLst/p188:reply")]})
        info["comments"] = comments
        slides.append(info)
    facts["slides"] = slides
    facts["slideCount"] = len(slides)
    facts["visibleSlides"] = sum(1 for s in slides if not s["hidden"])
    facts["hiddenCount"] = sum(1 for s in slides if s["hidden"])
    facts["commentCount"] = sum(len(s["comments"]) for s in slides)
    facts["openComments"] = sum(1 for s in slides for c in s["comments"] if not c["resolved"])
    facts["a11yMissingAlt"] = sum(1 for s in slides for p in s["pictures"] if not p["alt"].strip() and not p["decorative"])
    facts["a11yMissingTitle"] = sum(1 for s in slides if not s["hasTitle"])
    facts["a11yErrors"] = facts["a11yMissingAlt"] + facts["a11yMissingTitle"]
    facts["handout3Pages"] = math.ceil(facts["slideCount"] / 3)
    return facts
