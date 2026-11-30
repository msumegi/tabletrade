"""Verify Word practice answer files against expected-answers.json using python-docx.

Usage: python3 learnhere-src/course-kit/verify_docx.py <practice-dir> <expected-answers.json>
"""
import json, os, sys
import word_docx

pdir, exp_path = sys.argv[1], sys.argv[2]
expected = json.load(open(exp_path))
bad = 0
for fname, fields in expected.items():
    src = os.path.join(pdir, fname)
    if not os.path.exists(src):
        print("FAIL missing", fname)
        bad += 1
        continue
    got = word_docx.inspect(src)
    for key, want in fields.items():
        have = got.get(key, None)
        if isinstance(want, (int, float)) and not isinstance(want, bool):
            try:
                ok = abs(float(have) - float(want)) < 0.005
            except (TypeError, ValueError):
                ok = False
        else:
            ok = str(have).strip() == str(want).strip()
        print(("OK  " if ok else "FAIL"), fname, key, "got", have, "want", want)
        bad += 0 if ok else 1
print("all answers match" if not bad else f"{bad} mismatches")
sys.exit(1 if bad else 0)
