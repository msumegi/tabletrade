from pathlib import Path
#!/usr/bin/env python3
"""LearnHere course lint. Fails loudly (exit 1) on any error.

Checks the BUILT pages and the course JSON:
  * stray markdown symbols (` * ** [ ] _ #) in visible text outside <code>/<kbd>/<pre>
  * placeholders: TODO, TBD, lorem, "coming soon", XXX, [insert ...], {{ }}
  * links: every external source link answers HTTP 2xx/3xx (--links); downloads exist on disk
  * reading level: Flesch-Kincaid grade of lesson prose <= --max-grade (default 7)
  * structure (full courses): 800-1,200 teaching-prose words (QA's count), 2 worked examples, a Try it, a self-check,
    6+ quiz questions, exam bank >= 2 x the draw
  * no answers in the page source (data-answer=, id="exam-key", "answer": in check keys)
  * lost multiply signs: "+ - /" operator lists, =B2B3 / =B40.05 style formulas, and (with --source DIR)
    every formula with * in the source markdown must appear word for word in the built pages;
    with --pdf FILE the same checks run on the PDF text (pdftotext) for the cheat-sheet formulas
  * no quiz/exam/check question may claim the course "leaves out" or "doesn't cover" a topic
  * no question may have duplicate or case-insensitive-identical options; Word courses also fail a throwaway-distractor deny-list

Usage:
  python3 lint_course.py demos/range-path excel-basics-canada [--links] [--max-grade 7]
  python3 lint_course.py demos/range-path --all --symbols-only   # site-wide stray-symbol pass
  python3 lint_course.py demos/range-path excel-basics-canada --source PRIVATE/excel-basics-canada/content --pdf cheat.pdf
"""
import hashlib, html as H, json, os, re, sys, urllib.request
from html.parser import HTMLParser

try:
    import textstat
except ImportError:
    textstat = None

SKIP = {"code", "kbd", "pre", "script", "style", "svg", "noscript"}
STRAY = [(re.compile(r"`"), "backtick `"),
         (re.compile(r"\*\*"), "double star **"),
         (re.compile(r"(?<![=\w\d)\]])\*(?=\w)|(?<=\w)\*(?![\w\d(=$])"), "star * used as markup"),
         (re.compile(r"\[[^\]\n]{1,60}\]\((?:https?:|/|\.)"), "markdown link [x](y)"),
         (re.compile(r"(?m)^\s*#{1,6}\s"), "markdown heading #"),
         (re.compile(r"\[\[|\]\]"), "unrendered [[key]]")]
LOST_STAR = [
    (re.compile(r"\+\s*(?:add,?\s*)?-\s*(?:subtract,?\s*)?/"), "operator list without * (+ - /)"),
    (re.compile(r"subtract,\s*multiply"), "'multiply' with no * sign"),
    (re.compile(r"=(?=[A-Z(\$])[^\s,;]*?(?<![A-Z])\$?[A-Z]{1,3}\$?\d+\$?[A-Z]{1,3}\$?\d+"), "two cell references run together (=B2B3)"),
    (re.compile(r"=(?=[A-Z(\$])[^\s,;]*?(?<![A-Z])\$?[A-Z]{1,3}\$?\d+\.\d"), "cell reference runs into a number (=B40.05)"),
]
LEAVES_OUT = re.compile(r"\b(leaves? out|left out|leaving out|does(?:n't| not) cover|not covered|not taught|does(?:n't| not) teach|skips?)\b", re.I)
FORMULA = re.compile(r"=[A-Z$(][^\s|]*\*[^\s|]*")


def prose_words(lesson):
    n = 0
    for sec in lesson.get("sections", []):
        if sec.get("id") in ("review", "self-check"):
            continue
        for b in sec.get("blocks", []):
            if b.get("type") == "prose":
                t = H.unescape(re.sub(r"<[^>]+>", " ", b.get("html", "")))
                n += len([x for x in t.split() if re.search(r"[A-Za-z0-9]", x)])
    return n


def star_formulas(md_text):
    out = []
    for m in FORMULA.finditer(md_text.replace("`", "")):
        f = m.group(0).rstrip(".,;:")
        while f.endswith(")") and f.count(")") > f.count("("):
            f = f[:-1]
        if not re.search(r"\*\*", f):
            out.append(f)
    return out


def lost_star_errors(label, text):
    errs = []
    for rx, name in LOST_STAR:
        for m in rx.finditer(text):
            ctx = text[max(0, m.start() - 30): m.end() + 30].replace("\n", " ")
            errs.append(f"{label}: {name}: …{ctx}…")
    return errs


PLACEHOLDER = re.compile(r"\b(TODO|TBD|FIXME|XXX|lorem ipsum)\b|coming soon|\[insert[^\]]*\]|\{\{|\}\}", re.I)


class Text(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skip = 0
        self.parts = []
        self.links = []
        self.in_main = 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in SKIP:
            self.skip += 1
        if tag == "a" and a.get("href"):
            self.links.append(a["href"])

    def handle_endtag(self, tag):
        if tag in SKIP and self.skip:
            self.skip -= 1

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


def full_text(path):
    """All text a reader can see, code and kbd included (formulas live in <code>)."""
    src = open(path, encoding="utf8").read()
    src = re.sub(r"<(script|style|svg|noscript)[^>]*>.*?</\1>", " ", src, flags=re.S)
    return H.unescape(re.sub(r"<[^>]+>", "", src))


def visible(path):
    t = Text()
    t.feed(open(path, encoding="utf8").read())
    return " ".join(t.parts), t.links


def lesson_prose(path):
    """Text of the lesson body only (inside <main>, outside code), for reading level."""
    src = open(path, encoding="utf8").read()
    m = re.search(r"<main[^>]*>(.*)</main>", src, re.S)
    body = m.group(1) if m else src
    body = re.sub(r"<(nav|code|kbd|pre|script|style|svg|button|form)[^>]*>.*?</\1>", " ", body, flags=re.S)
    # headings and list items are sentences for a reader; end them with a full stop
    body = re.sub(r"</(h[1-6]|li|p|figcaption|td|th|legend|label|summary)>", ". ", body)
    text = H.unescape(re.sub(r"<[^>]+>", " ", body))
    text = re.sub(r"\s+", " ", text)
    text = re.sub(r"(\.\s*){2,}", ". ", text)
    return text


def check_links(urls):
    bad = []
    for u in sorted(set(urls)):
        try:
            req = urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0 LearnHere-lint"}, method="GET")
            with urllib.request.urlopen(req, timeout=25) as r:
                if r.status >= 400:
                    bad.append((u, r.status))
        except Exception as e:  # noqa
            code = getattr(e, "code", None)
            # canada.ca often refuses scripted requests from data-centre networks; that is a test limit, not a broken link
            if "canada.ca" in u and code in (None, 403):
                print(f"  WARN could not reach (test limit, check by hand): {u} ({e})")
            else:
                bad.append((u, code or str(e)[:60]))
    return bad


def main(argv):
    root = argv[0]
    rest = argv[1:]
    links = "--links" in rest
    symbols_only = "--symbols-only" in rest
    max_grade = 7.0
    if "--max-grade" in rest:
        max_grade = float(rest[rest.index("--max-grade") + 1])
    source = rest[rest.index("--source") + 1] if "--source" in rest else None
    pdf = rest[rest.index("--pdf") + 1] if "--pdf" in rest else None
    rest = [a for i, a in enumerate(rest) if not (i > 0 and rest[i - 1] in ("--source", "--pdf"))]
    reg = json.load(open(os.path.join(root, "data", "registry.json")))
    slugs = [c["slug"] for c in reg["courses"]] if "--all" in rest else [a for a in rest if not a.startswith("--") and not re.match(r"^\d", a)]
    errors, warnings = [], []
    for slug in slugs:
        cdir = os.path.join(root, "courses", slug)
        course = json.load(open(os.path.join(root, "data", "courses", slug + ".json"), encoding="utf8"))
        # Public JSON has no exam bank. Read the private sidecar (in memory only) so the bank checks still run.
        _fe = course.get("finalExam")
        if _fe is not None and not _fe.get("bank"):
            _side = os.path.join(os.environ.get("LEARNHERE_PRIVATE", "/workspace/handoffs/learnhere-private"), slug, "exam-bank.json")
            if os.path.exists(_side):
                _fe["bank"] = json.load(open(_side, encoding="utf8")).get("bank", [])
            else:
                _fe["_sidecarMissing"] = _side
        pages = []
        for dp, _, fs in os.walk(cdir):
            pages += [os.path.join(dp, f) for f in fs if f == "index.html"]
        ext = []
        all_text = []
        for page in sorted(pages):
            rel = os.path.relpath(page, root)
            text, hrefs = visible(page)
            all_text.append(full_text(page))
            errors += lost_star_errors(rel, text)
            for rx, name in STRAY:
                for m in rx.finditer(text):
                    ctx = text[max(0, m.start() - 30): m.end() + 30].replace("\n", " ")
                    errors.append(f"{rel}: stray {name}: …{ctx}…")
            for m in PLACEHOLDER.finditer(text):
                errors.append(f"{rel}: placeholder '{m.group(0)}'")
            raw = open(page, encoding="utf8").read()
            for m in re.finditer(r"[A-Za-z0-9=$]<(em|strong)>", raw):
                ctx = re.sub(r"<[^>]+>", "", raw[max(0, m.start() - 30): m.end() + 40]).replace("\n", " ")
                errors.append(f"{rel}: a * in a formula turned into {m.group(1)} (the * is lost): …{ctx}…")
            if symbols_only:
                continue
            src = open(page, encoding="utf8").read()
            if course.get("player", {}).get("version") == 3:
                if "data-answer=" in src or 'id="exam-key"' in src or re.search(r'class="check-key">\{"answer"', src):
                    errors.append(f"{rel}: answer key visible in page source")
            for h in hrefs:
                if h.startswith("http"):
                    ext.append(h)
                elif h.startswith("../") and re.search(r"\.(xlsx|xltx|docx|dotx|pdf|svg|csv)$", h):
                    target = os.path.normpath(os.path.join(os.path.dirname(page), h))
                    if not os.path.exists(target):
                        errors.append(f"{rel}: missing download {h}")
        if symbols_only:
            continue
        # every * formula in the source must survive into the built pages (and the cheat-sheet PDF)
        if source and os.path.isdir(source):
            joined = re.sub(r"\s+", " ", " ".join(all_text))
            cheat = []
            n_src = 0
            for fn in sorted(os.listdir(source)):
                if not fn.endswith(".md"):
                    continue
                md = open(os.path.join(source, fn), encoding="utf8").read()
                for f in star_formulas(md):
                    n_src += 1
                    if f not in joined:
                        errors.append(f"{slug}: source formula {f} ({fn}) is not on any built page word for word")
                cm = re.search(r"## Cheat sheet\n(.*?)(?=\n## |\Z)", md, re.S)
                if cm:
                    cheat += star_formulas(cm.group(1))
                    if re.search(r"\* multiply", cm.group(1)):
                        cheat.append("* multiply")
            for fn in ("course.md",):
                cp = os.path.join(source, fn)
                if os.path.exists(cp) and "+ - * /" in open(cp, encoding="utf8").read() and "+ - * /" not in joined:
                    errors.append(f"{slug}: course outcome '+ - * /' lost its * on the built pages")
            print(f"  source check: {n_src} formulas with * in {source}")
            if pdf:
                import subprocess
                ptxt = subprocess.run(["pdftotext", "-layout", pdf, "-"], capture_output=True, text=True).stdout
                pj = re.sub(r"\s+", " ", ptxt)
                errors += lost_star_errors(os.path.basename(pdf), pj)
                for f in cheat:
                    if f not in pj:
                        errors.append(f"{os.path.basename(pdf)}: cheat-sheet item {f} missing or changed in the PDF text")
                print(f"  PDF check: {len(cheat)} cheat-sheet items with * in {os.path.basename(pdf)}")
        elif pdf:
            errors.append("--pdf needs --source to know what the cheat sheet should say")
        # every "About N hours" on the course's pages must agree with the calculated hours (hours.py / coursekit)
        lab = re.search(r"About ([\d.]+) hours", (course.get("player") or {}).get("hoursLabel") or "")
        if lab:
            calc = float(lab.group(1))
            for page in pages:
                # whole-course claims only ("About 19 hours over 9 weeks", "About 18.8 hours in total", "18.8 hours of study")
                for m in re.finditer(r"[Aa]bout ([\d.]+) hours (?=in total|over \d+ weeks)|([\d.]+) hours of study", full_text(page)):
                    said = float(m.group(1) or m.group(2))
                    if abs(said - calc) > 0.5:
                        errors.append(f"{os.path.relpath(page, root)}: says about {said:g} hours, calculated {calc}")
        # no question may claim the course leaves a topic out
        qs = []
        for q in course.get("finalExam", {}).get("bank", []):
            qs.append(("exam " + str(q.get("id")), q))
        for L in course.get("lessons", []):
            for q in L.get("quiz", []):
                qs.append((f"L{L.get('number')} quiz {q.get('id')}", q))
        for label, q in qs:
            blob = " ".join([q.get("prompt", "")] + [c if isinstance(c, str) else str(c.get("text", c)) for c in q.get("choices", [])])
            m = LEAVES_OUT.search(blob)
            if m:
                errors.append(f"{slug} {label}: question claims the course '{m.group(0)}' something; check the syllabus map: {q.get('prompt','')[:80]}")

        def _choice_text(c):
            if isinstance(c, str):
                return c
            if isinstance(c, dict):
                return str(c.get("text", c))
            return str(c)

        def _all_mcq(node, ctx):
            found = []
            if isinstance(node, dict):
                if "choices" in node:
                    found.append((ctx + " " + str(node.get("id", "")), node))
                for k, v in node.items():
                    found.extend(_all_mcq(v, ctx))
            elif isinstance(node, list):
                for v in node:
                    found.extend(_all_mcq(v, ctx))
            return found

        # Fail on duplicate options (any course) and on throwaway Word / job-search distractors.
        # Joke / throwaway options only. Do not flag legitimate teaching (e.g. leave a SIN off a résumé).
        MCQ_DENY = re.compile(
            r"printer tray|speed of the printer|every printer|different printer|"
            r"wall clock|\.mp3|\.exe|virus scan|"
            r"deletes? the (whole )?file|deletes the table|closes word|"
            r"add a SIN|put a SIN|want to add a SIN|request for a Social Insurance|"
            r"forever|turns? off the monitor|"
            r"copy deletes|cut prints|walk away|made-up language|"
            r"zip of the printer|required by law|no styles and no checks|"
            r"us spelling only|wordart on every sentence|square page|banner paper|"
            r"memory of the fees|changes the language to french|"
            r"canada never|never uses dates|"
            r"a new computer|you need a new computer|the whole computer|"
            r"scroll lock|"
            r"word cannot print|cannot print a letter|cannot hold a date|"
            r"cannot save a \.docx|cannot make three columns|"
            r"cannot be used in word|"
            r"status bar clock|status bar cannot show|"
            r"never save at all|"
            r"only word 2003|only google docs|only the phone app|"
            r"the time of day|"
            r"sending a text message|"
            r"every time you type a single letter|"
            r"paints a picture|vertical stack of letters|"
            r"only the word hue|footnote on page|"
            r"only changes the paper size|language only changes the paper|"
            r"improve the spelling of the body|"
            r"placed in the file name|"
            r"delete the source|delete all the text|"
            r"only on the ruler|"
            r"already on the web|"
            r"prices should never line up|"
            r"deletes one of the files|"
            r"copy also closes|closes the document|"
            r"\bjoke\b|prettier letterhead|work for free forever|designing a new logo|"
            r"birth certificate|SIN fee|walk out without a word|"
            r"official rules (forbid|require|say|set)|"
            r"send a SIN with|send your SIN|send their SIN|"
            r"\bcourt\b|co-author|Christmas|slogans?|\bparking\b|\bpun\b|"
            r"password|not allowed to|go home",
            re.I,
        )
        CONTRAST_PAIRS = (
            ("canada", "united states"),
            ("tabs", "spaces"),
            ("2.54", "1.91"),
            ("normal", "moderate"),
            ("narrow", "moderate"),
            ("narrow", "normal"),
            ("letter", "legal"),
            ("letter", "a4"),
            ("letter", "tabloid"),
            ("paper size", "file size"),
        )

        def _punct_norm(s):
            s = re.sub(r"[^\w\s]+", " ", s.casefold())
            return re.sub(r"\s+", " ", s).strip()

        def _jac_tokens(s):
            return set(re.findall(r"[a-z0-9]+(?:\.[0-9]+)?", s.casefold()))

        def _jaccard(a, b):
            A, B = _jac_tokens(a), _jac_tokens(b)
            if not A or not B:
                return 0.0
            return len(A & B) / len(A | B)

        def _is_contrast(a, b):
            na, nb = a.casefold(), b.casefold()
            for x, y in CONTRAST_PAIRS:
                if (x in na and y in nb) or (y in na and x in nb):
                    return True
            return False

        for label, q in _all_mcq(course, slug):
            texts = [_choice_text(c).strip() for c in (q.get("choices") or [])]
            if len(texts) < 2:
                continue
            # Exact or punctuation-normalised duplicates (any course).
            seen = {}
            for i, tx in enumerate(texts):
                nrm = _punct_norm(tx)
                if nrm in seen:
                    errors.append(
                        f"{slug} {label}: duplicate options {texts[seen[nrm]]!r} and {texts[i]!r}"
                    )
                else:
                    seen[nrm] = i
            if "word" in slug or "job-search" in slug:
                for tx in texts:
                    if MCQ_DENY.search(tx):
                        errors.append(f"{slug} {label}: throwaway distractor {tx!r}")
                # Near-paraphrase options in the same item, with pedagogical contrast exceptions.
                for i in range(len(texts)):
                    for j in range(i + 1, len(texts)):
                        if _is_contrast(texts[i], texts[j]):
                            continue
                        if _jaccard(texts[i], texts[j]) >= 0.6:
                            errors.append(
                                f"{slug} {label}: near-duplicate options {texts[i]!r} and {texts[j]!r}"
                            )
        if "job-search" in slug:
            # Cue words (hard + soft synonyms), lower-case starts, near-duplicates,
            # shared distractor suffixes, and a "drop cue options, then pick the
            # longest" heuristic. Keys may use a careful cue word; wrong options
            # should almost never use one.
            CUE = re.compile(
                r"\b(only|always|never|every|all|any|must|cannot|"
                r"just|each|whatever|no matter|sure to|whole|entire)\b",
                re.I,
            )

            def _is_key(q, idx):
                qid = str(q.get("id") or "")
                letter = "ABCD"[idx]
                want = hashlib.sha256(f"{slug}|{qid}|{letter}".encode()).hexdigest()[:24]
                return q.get("answerHash") == want

            def _len(s):
                return len(re.sub(r"\s+", " ", s.strip()))

            def _jaccard_js(a, b):
                wa = set(re.findall(r"[a-z0-9']+", a.lower()))
                wb = set(re.findall(r"[a-z0-9']+", b.lower()))
                if not wa or not wb:
                    return 0.0
                return len(wa & wb) / len(wa | wb)

            def _tail(s, n=5):
                words = re.findall(r"[A-Za-z0-9']+", s)
                return " ".join(words[-n:]).lower() if len(words) >= n else ""

            keys_s = dist_s = keys_n = dist_n = 0
            exam_hits = exam_n = all_hits = all_n = 0
            uniq_long = uniq_short = nq = 0
            exam_ids = {str(q.get("id") or "") for q in (course.get("finalExam") or {}).get("bank") or []}
            for label, q in _all_mcq(course, slug):
                texts = [_choice_text(c).strip() for c in (q.get("choices") or [])]
                if len(texts) < 2:
                    continue
                key_i = next((i for i in range(len(texts)) if i < 4 and _is_key(q, i)), None)
                if key_i is None:
                    continue
                nq += 1
                for i, tx in enumerate(texts):
                    if tx and tx[0].islower():
                        errors.append(f"{slug} {label}: option starts in lower case: {tx!r}")
                    hit_s = bool(CUE.search(tx))
                    if i == key_i:
                        keys_n += 1
                        keys_s += int(hit_s)
                    else:
                        dist_n += 1
                        dist_s += int(hit_s)
                for i in range(len(texts)):
                    for j in range(i + 1, len(texts)):
                        if _jaccard_js(texts[i], texts[j]) >= 0.6:
                            errors.append(
                                f"{slug} {label}: near-duplicate options "
                                f"({_jaccard_js(texts[i], texts[j]):.2f}) {texts[i]!r} and {texts[j]!r}"
                            )
                key_tail = _tail(texts[key_i])
                tails = {}
                for i, tx in enumerate(texts):
                    if i == key_i:
                        continue
                    tl = _tail(tx)
                    if tl:
                        tails.setdefault(tl, []).append(i)
                for tl, idxs in tails.items():
                    if len(idxs) >= 2 and tl not in key_tail:
                        errors.append(
                            f"{slug} {label}: shared distractor suffix {tl!r}"
                        )
                lens = [_len(tx) for tx in texts]
                mx, mn = max(lens), min(lens)
                long_i = [i for i, L in enumerate(lens) if L == mx]
                short_i = [i for i, L in enumerate(lens) if L == mn]
                if len(long_i) == 1 and long_i[0] == key_i:
                    uniq_long += 1
                if len(short_i) == 1 and short_i[0] == key_i:
                    uniq_short += 1
                remain = [(i, texts[i]) for i in range(len(texts)) if not CUE.search(texts[i])]
                if not remain:
                    remain = list(enumerate(texts))
                rlens = [_len(tx) for _, tx in remain]
                rmax = max(rlens)
                rcands = [i for (i, tx), L in zip(remain, rlens) if L == rmax]
                picked = rcands[0] if len(rcands) == 1 else None
                hit = picked == key_i
                all_n += 1
                all_hits += int(hit)
                qid = str(q.get("id") or "")
                if qid in exam_ids or qid.startswith("x"):
                    exam_n += 1
                    exam_hits += int(hit)
            if dist_n:
                ratio = dist_s / dist_n
                if ratio >= 0.05:
                    errors.append(
                        f"{slug}: cue words in {dist_s}/{dist_n} wrong options "
                        f"({ratio:.1%}; want < 5%)"
                    )
            if nq:
                if uniq_long / nq > 0.30:
                    errors.append(
                        f"{slug}: uniquely-longest correct option {uniq_long}/{nq} "
                        f"({uniq_long/nq:.1%}; want <= 30%)"
                    )
                if uniq_short / nq > 0.30:
                    errors.append(
                        f"{slug}: uniquely-shortest correct option {uniq_short}/{nq} "
                        f"({uniq_short/nq:.1%}; want <= 30%)"
                    )
            # QA measured this on the exam bank; fail at > 35%.
            if exam_n and exam_hits / exam_n > 0.35:
                errors.append(
                    f"{slug}: drop-cues-then-longest scores {exam_hits}/{exam_n} "
                    f"on the exam bank ({exam_hits/exam_n:.1%}; want <= 35%, near chance)"
                )
            elif all_n and all_hits / all_n > 0.35:
                errors.append(
                    f"{slug}: drop-cues-then-longest scores {all_hits}/{all_n} "
                    f"({all_hits/all_n:.1%}; want <= 35%, near chance)"
                )
        for page in pages:
            raw = open(page, encoding="utf8").read()
            for m in re.finditer(r'class="check-q[^"]*"[^>]*>(.*?)</', raw):
                if LEAVES_OUT.search(m.group(1)):
                    errors.append(f"{os.path.relpath(page, root)}: check question claims the course leaves something out")
        # structure + reading level for course-kit courses
        if course.get("player", {}).get("version") == 3:
            draw = course["finalExam"].get("draw", 30)
            if course["finalExam"].get("_sidecarMissing") and not course["finalExam"].get("bank"):
                errors.append(f"{slug}: cannot check the exam bank: no exam-bank.json at {course['finalExam']['_sidecarMissing']}. "
                              "Run coursekit.py build (default) or set LEARNHERE_PRIVATE to the private folder.")
            elif len(course["finalExam"].get("bank", [])) < 2 * draw:
                errors.append(f"{slug}: exam bank {len(course['finalExam'].get('bank', []))} < 2 x draw {draw}")
            for L in course["lessons"]:
                n = L["number"]
                st = L.get("stats", {})
                # Teaching prose only (the way QA counts): prose blocks in the lesson sections, not the
                # spaced review, self-check, examples, figures, Try it, quiz or cheat sheet.
                w = prose_words(L)
                all_words = st.get("teachingWords", 0)
                lo, hi = (850, 1100) if "job-search" in slug else (800, 1200)
                if not lo <= w <= hi:
                    errors.append(f"{slug} L{n}: {w} teaching-prose words (want {lo:,}-{hi:,}; {all_words} words in all)")
                if st.get("examples", 0) < 2:
                    errors.append(f"{slug} L{n}: {st.get('examples', 0)} worked examples (want 2)")
                if not L.get("assignment"):
                    errors.append(f"{slug} L{n}: no Try it")
                if not any(s["id"] == "self-check" for s in L["sections"]):
                    errors.append(f"{slug} L{n}: no self-check")
                if len(L.get("quiz", [])) < 6:
                    errors.append(f"{slug} L{n}: {len(L.get('quiz', []))} quiz questions (want 6+)")
                page = os.path.join(root, "courses", slug, f"lesson-{n}", "index.html")
                if textstat:
                    prose = lesson_prose(page)
                    g = textstat.flesch_kincaid_grade(prose)
                    L["_grade"] = g
                    line = f"{slug} L{n}: FK grade {g:.1f}, {w} teaching-prose words ({all_words} in all)"
                    print("  " + line)
                    if g > max_grade:
                        errors.append(line + f" (over {max_grade})")
                else:
                    warnings.append("textstat not installed; reading level not checked")

        if "job-search" in slug:
            sent_map = {}
            for L in course["lessons"]:
                for sec in L.get("sections", []):
                    if sec.get("id") in ("review", "self-check"):
                        continue
                    for b in sec.get("blocks", []):
                        if b.get("type") != "prose":
                            continue
                        text = H.unescape(re.sub(r"<[^>]+>", " ", b.get("html", "")))
                        for sent in re.split(r"(?<=[.!?])\s+", text):
                            norm = re.sub(r"\s+", " ", sent).strip()
                            words = [x for x in norm.split() if re.search(r"[A-Za-z0-9]", x)]
                            if len(words) < 20:
                                continue
                            key = re.sub(r"[^a-z0-9 ]+", "", norm.lower())
                            sent_map.setdefault(key, []).append((L["number"], norm))
            for key, hits in sent_map.items():
                lessons_hit = sorted({n for n, _ in hits})
                if len(lessons_hit) >= 2:
                    sample = hits[0][1][:120]
                    errors.append(
                        f"{slug}: repeated teaching sentence in L"
                        + " and L".join(str(n) for n in lessons_hit)
                        + f": {sample!r}"
                    )
        if links and ext:
            print(f"  checking {len(set(ext))} links for {slug} …")
            for u, code in check_links(ext):
                errors.append(f"{slug}: link {u} -> {code}")
    for w in sorted(set(warnings)):
        print("WARN", w)
    for e in errors:
        print("ERROR", e)
    if "--outcomes" in rest or "--all" in rest:
        import subprocess
        guard = Path(__file__).with_name("outcome_guard.py")
        cmd = [sys.executable, str(guard), root]
        if "--all" in rest and "--outcomes" not in rest:
            cmd.append("--unpublished-only")
        proc = subprocess.run(cmd, text=True, capture_output=True)
        print(proc.stdout, end="")
        if proc.returncode:
            if "--all" in rest and "--outcomes" not in rest:
                errors.append("outcome guard failed on unpublished courses")
            else:
                errors.append("outcome guard failed")
    print(f"lint: {len(errors)} error(s) across {len(slugs)} course(s)")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
