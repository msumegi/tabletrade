#!/usr/bin/env python3
"""Honest hours for a LearnHere course JSON.

Same rules as coursekit.py (bar point 3):
  reading 150 words a minute; worked example 5 min; practice task 15 min
  (or the minutes it says); quiz 1 min a question; figure or picture 1 min;
  simulation 2 min; in-lesson check 1 min; final exam 1.5 min a question.

Usage:
  python3 hours.py --sync-demo demos/range-path/data/demo-store.json demos/range-path/data/courses/*.json   # staff/funder sample hours
  python3 hours.py demos/range-path/data/courses/word-basics-canada.json          # report only
  python3 hours.py --apply demos/range-path/data/courses/*.json                     # write hoursLabel
Courses built by coursekit.py (lessons with minutesBreakdown) are reported, not changed.
"""
import html, json, math, re, sys

WPM = 150
RULES = {"example": 5, "workedExample": 5, "assignment": 15, "quiz": 1, "figure": 1, "annotatedImage": 1,
         "simulation": 2, "check": 1, "exam": 1.5}


def text_of(node):
    out = []
    def walk(x, key=""):
        if isinstance(x, str):
            if key in ("id", "type", "src", "href", "url", "answer", "kind", "app", "sim", "answerHash", "sealed", "hash"):
                return
            out.append(html.unescape(re.sub(r"<[^>]+>", " ", x)))
        elif isinstance(x, list):
            for y in x:
                walk(y, key)
        elif isinstance(x, dict):
            for k, v in x.items():
                walk(v, k)
    walk(node)
    return " ".join(out)


def words(s):
    return len(s.split())


def lesson_minutes(lesson):
    parts = {"reading": 0.0, "examples": 0, "practice": 0, "quiz": 0, "figures": 0, "simulations": 0, "checks": 0}
    w = (words(text_of(lesson.get("sections", []))) + words(text_of(lesson.get("assignment") or {}))
         + words(text_of(lesson.get("html", ""))))
    parts["reading"] = w / WPM
    for section in lesson.get("sections", []):
        for b in section.get("blocks", []):
            t = b.get("type")
            if t in ("example", "workedExample"):
                parts["examples"] += RULES[t]
            elif t in ("figure", "annotatedImage"):
                parts["figures"] += 1
            elif t == "simulation":
                parts["simulations"] += 2
            elif t == "check":
                parts["checks"] += 1
    if lesson.get("assignment"):
        parts["practice"] = lesson["assignment"].get("minutes", RULES["assignment"])
    parts["quiz"] = len(lesson.get("quiz", []))
    total = sum(parts.values())
    return math.ceil(total), w, parts


def course_report(course):
    lessons = []
    for L in course.get("lessons", []):
        if L.get("minutesBreakdown"):
            # coursekit build: its own breakdown is the source of truth (same rules, full block info)
            parts = {k: float(v) for k, v in L["minutesBreakdown"].items()}
            w = (L.get("stats") or {}).get("teachingWords", 0)
            lessons.append((L.get("number"), L.get("minutes", math.ceil(sum(parts.values()))), w, parts))
            continue
        m, w, parts = lesson_minutes(L)
        lessons.append((L.get("number"), m, w, parts))
    fe = course.get("finalExam") or {}
    n_exam = fe.get("draw") or len(fe.get("questions") or [])
    fq = course.get("finalQuiz")
    if not n_exam and fq:
        n_exam = len(fq if isinstance(fq, list) else fq.get("questions", []))
    exam = round(n_exam * RULES["exam"])
    projects = sum(pr.get("minutes", 0) for pr in ((course.get("projects") or {}).get("projects") or []))
    total = sum(m for _, m, _, _ in lessons) + projects + exam
    return lessons, exam, total


def label(course, total, lessons):
    h = total / 60
    shown = ("%.1f" % h).rstrip("0").rstrip(".")
    avg = round(sum(m for _, m, _, _ in lessons) / max(1, len(lessons)))
    if total < 60:
        return (f"About {int(round(total / 5.0) * 5)} minutes in total: {len(lessons)} short lessons of about {avg} minutes each, plus the final quiz. "
                "Calculated from the word count (150 words a minute) and the activities. This is a short guide, not a full course.")
    return (f"About {shown} hours in total: {len(lessons)} lessons of about {avg} minutes each, plus the final exam. "
            "Calculated from the word count (150 words a minute) and the activities in each lesson. "
            "A person has not timed a full lesson yet, so this is a calculated estimate.")


def sync_demo(store_path, course_paths):
    """Write statedCourseHours in the staff/funder sample store from the same calculation as the course pages."""
    totals = {}
    for p in course_paths:
        c = json.load(open(p, encoding="utf8"))
        _, _, total = course_report(c)
        totals[c["slug"]] = total
    store = json.load(open(store_path, encoding="utf8"))
    changed = 0
    for row in store.get("courseAssignments", []):
        cid = row.get("courseId")
        if cid not in totals:
            continue
        hours = round(totals[cid] / 60, 1)
        if row.get("statedCourseHours") != hours:
            print(f"   demo store {cid}: statedCourseHours {row.get('statedCourseHours')} -> {hours}")
            changed += 1
        row["statedCourseHours"] = hours
        row["statedHoursNote"] = (f"SAMPLE ESTIMATE. About {hours} hours, calculated by hours.py from the course content "
                                  "(words read at 150 a minute plus a set time for each activity). Not a timer, and not measured seat time.")
    with open(store_path, "w", encoding="utf8") as f:
        json.dump(store, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print(f"demo store: {changed} hours updated")


def main(argv):
    if "--sync-demo" in argv:
        i = argv.index("--sync-demo")
        store = argv[i + 1]
        sync_demo(store, [a for a in argv[i + 2:] if not a.startswith("--")])
        return
    apply = "--apply" in argv
    paths = [a for a in argv if not a.startswith("--")]
    for p in paths:
        course = json.load(open(p, encoding="utf8"))
        lessons, exam, total = course_report(course)
        built = any(L.get("minutesBreakdown") for L in course.get("lessons", []))
        pj = sum(pr.get("minutes", 0) for pr in ((course.get("projects") or {}).get("projects") or []))
        pm = sum((L.get("practiceMore") or {}).get("minutes", 0) for L in course.get("lessons", []))
        print(f"{course['slug']}: {total} min = {total/60:.1f} h  (exam {exam} min, projects {pj} min, practice more {pm} min inside lessons){'  [coursekit build, not changed]' if built else ''}")
        for n, m, w, parts in lessons:
            print(f"   lesson {n}: {m} min, {w} words, " + ", ".join(f"{k} {v:.0f}" for k, v in parts.items() if v))
        old = (course.get("player") or {}).get("hoursLabel", "")
        if old:
            print("   current label:", old[:90])
        if apply and not built:
            course.setdefault("player", {})
            course["player"]["estimatedMinutes"] = total
            course["player"]["hoursLabel"] = label(course, total, lessons)
            with open(p, "w", encoding="utf8") as f:
                json.dump(course, f, ensure_ascii=False, indent=2)
                f.write("\n")
            print("   new label:", course["player"]["hoursLabel"][:90])


if __name__ == "__main__":
    main(sys.argv[1:])
