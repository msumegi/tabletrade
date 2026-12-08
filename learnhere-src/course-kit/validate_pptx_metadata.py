#!/usr/bin/env python3
"""File > Info check for the practice files (.pptx and .xlsx).

Fails when core.xml or app.xml carries a tool fingerprint (python-pptx, openpyxl, "generated using ...")
in any field, or when the author is not "LearnHere" (files listed in ALLOW_AUTHOR keep a graded author).

Usage: python3 validate_pptx_metadata.py demos/range-path/practice/powerpoint-basics-canada
"""
from __future__ import annotations

import glob
import os
import re
import sys
import zipfile

BAD = re.compile(r"python-?pptx|openpyxl|xlsxwriter|generated (using|by|with)|created (using|by|with) python|libreoffice|\bpython\b", re.I)
ALLOW_AUTHOR = {  # graded exercises that deliberately set another author
    "lesson-13-more-practice.pptx": "Temp User",
    "lesson-13-more-answers.pptx": "Mapleford Library Friends",
}


def main(argv):
    d = argv[1] if len(argv) > 1 else "demos/range-path/practice/powerpoint-basics-canada"
    files = sorted(glob.glob(os.path.join(d, "*.pptx")) + glob.glob(os.path.join(d, "*.xlsx")))
    if not files:
        print("no files in", d)
        return 1
    bad = 0
    for f in files:
        name = os.path.basename(f)
        with zipfile.ZipFile(f) as z:
            for part in ("docProps/core.xml", "docProps/app.xml"):
                if part not in z.namelist():
                    continue
                x = z.read(part).decode("utf8", "replace")
                body = re.sub(r"<\?xml[^>]*\?>|xmlns(:\w+)?=\"[^\"]*\"", "", x)  # ignore namespace URLs
                m = BAD.search(body)
                if m:
                    bad += 1
                    print(f"FAIL {name} {part}: contains {m.group(0)!r}")
            core = z.read("docProps/core.xml").decode("utf8", "replace")
            m = re.search(r"<dc:creator[^>]*>([^<]*)</dc:creator>", core)
            author = m.group(1) if m else ""
            want = ALLOW_AUTHOR.get(name, "LearnHere")
            if author != want:
                bad += 1
                print(f"FAIL {name}: author {author!r}, expected {want!r}")
    print(f"checked {len(files)} files: {bad} problems")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
