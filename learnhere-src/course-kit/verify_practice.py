"""Recalculate answer workbooks with LibreOffice (headless) and compare the
results with expected-answers.json. LibreOffice is used only as a calculator
here; nothing in the course claims it is Excel.

Usage: python3 verify_practice.py <practice-dir> <expected-answers.json>
"""
import json, os, subprocess, sys, tempfile
from openpyxl import load_workbook

pdir, exp_path = sys.argv[1], sys.argv[2]
expected = json.load(open(exp_path))
tmp = tempfile.mkdtemp()
bad = 0
for fname, cells in expected.items():
    src = os.path.join(pdir, fname)
    subprocess.run(["soffice", "--headless", "--calc", "--convert-to", "xlsx:Calc MS Excel 2007 XML", "--outdir", tmp, src],
                   check=True, capture_output=True, timeout=120)
    wb = load_workbook(os.path.join(tmp, fname), data_only=True)
    for ref, want in cells.items():
        sheet, cell = ref.rsplit("!", 1)
        got = wb[sheet][cell].value
        ok = (abs(float(got) - float(want)) < 0.005) if isinstance(want, (int, float)) and got is not None and not isinstance(got, str) else str(got) == str(want)
        print(("OK  " if ok else "FAIL"), fname, ref, "got", got, "want", want)
        bad += 0 if ok else 1
print("all answers match" if not bad else f"{bad} mismatches")
sys.exit(1 if bad else 0)
