"""LearnHere course kit: lesson Markdown -> course JSON for tools/build-pages.mjs.

Usage:
  python3 learnhere-src/course-kit/coursekit.py build excel-basics-canada \
      --private /workspace/handoffs/learnhere-private
  # if you revert regenerated practice files afterwards, re-sync the download sizes:
  python3 learnhere-src/course-kit/coursekit.py sync-bytes excel-basics-canada

Inputs (per course, in <private>/<slug>/content/ - NOT in this repo, because GitHub Pages
serves the repo root and these files hold the answers):
  course.md          front matter + outcomes, you-need, syllabus map
  lesson-NN.md       one file per lesson (see templates/lesson-template.md)
  figures.py         FIGURES = {id: spec}; optional render()/render_crops() (Word or Excel)
  practice.py        make(outdir) -> list of practice files (optional)
  projects.md, practice_more.py, legacy-blocks.json
Also private:
  <private>/<slug>/questions.md   lesson quizzes + final exam bank

Outputs:
  demos/range-path/data/courses/<slug>.json
  demos/range-path/media/<slug>/*.svg
  demos/range-path/practice/<slug>/*.(xlsx|docx)
"""
import argparse
import hashlib
import importlib.util
import json
import math
import os
import re
import sys
from html import escape

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
DEMO = os.path.join(REPO, "demos", "range-path")

# ---------- hours calculator (single source of truth) ----------
HOURS_RULES = {
    "wpm": 150,               # quality bar point 3: reading at about 150 words a minute
    "workedExampleMinutes": 5,  # follow along in Excel, per worked example
    "selfCheckMinutes": 5,
    "quizMinutesPerQuestion": 1,
    "figureMinutes": 1,        # study one illustrated diagram
    "simulationMinutes": 2,
    "checkMinutes": 1,
    "finalExamMinutesPerQuestion": 1.5,
}


def lesson_minutes(stats, practice_minutes, rules=HOURS_RULES):
    reading = stats["teachingWords"] / rules["wpm"]
    parts = {
        "reading": reading,
        "workedExamples": stats["examples"] * rules["workedExampleMinutes"],
        "tryIt": practice_minutes,
        "selfCheck": rules["selfCheckMinutes"] if stats["selfCheck"] else 0,
        "quiz": stats["quizQuestions"] * rules["quizMinutesPerQuestion"],
        "figures": stats["figures"] * rules["figureMinutes"],
        "simulations": stats["simulations"] * rules["simulationMinutes"],
        "checks": stats["checks"] * rules["checkMinutes"],
    }
    total = sum(parts.values())
    return {k: round(v, 1) for k, v in parts.items()}, int(math.ceil(total))


# ---------- answer hashing and sealing ----------
def norm_choice(s):
    return str(s).strip().upper()


def norm_text(s):
    """Classic Word/Excel-compatible normalisation used to hash typeds.

    Strip spaces, dollar signs and commas, and a leading CA before a number
    ("CA$12" -> "12"; words like "Canada" stay). Do not strip hyphens, and
    do not strip punctuation or rewrite quotes here: those belong only in
    the player fallback matcher so existing Word and Excel hashes stay put.
    """
    s = str(s).strip().lower()
    s = re.sub(r"[\s$,]", "", s)
    s = re.sub(r"^ca(?=[-.\d])", "", s)   # "CA$12" -> "12", same as the browser; words like "Mapleford" stay
    try:
        return "%.2f" % round(float(s), 2)
    except ValueError:
        return s


# ---- Wave 2 integration: per-course hashing rules ----
# Workplace Writing hashes typeds with quote folding, trailing end marks dropped (unless
# [requireEnd]) and optional [keepCommas]. Every other course keeps the classic norm_text above,
# so Word/Excel (and the other Wave 2 courses) rebuild to identical hashes.
WRITING_NORM_SLUGS = {"workplace-writing-grammar-canada"}


def fold_marks(s):
    """Fold typographic quotes/apostrophes to ASCII so Word and iPhone typeds match."""
    table = str.maketrans({
        "\u2018": "'", "\u2019": "'", "\u201b": "'", "\u2032": "'",
        "\u201c": '"', "\u201d": '"', "\u201f": '"', "\u2033": '"',
    })
    return str(s).translate(table)


def norm_text_writing(s, keep_commas=False, require_end=False):
    s = fold_marks(s).strip().lower()
    if not require_end:
        s = re.sub(r"[.?!]+$", "", s)
    s = re.sub(r"[\s$]" if keep_commas else r"[\s$,]", "", s)
    s = re.sub(r"^ca(?=[-.\d])", "", s)
    try:
        return "%.2f" % round(float(s), 2)
    except ValueError:
        return s


# Wave 3: Project Management Basics hashed typeds after dropping trailing .,;:!? (its QA-passed
# keys). The player tries that form as a match-only fallback, so Word/Excel keys are untouched.
PM_NORM_SLUGS = {"project-management-basics"}


def norm_text_pm(s):
    s = re.sub(r"[.,;:!?]+$", "", str(s).strip().lower())
    return norm_text(s)


def norm_text_for(slug, s, keep_commas=False, require_end=False):
    if slug in WRITING_NORM_SLUGS:
        return norm_text_writing(s, keep_commas=keep_commas, require_end=require_end)
    if slug in PM_NORM_SLUGS:
        return norm_text_pm(s)
    return norm_text(s)


def norm_text_loose(s):
    """Match-only fallback (Job Search): also folds curly quotes and trailing .!?;:
    (including a mark just inside a closing quote). Never strips hyphens. Build-time
    hashes use norm_text only; the player tries norm_text first, then this."""
    s = str(s).strip().lower()
    s = (s.replace("\u2018", "'").replace("\u2019", "'")
           .replace("\u201c", '"').replace("\u201d", '"'))
    s = re.sub(r"[\s$,]", "", s)
    s = re.sub(r"^ca(?=[-.\d])", "", s)
    s = re.sub(r'[.!?;:]+(?=["\']?$)', "", s)
    s = re.sub(r"[.!?;:]+$", "", s)
    try:
        return "%.2f" % round(float(s), 2)
    except ValueError:
        return s


def _clean_typed(s):
    return str(s).strip().rstrip(".!?")


def _typographic_variants(s):
    ascii_s = (s.replace("\u2018", "'").replace("\u2019", "'")
                .replace("\u201c", '"').replace("\u201d", '"')
                .replace("\u2014", "-").replace("\u2013", "-"))
    out = [s, ascii_s,
           ascii_s.replace("-", "\u2014"),
           ascii_s.replace("-", "\u2013"),
           ascii_s.replace("'", "\u2019"),
           ascii_s.replace("'", "\u2018"),
           ascii_s.replace('"', "\u201c"),
           ascii_s.replace('"', "\u201d"),
           ascii_s.replace("'", "\u2019").replace("-", "\u2014"),
           ascii_s.replace("'", "\u2019").replace("-", "\u2013")]
    return list(dict.fromkeys(out))


def text_candidates(s):
    """(Outlook) Primary match stays norm_text(s). Fallback strips trailing .!? ,
    normalizes quotes and dashes, and re-runs norm_text (so "1.4." -> "1.40").
    Hashes are still computed from the original norm_text only."""
    n = norm_text(s)
    out = [n]
    if n == "":
        return out
    for variant in _typographic_variants(_clean_typed(s)):
        out.append(norm_text(variant))
    return list(dict.fromkeys(out))


def text_matches(value, want):
    want_set = set(text_candidates(want))
    return any(c in want_set for c in text_candidates(value))


# Public lesson / syllabus-map key for the comparison topic, per course, exactly as each course
# was QA-passed. Courses not listed use "topic" (Excel, Word and the short guides).
TOPIC_KEY = {
    "bookkeeping-fundamentals-canada": "topic",
    "email-online-safety": "topic",
    "excel-level-2-canada": "benchmark",
    "writing-simple-grant-application-canada": "topic",
    "outlook-workplace-email": "benchmark",
    "job-search-canada": "benchmark",
    "workplace-writing-grammar-canada": "benchmark",
    # Wave 3
    "everyday-math-numeracy": "benchmark",
    "project-management-basics": "benchmark",
    "customer-service-teamwork-canada": "benchmark",
    "sin-cra-getting-paid": "benchmark",
    "invoices-expenses-gst-canada": "benchmark",
    "everyday-computers-smartphones": "benchmark",
    "everyday-work-english": "topic",
    # Wave 4
    "powerpoint-basics-canada": "benchmark",
    # New courses (2026-12-07)
    "ai-everyday-life-work": "benchmark",
    "learners-licence-reading-prep": "benchmark",
    "google-workspace-canada": "benchmark",
    "health-care-words-canada": "benchmark",
}
# Bookkeeping and Everyday Math drop the per-lesson comparison field entirely.
NO_LESSON_TOPIC = {"bookkeeping-fundamentals-canada", "everyday-math-numeracy"}


def topic_key(slug):
    return TOPIC_KEY.get(slug, "topic")


def lesson_topic_field(slug, meta):
    if slug in NO_LESSON_TOPIC:
        return {}
    val = meta.get(topic_key(slug)) or meta.get("topic") or meta.get("benchmark")
    return {topic_key(slug): val}


def hkey(slug, qid, value):
    return hashlib.sha256(f"{slug}|{qid}|{value}".encode()).hexdigest()


def answer_hash(slug, qid, value):
    return hkey(slug, qid, value)[:24]


def seal(text, slug, qid, answer):
    """XOR the text with a SHA-256 keystream from the correct answer.
    The page can open it only after the learner picks the right choice."""
    data = text.encode("utf8")
    key = hkey(slug, qid, answer + "|explain")
    out = bytearray()
    i = 0
    while len(out) < len(data):
        block = hashlib.sha256(f"{key}:{i}".encode()).digest()
        out.extend(block)
        i += 1
    return bytes(a ^ b for a, b in zip(data, out)).hex()


# ---------- inline markup ----------
def inline(s):
    """Escape and convert the small author markup to HTML.
    `code`  **strong**  *em*  [[Ctrl+S]] -> <kbd>  [label](https://url)"""
    out = []
    pos = 0
    pat = re.compile(r"`([^`]+)`|\[\[([^\]]+)\]\]|(?<![\w*])\*\*([^*]+)\*\*(?![\w*])|(?<![\w*=])\*([^*\s][^*]*?)(?<!\s)\*(?![\w*])|\[([^\]]+)\]\((https?://[^)\s]+)\)")
    for m in pat.finditer(s):
        out.append(escape(s[pos:m.start()], quote=False))
        if m.group(1) is not None:
            out.append(f"<code>{escape(m.group(1), quote=False)}</code>")
        elif m.group(2) is not None:
            keys = m.group(2).split("+")
            out.append("+".join(f"<kbd>{escape(k, quote=False)}</kbd>" for k in keys))
        elif m.group(3) is not None:
            out.append(f"<strong>{escape(m.group(3), quote=False)}</strong>")
        elif m.group(4) is not None:
            out.append(f"<em>{escape(m.group(4), quote=False)}</em>")
        else:
            out.append(f'<a href="{escape(m.group(6))}" target="_blank" rel="noopener noreferrer">{escape(m.group(5), quote=False)} <span>(opens in a new tab)</span></a>')
        pos = m.end()
    out.append(escape(s[pos:], quote=False))
    return "".join(out)


def plain(s):
    """Text with the author markup removed (for word counts and labels)."""
    s = re.sub(r"\[\[([^\]]+)\]\]", r"\1", s)
    s = re.sub(r"\[([^\]]+)\]\((https?://[^)\s]+)\)", r"\1", s)
    # Remove only emphasis markup. A lone * is the multiply sign in a formula (=B2*B3, + - * /) and must survive.
    s = re.sub(r"(?<![\w*])\*\*(\S(?:.*?\S)?)\*\*(?![\w*])", r"\1", s)
    s = re.sub(r"(?<![\w*=])\*([^*\s][^*]*?)(?<!\s)\*(?![\w*])", r"\1", s)
    return s.replace("`", "")


def paragraphs_to_html(lines):
    """Blank-line separated paragraphs, '- ' bullets, '1. ' numbered lists."""
    html, para, items, kind = [], [], [], None

    def flush_para():
        if para:
            html.append("<p>" + inline(" ".join(para)) + "</p>")
            para.clear()

    def flush_list():
        nonlocal kind
        if items:
            tag = "ol" if kind == "ol" else "ul"
            html.append(f"<{tag}>" + "".join(f"<li>{inline(i)}</li>" for i in items) + f"</{tag}>")
            items.clear()
        kind = None

    for raw in lines:
        line = raw.rstrip()
        if not line.strip():
            flush_para(); flush_list(); continue
        m_ul = re.match(r"^\s*-\s+(.*)", line)
        m_ol = re.match(r"^\s*\d+\.\s+(.*)", line)
        if m_ul or m_ol:
            flush_para()
            k = "ul" if m_ul else "ol"
            if kind and kind != k:
                flush_list()
            kind = k
            items.append((m_ul or m_ol).group(1))
        elif items and raw.startswith("   "):
            items[-1] += " " + line.strip()
        else:
            flush_list(); para.append(line.strip())
    flush_para(); flush_list()
    return "".join(html)


def words(text):
    """Plain whitespace word count of the author text, markup removed."""
    return len([w for w in plain(text).split() if re.search(r"[A-Za-z0-9]", w)])


# ---------- parsing ----------
def parse_course_badges(meta):
    """Read badge-N lines from a course.md front matter, if the course defines them.

    Format: badge-1: id | Label | when-type | optional-assignment-id
    Example: badge-1: checked-a-sender | Checked a sender and a link | assignmentTried | l2-tryit
    """
    rows = []
    for key in sorted(meta, key=lambda k: (len(k), k)):
        if not re.fullmatch(r"badge-\d+", key):
            continue
        parts = [p.strip() for p in meta[key].split("|")]
        if len(parts) < 3:
            raise ValueError(f"{key} needs id | label | when-type [| assignment id]")
        bid, label, typ = parts[0], parts[1], parts[2]
        when = {"type": typ}
        if typ != "finalPassed" and len(parts) > 3 and parts[3]:
            when["id"] = parts[3]
        rows.append({"id": bid, "label": label, "when": when})
    return rows


def front_matter(text):
    m = re.match(r"^---\n(.*?)\n---\n", text, re.S)
    meta = {}
    if m:
        for line in m.group(1).splitlines():
            if ":" in line:
                k, v = line.split(":", 1)
                meta[k.strip()] = v.strip()
        text = text[m.end():]
    return meta, text


def split_h2(text):
    parts = re.split(r"^## ", text, flags=re.M)
    head = parts[0]
    out = []
    for p in parts[1:]:
        title, _, body = p.partition("\n")
        out.append((title.strip(), body))
    return head, out


def shuffle_q(q, seed, target=None):
    """Deterministic shuffle so the right answer is not always A. Re-letters A, B, C...
    target (an index) puts the right answer in that spot, so letters stay balanced."""
    import random
    rng = random.Random(seed)
    right = next(c for c in q["choices"] if c["id"] == q["answer"])
    ch = list(q["choices"])
    rng.shuffle(ch)
    if target is not None:
        t = target % len(ch)
        k = ch.index(right)
        ch[k], ch[t] = ch[t], ch[k]
    out = []
    for i, c in enumerate(ch):
        nid = "ABCDEF"[i]
        if c is right:
            q["answer"] = nid
        out.append({"id": nid, "text": c["text"]})
    q["choices"] = out
    return q


def parse_mc(lines):
    """Q:/A) ... */Explain:/Section: blocks -> list of dicts."""
    qs, cur = [], None
    for line in lines:
        s = line.strip()
        if s.startswith("Q:"):
            cur = {"prompt": s[2:].strip(), "choices": [], "answer": None, "explain": "", "section": ""}
            qs.append(cur)
        elif re.match(r"^[A-F]\)", s) and cur is not None:
            cid = s[0]
            body = s[2:].strip()
            if body.endswith(" *"):
                body = body[:-2].strip()
                cur["answer"] = cid
            cur["choices"].append({"id": cid, "text": body})
        elif s.startswith("Explain:") and cur is not None:
            cur["explain"] = s[8:].strip()
        elif s.startswith("Section:") and cur is not None:
            cur["section"] = s[8:].strip()
        elif s.startswith("Id:") and cur is not None:
            cur["id"] = s[3:].strip()
        elif s and cur is not None and cur["explain"]:
            cur["explain"] += " " + s
    for q in qs:
        if not q["answer"]:
            raise ValueError("No answer marked for: " + q["prompt"])
        if len(q["choices"]) < 3:
            raise ValueError("Fewer than 3 choices: " + q["prompt"])
    return qs


class Ctx:
    def __init__(self, slug, figures, legacy):
        self.slug = slug
        self.figures = figures
        self.legacy = legacy
        self.stats = None
        self.figure_phone = ""


def body_blocks(body, ctx, lesson_no):
    """Paragraph text plus ! directives -> block list."""
    blocks, buf = [], []
    lines = body.splitlines()
    i = 0

    def flush():
        if any(l.strip() for l in buf):
            html = paragraphs_to_html(buf)
            blocks.append({"type": "prose", "html": html})
            ctx.stats["teachingWords"] += words(" ".join(buf))
        buf.clear()

    while i < len(lines):
        line = lines[i]
        s = line.strip()
        if s.startswith("!figure "):
            flush()
            fid = s.split(None, 1)[1].strip()
            spec = ctx.figures[fid]
            # Workplace Writing also makes crops from "marks" or one per step; others: callouts only.
            if ctx.slug in WRITING_NORM_SLUGS:
                crop_src = spec.get("callouts") or spec.get("marks") or [{"n": i} for i in range(1, len(spec.get("steps") or []) + 1)]
            elif ctx.slug == "everyday-work-english":
                crop_src = spec.get("callouts") or spec.get("marks") or []
            else:
                crop_src = spec.get("callouts", [])
            fig = {
                "type": "figure", "id": fid,
                "src": f"media/{ctx.slug}/{fid}.svg",
                "alt": spec["alt"], "caption": spec.get("caption", ""),
                "steps": spec.get("steps", []),
                "crops": ([f"media/{ctx.slug}/{fid}-part{c.get('n', k)}.svg" for k, c in enumerate(crop_src, 1)]
                          if ctx.slug != "invoices-expenses-gst-canada" else _figure_crops(ctx.slug, fid, spec)),
                "label": spec.get("label") or (
                    "Drawn to match Word for Microsoft 365." if "word" in ctx.slug and "english" not in ctx.slug
                    else "Drawn for Canadian small-business bookkeeping." if "bookkeeping" in ctx.slug
                    else "Drawn to match Outlook for Microsoft 365." if "outlook" in ctx.slug
                    else "Drawn for everyday math in Canada." if "math" in ctx.slug or "numeracy" in ctx.slug
                    else "Drawn for Canadian invoices, expenses and GST/HST records." if "invoices-expenses-gst" in ctx.slug
                    else "Drawn to match Windows 11 and modern browsers." if "computer" in ctx.slug or "smartphone" in ctx.slug
                    else "A labelled drawing." if "english" in ctx.slug
                    else "Drawn to match Excel for Microsoft 365."),
            }
            # Course metadata may ask for a full-figure phone scroller instead of tight crops (Safety).
            if getattr(ctx, "figure_phone", "") == "scroll":
                fig["phoneView"] = "scroll"
                fig["crops"] = []
            blocks.append(fig)
            ctx.stats["figures"] += 1
            ctx.stats["teachingWords"] += words(spec.get("caption", "") + " " + " ".join(spec.get("steps", [])))
        elif s.startswith("!reuse "):
            flush()
            bid = s.split(None, 1)[1].strip()
            blk = ctx.legacy[bid]
            blocks.append(blk)
            if blk["type"] == "simulation":
                ctx.stats["simulations"] += 1
        elif s.startswith("!check"):
            flush()
            cid = s.split(None, 1)[1].strip()
            j = i + 1
            chunk = []
            while j < len(lines) and lines[j].strip() != "!end":
                chunk.append(lines[j]); j += 1
            q = shuffle_q(parse_mc(chunk)[0], ctx.slug + cid)
            choices = [{"id": c["id"], "text": c["text"]} for c in q["choices"]]
            blocks.append({
                "type": "check", "id": cid, "prompt": q["prompt"], "choices": choices,
                "answerHash": answer_hash(ctx.slug, cid, norm_choice(q["answer"])),
                "sealed": seal(q["explain"], ctx.slug, cid, norm_choice(q["answer"])),
            })
            ctx.stats["checks"] += 1
            i = j
        else:
            buf.append(line)
        i += 1
    flush()
    return blocks


def parse_example(title, body, ctx):
    problem, steps, result, mode = [], [], [], None
    for line in body.splitlines():
        s = line.strip()
        if s.startswith("Problem:"):
            mode = "p"; problem.append(s[8:].strip()); continue
        if s.startswith("Steps:"):
            mode = "s"; continue
        if s.startswith("Result:"):
            mode = "r"; result.append(s[7:].strip()); continue
        if not s:
            continue
        if mode == "s":
            m = re.match(r"^\d+\.\s+(.*)", s)
            if m:
                steps.append(m.group(1))
            elif steps:
                steps[-1] += " " + s
        elif mode == "p":
            problem.append(s)
        elif mode == "r":
            result.append(s)
    text = " ".join(problem + steps + result)
    ctx.stats["teachingWords"] += words(title + " " + text)
    ctx.stats["examples"] += 1
    return {
        "type": "workedExample", "title": title,
        "problem": inline(" ".join(problem)),
        "steps": [inline(x) for x in steps],
        "result": inline(" ".join(result)),
    }


CELL_CHECKS = []   # (where, answer value, tolerance, "file!Sheet!A1") -> checked against the workbook answers at build time


MONEY_WORDS = re.compile(
    r"\b(price|cost|pay|fees?|refund|wages?|salary|income|revenue|profit|dollars?|discount|drawer|change for|amount)\b",
    re.I,
)
NOT_MONEY_WORDS = re.compile(r"\b(number|count|digits?|rows?|hours?|minutes?|days?|percent)\b|%", re.I)

# QA kp-3: money answers whose label has no money word (sales report totals, shipping, a budget total,
# an exchange difference). Set per item so counts such as "Sales of 30 or more" stay plain numbers.
MONEY_OVERRIDES = {
    "excel-level-2-canada": {
        "l4-tryit-1", "l4-tryit-2", "l5-tryit-2", "l5-tryit-3", "l5-tryit-4", "l5-more-2",
        "l9-more-1", "l10-tryit-1", "l10-tryit-2", "l10-tryit-3", "l10-more-1", "l11-more-2",
        "l12-tryit-3", "l14-tryit-2", "l14-tryit-3", "l14-more-1", "l14-more-2",
        "p1-bake-sale-report-2", "p1-bake-sale-report-4",
    },
    "customer-service-teamwork-canada": {"l8-more-1"},
}


def is_numeric_answer(value):
    return re.fullmatch(r"-?[\d,]+(\.\d+)?", value.replace("$", "")) is not None


def is_money_answer(label, value, slug="", fid=""):
    """True when a typed answer is a money amount. It drives data-money, so the wrong-answer hint
    "Type numbers without the $ sign" only shows on money, not on counts, percents, measures or text.
    Only number answers can be money (QA kp-4: a sentence or a Yes/No answer that mentions CA$ is not).
    Money = a "$" or "CA$" in the key or the label, or a number whose label has a money word
    (price, cost, pay, fee, change for, amount ...) and no count or unit word (number, hours, %),
    or an item listed in MONEY_OVERRIDES."""
    if not is_numeric_answer(value):
        return False
    if fid and fid in MONEY_OVERRIDES.get(slug, ()):
        return True
    # "CA$12.00 is what percent of CA$80.00": the answer is a percent, not an amount.
    if re.search(r"\b(what|as a) percent\b", label, re.I):
        return False
    if "$" in value or "$" in label:
        return True
    if NOT_MONEY_WORDS.search(label):
        return False
    return MONEY_WORDS.search(label) is not None


# QA kp-1: the unit a number answer is measured in, so the checker drops a unit the learner types only
# when it is this unit ("31.1 miles" for miles, never "31.1 km"). Read from the label: the target of a
# conversion ("50 km in miles"), a unit in brackets ("(cm)", "(hours)", "(°C)") or a measure word in the
# label ("Total hours", "Kilometres on 19 November", "Percent complete"). Money and text answers get none.
UNIT_WORDS = [
    ("%", r"percent|per cent|%"),
    ("degF", r"°\s*f|fahrenheit"),
    ("degC", r"°\s*c|celsius"),
    ("km", r"kilomet(?:re|er)s|km"),
    ("cm", r"centimet(?:re|er)s|cm"),
    ("mm", r"millimet(?:re|er)s|mm"),
    ("m", r"met(?:re|er)s|m"),
    ("mi", r"miles"),
    ("ft", r"feet"),
    ("kg", r"kilograms|kg"),
    ("lb", r"pounds|lbs?"),
    ("L", r"lit(?:re|er)s"),
    ("h", r"hours"),
    ("min", r"minutes"),
    ("s", r"seconds"),
    ("day", r"days|workdays"),
]


def _unit_in(text):
    for unit, pat in UNIT_WORDS:
        if re.search(r"(?<![\w°])(?:" + pat + r")(?![\w])", text, re.I):
            return unit
    return None


def answer_unit(label, value, money):
    if money or not is_numeric_answer(value):
        return None
    conv = re.search(r"^\s*-?[\d.,]+\s*\S+.*?\bin\s+(.+?)(?:,|$)", label)
    if conv:
        u = _unit_in(conv.group(1))
        if u:
            return u
    br = re.search(r"\(([^)]*)\)\s*$", label)
    if br:
        u = _unit_in(br.group(1))
        if u:
            return u
        if "$" in br.group(1):
            return None
    if re.search(r"\b(number|count) of\b", label, re.I):
        return None
    # "Percent complete", "what percent of", "as a percent"; a % inside the label ("5% GST") is not the answer's unit.
    if re.search(r"\b(percent|per cent)\b", label, re.I):
        return "%"
    # A measure word naming what is counted ("Total hours", "Length in minutes", "Kilometres on 19 November").
    for unit, pat in UNIT_WORDS:
        if unit in ("%", "m", "degC", "degF"):
            continue
        if re.search(r"(?<![\w-])(?:" + pat + r")\b", label, re.I):
            # "minutes" of a meeting and "30-minute" breaks are not the answer's unit.
            if unit == "min" and re.search(r"\b(march|meeting)\s+minutes\b", label, re.I):
                continue
            return unit
    return None


def parse_tryit(title_line, body, ctx, lesson_no, prefix="Try it: ", count_words=True):
    tid, _, title = [x.strip() for x in title_line.partition("|")]
    lines, answers, meta = [], [], {}
    for line in body.splitlines():
        s = line.strip()
        mm = re.match(r"^(Minutes|Files):\s*(.+)$", s)
        if mm:
            meta[mm.group(1).lower()] = mm.group(2).strip()
            continue
        writing = ctx.slug in WRITING_NORM_SLUGS
        keep_commas = require_end = False
        also_vals = []
        if writing:
            flag_names = {f.lower() for f in re.findall(r"\[(keepCommas|requireEnd)\]", s, flags=re.I)}
            s = re.sub(r"\s*\[(keepCommas|requireEnd)\]", "", s, flags=re.I)
            keep_commas = "keepcommas" in flag_names
            require_end = "requireend" in flag_names
            ma = re.search(r"\s*\[also:\s*([^\]]+)\]", s, flags=re.I)
            if ma:
                also_vals = [v.strip() for v in ma.group(1).split("|") if v.strip()]
                s = (s[:ma.start()] + s[ma.end():]).rstrip()
        cell = None
        mc = re.search(r"\s*\[cell:\s*([^\]]+)\]\s*$", s)
        if mc:
            cell = mc.group(1).strip()
            s = s[:mc.start()].rstrip()
        also = []
        if not writing:
            # Safety: extra accepted answers, hashed into a comma-separated data-hash.
            ma = re.search(r"\s*\[also:\s*([^\]]+)\]\s*$", s)
            if ma:
                also = [x.strip() for x in re.split(r"[;|]", ma.group(1)) if x.strip()]
                s = s[:ma.start()].rstrip()
        m = re.match(r"^Answer:\s*(.+?)\s*=\s*(.+?)(?:\s*±\s*([\d.]+))?$", s)
        if m:
            label, value, tol = m.group(1), m.group(2), m.group(3)
            if cell:
                CELL_CHECKS.append((f"{tid} '{label}'", value, float(tol) if tol else 0, cell,
                                    {"slug": ctx.slug, "keep_commas": keep_commas, "require_end": require_end}))
            n = len(answers) + 1
            fid = f"{tid}-{n}"
            numeric = is_numeric_answer(value)
            item = {"id": fid, "label": label, "numeric": numeric}
            # data-money gate for every course: only money answers get the "$" hint (not counts,
            # percents, measures or text tasks). See is_money_answer.
            item["money"] = is_money_answer(label, value, ctx.slug, fid)
            # data-unit: the only unit the checker drops after the number. See answer_unit.
            unit = answer_unit(label, value, item["money"])
            if unit:
                item["unit"] = unit
            item["tolerance"] = float(tol) if tol else 0
            if writing:
                item["hash"] = answer_hash(ctx.slug, fid, norm_text_writing(value, keep_commas=keep_commas, require_end=require_end))
                if keep_commas:
                    item["keepCommas"] = True
                if require_end:
                    item["requireEndMark"] = True
                if also_vals:
                    item["alsoHashes"] = [
                        answer_hash(ctx.slug, fid, norm_text_writing(v, keep_commas=keep_commas, require_end=require_end))
                        for v in also_vals
                    ]
            else:
                item["hash"] = ",".join(answer_hash(ctx.slug, fid, norm_text_for(ctx.slug, v)) for v in [value] + also)
            answers.append(item)
        else:
            lines.append(line)
    if count_words:
        ctx.stats["teachingWords"] += words(" ".join(lines))
    out = {
        "id": tid, "title": prefix + title, "kind": "tryIt",
        "instructions": paragraphs_to_html(lines),
        "answers": answers,
        "words": words(" ".join(lines)),
    }
    if "minutes" in meta:
        out["minutes"] = int(meta["minutes"])
    if "files" in meta:
        out["fileNames"] = [f.strip() for f in meta["files"].split(",") if f.strip()]
    return out


COMPUTERS_FILE_KINDS = {
    "csv": "Spreadsheet list (.csv)",
    "zip": "Folder kit (.zip)",
    "html": "Web page (.html)",
}


def file_kind(name, slug=""):
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if slug == "everyday-computers-smartphones" and ext in COMPUTERS_FILE_KINDS:
        return COMPUTERS_FILE_KINDS[ext] + (" · answer file" if "answers" in name else "")
    kinds = {
        "xlsx": "Excel workbook (.xlsx)",
        "xltx": "Excel template (.xltx)",
        "docx": "Word document (.docx)",
        "dotx": "Word template (.dotx)",
        "pdf": "PDF file (.pdf)",
        "ics": "Calendar file (.ics)",
        "csv": "Comma-separated list (.csv)",
        "txt": "Text file (.txt)",
        "vcf": "Contact card (.vcf)",
        "eml": "Email message (.eml)",
        "pptx": "PowerPoint presentation (.pptx)",
        "jpg": "Picture (.jpg)",
        "png": "Picture (.png)",
    }
    base = kinds.get(ext, (f"File (.{ext})" if ext else "File"))
    return base + (" · answer file" if "answers" in name else "")


def file_entries(slug, names):
    files = []
    for f in names:
        p = os.path.join(DEMO, "practice", slug, f)
        solved = "answers" in f
        files.append({
            "href": f"../../../practice/{slug}/{f}", "name": f, "downloadName": f,
            "bytes": os.path.getsize(p) if os.path.exists(p) else 0,
            "kind": file_kind(f, slug),
            "label": ("Answer file: " if solved else "Example file: " if ("job-search" in slug and "example" in f.lower()) else "Practice file: ") + f,
            "solved": solved,
        })
    return files


def check_cells(expected):
    """Every typed answer tied to a practice field must match what the answer file shows."""
    bad = []
    for row in CELL_CHECKS:
        where, value, tol, ref = row[:4]
        flags = row[4] if len(row) > 4 else {}
        fname, _, cell = ref.partition("!")
        if fname not in expected or cell not in expected[fname]:
            bad.append(f"{where}: no expected value for {ref}")
            continue
        want = expected[fname][cell]
        try:
            ok = abs(float(str(value).replace(",", "").replace("$", "")) - float(want)) <= max(tol, 0.005) + 1e-9
        except (TypeError, ValueError):
            if flags.get("slug") in WRITING_NORM_SLUGS:
                kw = {"keep_commas": flags.get("keep_commas", False), "require_end": flags.get("require_end", False)}
                ok = norm_text_writing(str(value), **kw) == norm_text_writing(str(want), **kw)
            else:
                ok = text_matches(str(value), str(want))
        if not ok:
            bad.append(f"{where}: page says {value}, workbook {ref} shows {want}")
    if bad:
        raise ValueError("Try it answers do not match the answer workbooks:\n  " + "\n  ".join(bad))
    return len(CELL_CHECKS)


def parse_selfcheck(body, ctx):
    q, a, cur = [], [], None
    for line in body.splitlines():
        if line.strip().startswith("Sample answer:"):
            cur = a
            rest = line.strip()[14:].strip()
            if rest:
                a.append(rest)
            continue
        (a if cur is a else q).append(line)
    ctx.stats["teachingWords"] += words(" ".join(q))
    ctx.stats["selfCheck"] = True
    return paragraphs_to_html(q), paragraphs_to_html(a)


def _figure_crops(slug, fid, spec):
    """(GST) List close-up crop paths that were actually written next to the full drawing."""
    media = os.path.join(DEMO, "media", slug)
    callouts = spec.get("callouts") or []
    if callouts:
        paths = [f"media/{slug}/{fid}-part{c.get('n', k)}.svg" for k, c in enumerate(callouts, 1)]
        return [p for p in paths if os.path.exists(os.path.join(DEMO, p))]
    out = []
    n = 1
    while os.path.exists(os.path.join(media, f"{fid}-part{n}.svg")):
        out.append(f"media/{slug}/{fid}-part{n}.svg")
        n += 1
    return out


def slug_id(title):
    return re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:48]


def parse_lesson(path, ctx, quiz):
    text = re.sub(r"<!--.*?-->", "", open(path, encoding="utf8").read(), flags=re.S)
    meta, text = front_matter(text)
    n = int(meta["number"])
    ctx.stats = {"teachingWords": 0, "examples": 0, "figures": 0, "simulations": 0,
                 "checks": 0, "selfCheck": False, "quizQuestions": 0}
    head, parts = split_h2(text)
    sections, sources, cheat, tryit, selfcheck, more = [], [], None, None, None, None
    for title, body in parts:
        if title.startswith("Section:"):
            sid, _, stitle = [x.strip() for x in title[8:].partition("|")]
            sec_words_before = ctx.stats["teachingWords"]
            blocks = body_blocks(body, ctx, n)
            sections.append({"id": sid, "title": stitle, "blocks": blocks,
                             "words": ctx.stats["teachingWords"] - sec_words_before})
        elif title.startswith("Example:"):
            et = title[8:].strip()
            n_ex = sum(1 for s in sections if s.get("example")) + 1
            before = ctx.stats["teachingWords"]
            blk = parse_example(f"Worked example {n_ex}. {et}", body, ctx)
            sections.append({"id": f"worked-example-{n_ex}", "title": f"Worked example {n_ex}. {et}",
                             "blocks": [blk], "example": True, "words": ctx.stats["teachingWords"] - before})
        elif title.startswith("Try it:"):
            tryit = parse_tryit(title[7:].strip(), body, ctx, n)
        elif title.startswith("Practice more:"):
            more = parse_tryit(title[14:].strip(), body, ctx, n, prefix="Practice more: ", count_words=False)
        elif title.startswith("Self-check"):
            selfcheck = parse_selfcheck(body, ctx)
        elif title.startswith("Cheat sheet"):
            items = [plain(l.strip()[2:]) for l in body.splitlines() if l.strip().startswith("- ")]
            cheat = {"id": f"l{n}-cheat", "title": meta.get("cheatTitle", meta["title"]), "items": items}
        elif title.startswith("Sources"):
            for l in body.splitlines():
                l = l.strip()
                if l.startswith("- ") and "|" in l:
                    label, url = [x.strip() for x in l[2:].rsplit("|", 1)]
                    sources.append({"label": label, "url": url})
    if selfcheck:
        q_html, a_html = selfcheck
        sections.append({"id": "self-check", "title": "Self-check", "words": 0, "blocks": [
            {"type": "prose", "html": q_html},
            {"type": "check", "title": "Show a sample answer", "prompt": "Answer in your own words first, then compare.", "body": a_html},
        ]})
    if cheat:
        sections[-1]["blocks"].append(dict({"type": "cheatSheet"}, **cheat))
    qlist = quiz.get(n, [])
    ctx.stats["quizQuestions"] = len(qlist)
    parts_min, total = lesson_minutes(ctx.stats, int(meta.get("practice-minutes", 15)))
    if more:
        # the task time already includes reading its own instructions, so its words are not added to reading time
        parts_min["practiceMore"] = more["minutes"]
        total += more["minutes"]
    # give each section its share of reading time, at least 2 minutes
    for s in sections:
        s["minutes"] = max(2, round(s.get("words", 0) / HOURS_RULES["wpm"] + (HOURS_RULES["workedExampleMinutes"] if s.get("example") else 0) + (HOURS_RULES["selfCheckMinutes"] if s["id"] == "self-check" else 0)))
    quiz_out = []
    for qi, q in enumerate(qlist, 1):
        qid = f"l{n}-q{qi}"
        q = shuffle_q(dict(q), ctx.slug + qid, target=(qi + n) )
        quiz_out.append({
            "id": qid, "prompt": q["prompt"], "choices": q["choices"],
            "answerHash": answer_hash(ctx.slug, qid, norm_choice(q["answer"])),
            "sealed": seal(q["explain"], ctx.slug, qid, norm_choice(q["answer"])) if q["explain"] else "",
        })
    files = []
    for f in meta.get("files", "").split(","):
        f = f.strip()
        if not f:
            continue
        p = os.path.join(DEMO, "practice", ctx.slug, f)
        solved = "answers" in f
        files.append({
            "href": f"../../../practice/{ctx.slug}/{f}", "name": f, "downloadName": f,
            "bytes": os.path.getsize(p) if os.path.exists(p) else 0,
            "kind": file_kind(f, ctx.slug),
            "label": ("Answer file: " if solved else "Example file: " if ("job-search" in ctx.slug and "example" in f.lower()) else "Practice file: ") + f,
            "solved": solved,
        })
    assignment = None
    if tryit:
        assignment = {"id": tryit["id"], "title": tryit["title"], "kind": "tryIt",
                      "instructions": tryit["instructions"], "answers": tryit["answers"]}
    lesson = {
        "number": n, "title": meta["title"], "minutes": total,
        "minutesBreakdown": parts_min,
        "stats": dict(ctx.stats),
        **lesson_topic_field(ctx.slug, meta),
        "sections": [{k: v for k, v in s.items() if k not in ("words", "example")} for s in sections],
        "sources": sources, "quiz": quiz_out, "files": files,
    }
    if assignment:
        lesson["assignment"] = assignment
    if more:
        lesson["practiceMore"] = {"id": more["id"], "title": more["title"], "kind": "tryIt", "extra": True,
                                  "instructions": more["instructions"], "answers": more["answers"], "minutes": more["minutes"],
                                  "files": file_entries(ctx.slug, more.get("fileNames", []))}
    return lesson


def parse_projects(path, ctx):
    if not os.path.exists(path):
        return {"intro": "", "projects": [], "sources": []}
    text = re.sub(r"<!--.*?-->", "", open(path, encoding="utf8").read(), flags=re.S)
    meta, text = front_matter(text)
    head, parts = split_h2(text)
    projects, sources = [], []
    ctx.stats = {"teachingWords": 0, "examples": 0, "figures": 0, "simulations": 0, "checks": 0, "selfCheck": False, "quizQuestions": 0}
    for title, body in parts:
        if title.startswith("Project:"):
            pr = parse_tryit(title[8:].strip(), body, ctx, 0, prefix="", count_words=False)
            projects.append({"id": pr["id"], "title": pr["title"], "kind": "tryIt", "extra": True, "project": True,
                             "instructions": pr["instructions"], "answers": pr["answers"], "minutes": pr["minutes"],
                             "files": file_entries(ctx.slug, pr.get("fileNames", []))})
        elif title.startswith("Sources"):
            for l in body.splitlines():
                l = l.strip()
                if l.startswith("- ") and "|" in l:
                    label, url = [x.strip() for x in l[2:].rsplit("|", 1)]
                    sources.append({"label": label, "url": url})
    return {"title": meta.get("title", "Projects"), "intro": paragraphs_to_html(head.splitlines()), "projects": projects, "sources": sources}


def parse_questions(path):
    """Private file: '## Lesson N quiz' and '## Lesson N exam' groups."""
    text = re.sub(r"<!--.*?-->", "", open(path, encoding="utf8").read(), flags=re.S)
    _, parts = split_h2(text)
    quiz, exam = {}, []
    for title, body in parts:
        m = re.match(r"Lesson (\d+) (quiz|exam)", title)
        if not m:
            continue
        n = int(m.group(1))
        qs = parse_mc(body.splitlines())
        if m.group(2) == "quiz":
            quiz[n] = qs
        else:
            for q in qs:
                q["lesson"] = n
            exam.extend(qs)
    return quiz, exam


def load_module(path, name):
    if not os.path.exists(path):
        return None
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    # Register first so a later private module (practice_more.py) can "import practice".
    sys.modules[name] = mod
    sys.path.insert(0, HERE)
    spec.loader.exec_module(mod)
    return mod


def normalize_office_meta(pdir, author="LearnHere"):
    """File > Info tidy for the practice files: no tool name in docProps/app.xml (xlsx says
    "Microsoft Excel", docx "Microsoft Office Word") and the creator / last-modified-by is the
    brand. Same values the 2026-12-08 live-fix batch set on the older courses; safe to re-run."""
    import zipfile, shutil, tempfile
    for name in sorted(os.listdir(pdir)):
        ext = name.rsplit(".", 1)[-1].lower()
        if ext not in ("xlsx", "docx"):
            continue
        path = os.path.join(pdir, name)
        app_name = "Microsoft Excel" if ext == "xlsx" else "Microsoft Office Word"
        with zipfile.ZipFile(path) as zin:
            infos = zin.infolist()
            data = {i.filename: zin.read(i.filename) for i in infos}
        app = data.get("docProps/app.xml", b"").decode("utf8")
        new_app = re.sub(r"<Application>[^<]*</Application>", "<Application>" + app_name + "</Application>", app)
        core = data.get("docProps/core.xml", b"").decode("utf8")
        new_core = core
        if "<dc:creator" in core:
            new_core = re.sub(r"(<dc:creator[^>]*>)[^<]*(</dc:creator>)", lambda m: m.group(1) + author + m.group(2), new_core)
        if "<cp:lastModifiedBy" in core:
            new_core = re.sub(r"(<cp:lastModifiedBy[^>]*>)[^<]*(</cp:lastModifiedBy>)", lambda m: m.group(1) + author + m.group(2), new_core)
        if new_app == app and new_core == core:
            continue
        data["docProps/app.xml"] = new_app.encode("utf8")
        data["docProps/core.xml"] = new_core.encode("utf8")
        fd, tmp = tempfile.mkstemp(suffix="." + ext, dir=pdir)
        os.close(fd)
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
            for i in infos:
                zi = zipfile.ZipInfo(i.filename, date_time=i.date_time)
                zi.compress_type = zipfile.ZIP_DEFLATED
                zi.external_attr = i.external_attr
                zout.writestr(zi, data[i.filename])
        shutil.move(tmp, path)


def build(slug, private):
    src = os.path.join(private, slug, "content")
    if not os.path.isdir(src):
        sys.exit(f"coursekit: no course source at {src}. Course source is private (it holds the answers) "
                 "and must never sit inside the published repo.")
    if os.path.commonpath([os.path.abspath(src), REPO]) == REPO:
        sys.exit(f"coursekit: {src} is inside the published repo. Move it to the private folder.")
    figmod = load_module(os.path.join(src, "figures.py"), "figures")
    figures = figmod.FIGURES if figmod else {}
    # figures -> SVG (figures.py may supply render/render_crops; else Excel diagrams)
    if figures:
        render_fn = getattr(figmod, "render", None)
        crops_fn = getattr(figmod, "render_crops", None)
        if render_fn is None:
            import excel_diagram
            render_fn = excel_diagram.render
            crops_fn = excel_diagram.render_crops
        outdir = os.path.join(DEMO, "media", slug)
        os.makedirs(outdir, exist_ok=True)
        for old in os.listdir(outdir):
            if old.endswith(".svg"):
                os.remove(os.path.join(outdir, old))
        for fid, spec in figures.items():
            spec = dict(spec, id=fid)
            open(os.path.join(outdir, fid + ".svg"), "w").write(render_fn(spec))
            if crops_fn:
                for n, svg in crops_fn(spec):
                    open(os.path.join(outdir, f"{fid}-part{n}.svg"), "w").write(svg)
    pmod = load_module(os.path.join(src, "practice.py"), "practice")
    if pmod:
        pdir = os.path.join(DEMO, "practice", slug)
        os.makedirs(pdir, exist_ok=True)
        # Remove only files this kit made before (lesson-NN-*, capstone-*). Older files stay so old links keep working.
        for old in os.listdir(pdir):
            if re.match(r"(lesson-\d\d-|capstone-|project-)", old):
                os.remove(os.path.join(pdir, old))
        os.environ["LEARNHERE_PRIVATE_COURSE"] = os.path.join(private, slug)
        pmod.make(pdir)
        expected = dict(pmod.EXPECTED)
        mmod = load_module(os.path.join(src, "practice_more.py"), "practice_more")
        if mmod:
            mmod.make(pdir)
            expected.update(mmod.EXPECTED)
        # Every practice and answer file says Application "Microsoft Excel" / "Microsoft Office Word" and creator "LearnHere".
        import office_meta
        for made in os.listdir(pdir):
            if re.match(r"(lesson-\d\d-|capstone-|project-)", made):
                office_meta.fix_file(os.path.join(pdir, made))
        json.dump(expected, open(os.path.join(private, slug, "expected-answers.json"), "w"), indent=1, default=str)
    legacy_path = os.path.join(src, "legacy-blocks.json")
    legacy = json.load(open(legacy_path)) if os.path.exists(legacy_path) else {}
    quiz, exam = parse_questions(os.path.join(private, slug, "questions.md"))
    course_meta, course_text = front_matter(re.sub(r"<!--.*?-->", "", open(os.path.join(src, "course.md"), encoding="utf8").read(), flags=re.S))
    _, cparts = split_h2(course_text)
    cblocks = {t: b for t, b in cparts}
    ctx = Ctx(slug, figures, legacy)
    ctx.figure_phone = course_meta.get("figure-phone", "")
    lesson_files = sorted(f for f in os.listdir(src) if re.match(r"lesson-\d+\.md$", f))
    CELL_CHECKS.clear()
    lessons = [parse_lesson(os.path.join(src, f), ctx, quiz) for f in lesson_files]
    projects = parse_projects(os.path.join(src, "projects.md"), ctx)
    n_cells = check_cells(expected) if pmod else 0
    # exam bank
    sec_ids = {l["number"]: {s["id"]: s["title"] for s in l["sections"]} for l in lessons}
    bank = []
    for i, q in enumerate(exam, 1):
        qid = f"x{i}"
        q = shuffle_q(dict(q), slug + qid, target=i * 3 + 1)
        n = q["lesson"]
        sid = q.get("section") or ""
        if sid and sid not in sec_ids[n]:
            raise ValueError(f"exam question {qid} points at missing section {sid} in lesson {n}")
        title = lessons[n - 1]["title"]
        bank.append({
            "id": qid, "lesson": n, "prompt": q["prompt"], "choices": q["choices"],
            "answerHash": answer_hash(slug, qid, norm_choice(q["answer"])),
            "topic": f"Lesson {n}: {title}" + (f" ({sec_ids[n][sid]})" if sid else ""),
            "review": f"../lesson-{n}/" + (f"#section-{sid}" if sid else ""),
        })
    draw = int(course_meta.get("exam-draw", 30))
    exam_minutes = draw * HOURS_RULES["finalExamMinutesPerQuestion"]
    project_min = sum(p["minutes"] for p in projects["projects"])
    more_min = sum(l.get("practiceMore", {}).get("minutes", 0) for l in lessons)
    total_min = sum(l["minutes"] for l in lessons) + project_min + exam_minutes
    hours = total_min / 60
    lo, hi = math.floor(hours * 2) / 2, math.ceil(hours * 2) / 2
    proj_part = (f", {len(projects['projects'])} longer projects (about {project_min} minutes)" if project_min else "")
    more_part = (f" That includes about {fmt_h(more_min / 60)} hours of Practice more tasks." if more_min else "")
    hours_label = (f"About {fmt_h(hours)} hours in total: {len(lessons)} lessons of about "
                   f"{round(sum(l['minutes'] for l in lessons) / len(lessons))} minutes each{proj_part}, plus about {round(exam_minutes)} minutes for the final exam.{more_part} "
                   "Worked out from the words you read (150 words a minute) and a time for each practice task. "
                   "A person has not timed a full lesson yet, so this is a calculated estimate.")

    def bullets(key):
        return [plain(l.strip()[2:]) for l in cblocks.get(key, "").splitlines() if l.strip().startswith("- ")]

    course = {
        "slug": slug,
        "title": course_meta["title"],
        "summary": course_meta["summary"],
        "goals": course_meta["summary"],
        "certificateNote": course_meta["certificateNote"],
        # Optional per-course line printed on the certificate (new courses 2026-12-07, QA m2).
        **({"certificatePrintNote": course_meta["certificate-print-note"]} if course_meta.get("certificate-print-note") else {}),
        "disclaimer": course_meta.get("disclaimer", ""),
        "includes": ["practiceFile", "checks", "assignment", "cheatSheets", "final", "sampleCertificate"],
        "badges": [
            {"id": "first-formula", "label": "Wrote a formula", "when": {"type": "simulationComplete", "id": "excel-first-formula"}},
            {"id": "practice-file", "label": "Finished the capstone", "when": {"type": "assignmentTried", "id": "excel-capstone"}},
            {"id": "final-pass", "label": "Passed the final", "when": {"type": "finalPassed"}},
        ],
        "player": {
            "version": 3,
            "outcomes": bullets("Outcomes"),
            "youNeed": bullets("What you need"),
            "hoursLabel": hours_label,
            "estimatedMinutes": round(total_min),
            "minutesSplit": {"lessons": sum(l["minutes"] for l in lessons), "practiceMore": more_min, "projects": project_min, "exam": round(exam_minutes)},
            "hoursRules": HOURS_RULES,
            "readAloud": True,
            "syllabusMap": parse_map(cblocks.get("Syllabus map", ""), slug),
            "screensNote": course_meta.get("screensNote", ""),
        },
        "finalExam": {
            "passMark": float(course_meta.get("pass-mark", 0.7)),
            "attemptLimit": int(course_meta.get("attempts", 2)),
            "requireAllLessons": True,
            "draw": draw,
            "perLessonMin": int(course_meta.get("exam-per-lesson", 2)),
            "bank": bank,
            "questions": [],
        },
        "lessons": lessons,
        "projects": projects,
        "media": {"frameClass": "frame frame-wide",
                  "src": course_meta.get("media-src", "media/course-excel.svg"),
                  "srcset": "",
                  "sizes": "(max-width: 720px) 100vw, 40rem",
                  "width": int(course_meta.get("media-width", 1280)),
                  "height": int(course_meta.get("media-height", 853)),
                  "alt": course_meta.get("media-alt", "A simple drawing of a spreadsheet grid.")},
    }
    if "word" in slug and "media-src" not in course_meta:
        course["media"]["src"] = "media/course-word.svg"
        course["media"]["alt"] = "A simple drawing of a Word document page."
    if "bookkeeping" in slug and "media-src" not in course_meta:
        course["media"]["src"] = "media/course-books.svg"
        course["media"]["alt"] = "A simple drawing of a ledger book and a stack of receipts."
    if ("computer" in slug or "smartphone" in slug) and "media-src" not in course_meta:
        course["media"]["src"] = "media/course-computers.svg"
        course["media"]["alt"] = "A simple drawing of a computer and a smartphone."
    # Word-specific syllabus heading and badges (Excel keeps the existing defaults)
    if course_meta.get("compare-title"):
        course["player"]["compareTitle"] = course_meta["compare-title"]
    elif "word" in slug:
        course["player"]["compareTitle"] = "a typical Intro to Word 365 syllabus"
    elif "computer" in slug or "smartphone" in slug:
        course["player"]["compareTitle"] = "a typical workplace computer-skills syllabus"
    if "word" in slug:
        course["badges"] = [
            {"id": "used-a-style", "label": "Used a heading style", "when": {"type": "assignmentTried", "id": "l5-tryit"}},
            {"id": "practice-file", "label": "Finished a practice letter", "when": {"type": "assignmentTried", "id": "l13-tryit"}},
            {"id": "final-pass", "label": "Passed the final", "when": {"type": "finalPassed"}},
        ]
    if "bookkeeping" in slug:
        course["badges"] = [
            {"id": "first-journal", "label": "Wrote a journal entry", "when": {"type": "assignmentTried", "id": "l5-tryit"}},
            {"id": "practice-file", "label": "Finished a month-end set of books", "when": {"type": "assignmentTried", "id": "l14-tryit"}},
            {"id": "final-pass", "label": "Passed the final", "when": {"type": "finalPassed"}},
        ]
    elif "outlook" in slug:
        course["badges"] = [
            {"id": "wrote-a-message", "label": "Wrote a clear message", "when": {"type": "assignmentTried", "id": "l2-tryit"}},
            {"id": "practice-file", "label": "Finished a meeting invite", "when": {"type": "assignmentTried", "id": "l9-tryit"}},
            {"id": "final-pass", "label": "Passed the final", "when": {"type": "finalPassed"}},
        ]
    elif "job-search" in slug:
        course["badges"] = [
            {"id": "skills-list", "label": "Built a skills list", "when": {"type": "assignmentTried", "id": "l1-tryit"}},
            {"id": "practice-file", "label": "Finished a job package", "when": {"type": "assignmentTried", "id": "p1-job-package"}},
            {"id": "final-pass", "label": "Passed the final", "when": {"type": "finalPassed"}},
        ]
    elif slug == "writing-simple-grant-application-canada":
        course["badges"] = [
            {"id": "needs-statement", "label": "Wrote a needs statement", "when": {"type": "assignmentTried", "id": "l4-tryit"}},
            {"id": "practice-file", "label": "Finished a practice budget", "when": {"type": "assignmentTried", "id": "l7-tryit"}},
            {"id": "final-pass", "label": "Passed the final", "when": {"type": "finalPassed"}},
        ]
    elif slug == "workplace-writing-grammar-canada":
        course["badges"] = [
            {"id": "plain-language", "label": "Rewrote a message in plain language", "when": {"type": "assignmentTried", "id": "l2-tryit"}},
            {"id": "practice-file", "label": "Finished a practice email", "when": {"type": "assignmentTried", "id": "l8-tryit"}},
            {"id": "final-pass", "label": "Passed the final", "when": {"type": "finalPassed"}},
        ]
    elif "math" in slug or "numeracy" in slug:
        course["badges"] = [
            {"id": "first-unit-price", "label": "Compared a unit price", "when": {"type": "assignmentTried", "id": "l6-tryit"}},
            {"id": "practice-file", "label": "Finished a job quote", "when": {"type": "assignmentTried", "id": "l13-tryit"}},
            {"id": "final-pass", "label": "Passed the final", "when": {"type": "finalPassed"}},
        ]
    elif slug == "project-management-basics":
        course["badges"] = [
            {"id": "wrote-a-charter", "label": "Wrote a short charter", "when": {"type": "assignmentTried", "id": "l2-tryit"}},
            {"id": "tracked-a-budget", "label": "Tracked a project budget", "when": {"type": "assignmentTried", "id": "l8-tryit"}},
            {"id": "final-pass", "label": "Passed the final", "when": {"type": "finalPassed"}},
        ]
    elif slug == "invoices-expenses-gst-canada":
        course["badges"] = [
            {"id": "first-invoice", "label": "Finished a practice invoice", "when": {"type": "assignmentTried", "id": "l2-tryit"}},
            {"id": "practice-file", "label": "Finished a GST tracker", "when": {"type": "assignmentTried", "id": "l11-tryit"}},
            {"id": "final-pass", "label": "Passed the final", "when": {"type": "finalPassed"}},
        ]
    elif slug == "everyday-work-english":
        course["badges"] = [
            {"id": "handoff-note", "label": "Finished a practice handoff note", "when": {"type": "assignmentTried", "id": "l5-tryit"}},
            {"id": "practice-file", "label": "Finished a practice customer reply", "when": {"type": "assignmentTried", "id": "l13-tryit"}},
            {"id": "final-pass", "label": "Passed the final", "when": {"type": "finalPassed"}},
        ]
    elif "computer" in slug or "smartphone" in slug:
        course["badges"] = [
            {"id": "found-settings", "label": "Found Settings", "when": {"type": "assignmentTried", "id": "l2-tryit"}},
            {"id": "organized-files", "label": "Organized a folder kit", "when": {"type": "assignmentTried", "id": "l4-tryit"}},
            {"id": "final-pass", "label": "Passed the final", "when": {"type": "finalPassed"}},
        ]
    # Course front matter badge-N lines override the defaults (Email & Online Safety).
    meta_badges = parse_course_badges(course_meta)
    if meta_badges:
        course["badges"] = meta_badges
    out = os.path.join(DEMO, "data", "courses", slug + ".json")
    json.dump(course, open(out, "w", encoding="utf8"), indent=1, ensure_ascii=False)
    print(f"Wrote {out}: {len(lessons)} lessons, {sum(len(l['quiz']) for l in lessons)} quiz questions, "
          f"{len(bank)} exam bank questions, {len(figures)} figures, about {fmt_h(hours)} h ({round(total_min)} min; "
          f"practice more {more_min}, projects {project_min}); {n_cells} typed answers matched to practice answer files")
    for l in lessons:
        print(f"  L{l['number']:>2} {l['minutes']:>3} min  words={l['stats']['teachingWords']:>5} ex={l['stats']['examples']} fig={l['stats']['figures']} quiz={len(l['quiz'])}  {l['title']}")


def parse_map(body, slug=""):
    rows = []
    key = topic_key(slug)
    for l in body.splitlines():
        l = l.strip()
        if l.startswith("- ") and "|" in l:
            parts = [plain(x.strip()) for x in l[2:].split("|")]
            rows.append({key: parts[0], "learnhere": parts[1], "note": parts[2] if len(parts) > 2 else ""})
    return rows


def fmt_h(h):
    return ("%.1f" % h).rstrip("0").rstrip(".")


def sync_bytes(slug):
    """Set every download's "bytes" to the size of the file on disk. Run this after reverting
    regenerated practice files (git checkout -- demos/range-path/practice), so the JSON matches the committed files."""
    path = os.path.join(DEMO, "data", "courses", slug + ".json")
    course = json.load(open(path, encoding="utf8"))
    changed = 0

    def walk(node):
        nonlocal changed
        if isinstance(node, dict):
            href = node.get("href")
            if "bytes" in node and isinstance(href, str) and "/practice/" in href:
                f = os.path.join(DEMO, "practice", href.split("/practice/", 1)[1])
                size = os.path.getsize(f) if os.path.exists(f) else 0
                if node["bytes"] != size:
                    node["bytes"] = size
                    changed += 1
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)
    walk(course)
    with open(path, "w", encoding="utf8") as fh:  # same format as build(), so no churn
        json.dump(course, fh, indent=1, ensure_ascii=False)
    print(f"sync-bytes {slug}: {changed} download sizes updated")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["build", "sync-bytes"])
    ap.add_argument("slug")
    ap.add_argument("--private", default=os.environ.get("LEARNHERE_PRIVATE", "/workspace/handoffs/learnhere-private"))
    a = ap.parse_args()
    if a.cmd == "sync-bytes":
        sync_bytes(a.slug)
    else:
        build(a.slug, a.private)
