#!/usr/bin/env python3
"""Normalise Office metadata on practice files so every learner download looks the same.

xlsx: Application "Microsoft Excel", creator and lastModifiedBy "LearnHere".
docx: Application "Microsoft Office Word", creator and lastModifiedBy "LearnHere".

Only docProps/app.xml and docProps/core.xml are touched, and only when something differs, so a file that is
already right is left byte-for-byte alone. Entry order, timestamps and compression of every other part are kept.

    python3 office_meta.py DIR [DIR ...]          rewrite files in place
    python3 office_meta.py --check DIR [DIR ...]  list files that would change (exit 1 if any)
"""
import os
import re
import sys
import zipfile

AUTHOR = "LearnHere"
APPS = {".xlsx": ("Microsoft Excel", "16.0300"), ".docx": ("Microsoft Office Word", "16.0000")}


def _set_tag(xml, tag, value):
    """Set the text of <tag>...</tag> (any attributes) if the element exists, else add it before the closing tag."""
    pat = re.compile(r"(<%s(?:\s[^>]*)?>)(.*?)(</%s>)" % (re.escape(tag), re.escape(tag)), re.S)
    if pat.search(xml):
        return pat.sub(lambda m: m.group(1) + value + m.group(3), xml, count=1)
    return xml


def _fix_core(xml):
    xml = _set_tag(xml, "dc:creator", AUTHOR)
    if "<cp:lastModifiedBy" in xml:
        xml = _set_tag(xml, "cp:lastModifiedBy", AUTHOR)
    elif "</cp:coreProperties>" in xml:
        xml = xml.replace("</cp:coreProperties>", "<cp:lastModifiedBy>%s</cp:lastModifiedBy></cp:coreProperties>" % AUTHOR)
    return xml


def _fix_app(xml, app, version):
    xml = _set_tag(xml, "Application", app)
    xml = _set_tag(xml, "AppVersion", version)
    return xml


def fix_file(path, check=False):
    ext = os.path.splitext(path)[1].lower()
    if ext not in APPS:
        return False
    app, version = APPS[ext]
    with zipfile.ZipFile(path) as zin:
        infos = zin.infolist()
        data = {i.filename: zin.read(i.filename) for i in infos}
    changed = False
    if "docProps/core.xml" in data:
        old = data["docProps/core.xml"].decode("utf-8")
        new = _fix_core(old)
        if new != old:
            data["docProps/core.xml"] = new.encode("utf-8"); changed = True
    if "docProps/app.xml" in data:
        old = data["docProps/app.xml"].decode("utf-8")
        new = _fix_app(old, app, version)
        if new != old:
            data["docProps/app.xml"] = new.encode("utf-8"); changed = True
    if changed and not check:
        tmp = path + ".tmp"
        with zipfile.ZipFile(tmp, "w") as zout:
            for i in infos:
                zi = zipfile.ZipInfo(i.filename, i.date_time)
                zi.compress_type = i.compress_type
                zi.external_attr = i.external_attr
                zi.create_system = i.create_system
                zout.writestr(zi, data[i.filename])
        os.replace(tmp, path)
    return changed


# Reproducible rebuilds. coursekit build calls pin_dates on every practice file it makes. Dates are set to the
# fixed date 2026-12-01 (inside the build window, so File > Info does not show a date before the course existed;
# it is a stamp, not a claim about when a person saved the file). This touches zip entry dates,
# docProps/core.xml created/modified, PDF CreationDate/ModDate, and the same inside nested files (pptx chart
# workbooks, the files inside a practice .zip). It is not used by normalise_dir, so live files are never touched.
PIN_ZIP_DATE = (2026, 12, 1, 0, 0, 0)
PIN_STAMP = "2026-12-01T00:00:00Z"
PIN_EXTS = (".xlsx", ".xltx", ".xlsm", ".docx", ".pptx", ".zip")


def _pin_pdf(data):
    """Same-length replacement so the PDF's xref offsets stay valid."""
    def fix(m):
        inner = m.group(2)
        return m.group(1) + (b"D:20261201000000" + inner[16:]) + m.group(3)
    data = re.sub(rb"(/(?:CreationDate|ModDate)\s*\()(D:[^)]*)(\))", lambda m: fix(m) if len(m.group(2)) >= 16 else m.group(0), data)
    # fpdf2 derives the trailer /ID from the content and the date, so fix it to a hash of the pinned file (same length).
    import hashlib
    idre = re.compile(rb"(/ID\s*\[\s*<)([0-9A-Fa-f]+)(>\s*<)([0-9A-Fa-f]+)(>\s*\])")
    if idre.search(data):
        blank = idre.sub(lambda m: m.group(1) + b"0" * len(m.group(2)) + m.group(3) + b"0" * len(m.group(4)) + m.group(5), data)
        digest = hashlib.md5(blank).hexdigest().upper().encode()
        data = idre.sub(lambda m: m.group(1) + (digest * 4)[:len(m.group(2))] + m.group(3) + (digest * 4)[:len(m.group(4))] + m.group(5), data)
    return data


def _pin_zip_bytes(data):
    import io
    zin = zipfile.ZipFile(io.BytesIO(data))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as zout:
        # Sorted by name, [Content_Types].xml first: some writers emit parts in set order (PYTHONHASHSEED), so the
        # same document would otherwise change bytes between builds.
        for i in sorted(zin.infolist(), key=lambda m: (m.filename != "[Content_Types].xml", m.filename)):
            d = zin.read(i.filename)
            low = i.filename.lower()
            if i.filename == "docProps/core.xml":
                xml = d.decode("utf-8")
                for tag in ("dcterms:created", "dcterms:modified"):
                    xml = re.sub(r"(<%s(?:\s[^>]*)?>)[^<]*(</%s>)" % (re.escape(tag), re.escape(tag)),
                                 lambda m: m.group(1) + PIN_STAMP + m.group(2), xml)
                d = xml.encode("utf-8")
            elif low.endswith(PIN_EXTS) and zipfile.is_zipfile(io.BytesIO(d)):
                d = _pin_zip_bytes(d)
            elif low.endswith(".pdf"):
                d = _pin_pdf(d)
            zi = zipfile.ZipInfo(i.filename, PIN_ZIP_DATE)
            zi.compress_type = i.compress_type
            zi.external_attr = i.external_attr
            zi.create_system = i.create_system
            zout.writestr(zi, d)
    return out.getvalue()


def pin_dates(path):
    """Rewrite one practice file (any of PIN_EXTS) with fixed dates. Idempotent; returns True when it rewrote the file."""
    if os.path.splitext(path)[1].lower() not in PIN_EXTS:
        return False
    data = open(path, "rb").read()
    new = _pin_zip_bytes(data)
    if new == data:
        return False
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(new)
    os.replace(tmp, path)
    return True


def normalise_dir(root, check=False):
    hits = []
    for base, _dirs, files in os.walk(root):
        for f in sorted(files):
            if f.lower().endswith(tuple(APPS)) and not f.startswith("~$"):
                p = os.path.join(base, f)
                if fix_file(p, check):
                    hits.append(p)
    return hits


if __name__ == "__main__":
    args = sys.argv[1:]
    check = "--check" in args
    dirs = [a for a in args if a != "--check"]
    if not dirs:
        sys.exit(__doc__)
    total = []
    for d in dirs:
        total += normalise_dir(d, check)
    print(("would change %d file(s)" if check else "changed %d file(s)") % len(total))
    for p in total[:20]:
        print("  " + p)
    sys.exit(1 if (check and total) else 0)
