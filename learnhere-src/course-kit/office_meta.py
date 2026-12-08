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
