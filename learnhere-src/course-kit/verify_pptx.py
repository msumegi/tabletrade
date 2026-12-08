"""Verify PowerPoint practice answer files against expected-answers.json, the way verify_docx.py does for Word.

Usage: python3 learnhere-src/course-kit/verify_pptx.py <practice-dir> <expected-answers.json> <private practice.py>

The private practice.py keeps DERIVE: answer file -> (practice file, {key: f(answer facts, practice facts)}).
This script reads the shipped files with ppt_pptx.inspect() (no rebuild), works out each key again and
compares it to expected-answers.json. It also checks that every .pptx/.xlsx in the folder opens.
"""
import importlib.util
import json
import os
import sys
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ppt_pptx  # noqa: E402

pdir, exp_path, practice_py = sys.argv[1], sys.argv[2], sys.argv[3]
sys.path.insert(0, os.path.dirname(os.path.abspath(practice_py)))
spec = importlib.util.spec_from_file_location("ppt_practice_private", practice_py)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

# DERIVE is filled when make() runs; build into a scratch folder only to collect the rules, then read the shipped files.
import tempfile  # noqa: E402
with tempfile.TemporaryDirectory() as scratch:
    mod.make(scratch)
rules = dict(mod.DERIVE)

expected = json.load(open(exp_path))
bad = 0
for name in sorted(os.listdir(pdir)):
    if name.endswith((".pptx", ".xlsx")):
        try:
            with zipfile.ZipFile(os.path.join(pdir, name)) as z:
                z.testzip()
                assert "[Content_Types].xml" in z.namelist()
        except Exception as exc:  # noqa: BLE001
            print("FAIL opens", name, exc)
            bad += 1
for fname, fields in expected.items():
    src = os.path.join(pdir, fname)
    if fname not in rules or not os.path.exists(src):
        print("FAIL missing", fname)
        bad += 1
        continue
    starter, derive = rules[fname]
    a = ppt_pptx.inspect(src)
    s = ppt_pptx.inspect(os.path.join(pdir, starter))
    for key, want in fields.items():
        try:
            have = derive[key](a, s)
        except Exception as exc:  # noqa: BLE001
            have = f"<error {exc}>"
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
