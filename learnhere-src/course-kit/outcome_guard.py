#!/usr/bin/env python3
"""Guard course overview outcomes and repeated blurb stems.

Fails a course when:
- a rendered or stored outcome starts with "You will" or "You'll"
- an outcome copies a sentence from that course's blurb
- the outcome list has fewer than 3 items

Also reports a blurb opening stem shared by more than 3 courses.
Usage:
  python3 outcome_guard.py <range-path-root> [--live-only] [--unpublished-only]
"""
import json, os, re, sys
from html import unescape
from pathlib import Path

# Live catalogue is origin/main. Anything else in this registry is unpublished.
def live_slugs(root):
    import subprocess
    try:
        raw = subprocess.check_output(["git", "show", "origin/main:demos/range-path/data/registry.json"], cwd=root, text=True)
        return {c["slug"] for c in json.loads(raw)["courses"]}
    except Exception:
        return set()

UNPUBLISHED = {
    "quickbooks-online-canada",
    "supervisor-team-lead-basics",
    "canadian-payroll-basics",
    "family-literacy-reading-homework",
    "study-skills-learning-how-to-learn",
    "personal-taxes-basics-canada",
    "admin-assistant-office-basics",
    "medical-office-reception-alberta",
    "starting-small-business-alberta",
    "canva-social-media-basics",
    "celpip-spoken-english-prep",
    "nonprofit-board-basics-alberta",
    "time-management-workplace-productivity",
    "workplace-document-use",
}

def sentences(text):
    return [s.strip() for s in re.findall(r"[^.!?]+[.!?]+", text or "") if s.strip()]

def norm(text):
    return re.sub(r"[^a-z0-9 ]+", "", (text or "").lower()).strip()

def rendered_outcomes(page):
    if not page.exists():
        return None
    html = page.read_text(encoding="utf8")
    m = re.search(r'<section class="by-the-end">.*?</section>', html, re.S)
    if not m:
        return []
    return [re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", x))).strip() for x in re.findall(r"<li>(.*?)</li>", m.group(0), re.S)]

def stem(summary):
    words = re.findall(r"[A-Za-z']+", summary or "")
    return " ".join(w.lower() for w in words[:4])

def main(argv):
    root = Path(argv[0])
    live_only = "--live-only" in argv
    unpublished_only = "--unpublished-only" in argv
    reg = json.load(open(root / "data" / "registry.json", encoding="utf8"))
    slugs = [c["slug"] for c in reg["courses"]]
    LIVE = live_slugs(root)
    errors = []
    stems = {}
    checked = []
    for slug in slugs:
        if live_only and slug not in LIVE:
            continue
        if unpublished_only and slug in LIVE:
            continue
        course = json.load(open(root / "data" / "courses" / f"{slug}.json", encoding="utf8"))
        summary = course.get("summary") or ""
        stored = [str(x).strip() for x in ((course.get("player") or {}).get("outcomes") or []) if str(x).strip()]
        rendered = rendered_outcomes(root / "courses" / slug / "index.html")
        outcomes = rendered if rendered is not None else stored
        checked.append(slug)
        if len(outcomes) < 3:
            errors.append(f"{slug}: outcome list has {len(outcomes)} item(s); want at least 3")
        blurb_sentences = {norm(s) for s in sentences(summary)}
        for item in outcomes:
            if re.match(r"^(you will|you'll|you’ll)\b", item, re.I):
                errors.append(f"{slug}: outcome starts with You will/You'll: {item}")
            if norm(item) in blurb_sentences and norm(item):
                errors.append(f"{slug}: outcome copies a blurb sentence: {item}")
        key = stem(summary)
        if key:
            stems.setdefault(key, []).append(slug)
    stem_flags = []
    for key, hits in sorted(stems.items()):
        if len(hits) > 3:
            stem_flags.append(f"blurb stem {key!r} appears in {len(hits)} courses: {', '.join(hits)}")
    for e in errors:
        print("ERROR", e)
    for e in stem_flags:
        print("STEM", e)
    print(f"outcome-guard: {len(errors)} error(s), {len(stem_flags)} repeated stem(s), across {len(checked)} course(s)")
    return 1 if errors or stem_flags else 0

if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
