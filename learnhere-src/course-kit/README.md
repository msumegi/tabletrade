# LearnHere course kit

Authoring sources and tools for LearnHere full courses. The Excel Basics pilot (2026-11-30) is the first course built with it.
This folder is **outside** `demos/range-path`, so it is not published on learnhere.ca. But the repo is public: never put answers here.

## Layout
- Course source is PRIVATE. GitHub Pages serves this repo root, so anything committed here can be fetched.
  The lesson text, practice generators (with their EXPECTED answers), projects and the browser QA script
  (which types answers) live in `<private>/<slug>/content/` and `<private>/<slug>/tools/`. coursekit refuses to build
  from a folder inside the repo.
- `<private>/<slug>/content/course.md`, `lesson-NN.md`: lesson text (see `templates/`).
- `<private>/<slug>/content/figures.py`: labelled Excel-style drawings (`excel_diagram.py`). Each main figure has a plain grey caption: "Drawn to match Excel for Microsoft 365."
- `<private>/<slug>/content/practice.py`: openpyxl practice and answer workbooks.
- `<private>/<slug>/questions.md`: quiz and exam bank, kept off the repo (default `/workspace/handoffs/learnhere-private`).
  The build also writes `<private>/<slug>/expected-answers.json` there, and the full exam bank to
  `<private>/<slug>/exam-bank.json` (the "sidecar"; private, never committed).

## Commands (run from the repo root)
```
python3 learnhere-src/course-kit/coursekit.py build excel-basics-canada --private /workspace/handoffs/learnhere-private
(cd demos/range-path && node tools/build-pages.mjs && node tools/check-demo.mjs)
python3 learnhere-src/course-kit/verify_practice.py demos/range-path/practice/excel-basics-canada /workspace/handoffs/learnhere-private/excel-basics-canada/expected-answers.json
python3 learnhere-src/course-kit/lint_course.py demos/range-path excel-basics-canada --links     # needs textstat 0.7.3 (pyphen)
python3 learnhere-src/course-kit/lint_course.py demos/range-path --all --symbols-only            # site-wide stray symbols
python3 learnhere-src/course-kit/hours.py [--apply] demos/range-path/data/courses/*.json          # honest hours
python3 learnhere-src/course-kit/validate_ppt_figures.py demos/range-path/media/powerpoint-basics-canada            # leader lines must not touch any text
python3 learnhere-src/course-kit/validate_pptx_metadata.py demos/range-path/practice/powerpoint-basics-canada      # no tool names in File > Info
```

## Hours rules (one rule set for every course)
Reading 150 words a minute. Worked example 5 min. Try it: the `practice-minutes` in front matter (default 15).
Self-check 5 min. Quiz 1 min a question. Figure 1 min. Simulation 2 min. In-lesson check 1 min.
Final exam 1.5 min a question. The label always says it is calculated, until a person times two lessons.

## Requirements
- Python 3 with `openpyxl`, `python-docx`, `python-pptx` (practice files), `textstat` 0.7.3 (lint).
- **Everyday Computers and Smartphones also needs `fpdf2`** (`pip install fpdf2`): its practice.py makes sample PDFs. Without it the build stops with "No module named fpdf".
- Rebuilds are byte-for-byte reproducible: `office_meta.pin_dates` fixes the saved-date stamp (2026-12-01), the zip entry dates and order, and the PDF dates and IDs inside practice files. Two full rebuilds, under any PYTHONHASHSEED, give identical files.

## Answers and the exam bank
- **Lesson quizzes, in-lesson checks and Try-it answers** ship in the public course JSON as `sha256(slug|id|answer)[:24]`, with explanations XOR-sealed. That only stops answers showing in View Source. It does **not** stop a determined person (four choices can be tried in a loop). These are practice, not assessment.
- **The final exam bank is never public.** The default `coursekit.py build` writes the public JSON with `finalExam.serverGraded: true` and **no bank, no questions, no answerHash**. The full bank goes to the private sidecar `<private>/<slug>/exam-bank.json`, and the server grades from the private `questions.md`. The exam answer hash is an unsalted SHA-256 of the letter, so a public bank would be a full answer key.
- `lint_course.py` reads the sidecar (set `LEARNHERE_PRIVATE` if the private folder is not the default). If it is missing, lint says where it looked: "no exam-bank.json at <path>. Run coursekit.py build (default) or set LEARNHERE_PRIVATE".
- `coursekit.py build <slug> --with-bank` writes the bank into the public JSON for scratch copies only. It prints a warning, and then **check-demo and publish-learnhere both hard-fail** (exit 1, naming the file and course). Never commit that output.

## The exam-bank guard (hard fail)
`demos/range-path/tools/bank-guard.mjs` runs inside `check-demo.mjs` and `publish-learnhere.mjs` (and so inside the deploy, which runs publish). On any hit it exits non-zero and names the file and course. `publish-learnhere.mjs` also deletes its output folder when the guard refuses. Run it by hand: `node tools/bank-guard.mjs [dir]`. Regression tests: `node tools/bank-guard-test.mjs` (also run by `learnhere-server/test.mjs`).

What it checks, in every public file (UTF-16 and BOM files are decoded, `.gz` is gunzipped, JSON escapes are undone):
- private-looking file names: questions, published-exam, expected-answers, exam-bank, exam-key, answer-key, answers, answer-sheet, solutions, key (.md .json .jsonl .txt .csv .tsv .yml .yaml .gz, any case, with " (1)", copy, .bak, .old suffixes);
- a hash (24 or 64 hex) in an object or text next to bank markers (a lesson, topic or review key, or an id like x1);
- `finalExam.bank`, `finalExam.questions` or an answerHash inside `finalExam`;
- `id=exam-bank`, `id=exam-key` or `data-exam-bank` in HTML, in any quoting or order;
- a `tools/` folder inside the published folder;
- **only when the private folder is present** (the box, not the GitHub deploy): any private sidecar answer hash, or a bank question that appears with two or more of its own choices within 1,500 characters. A question quoted in lesson self-check prose passes, because a lesson may quote an exam question.

**Known gaps (not caught):**
- answer sheets that are only letters ("Q12: B") under a name that is not on the private list, in an HTML table, or as a JSON map with no hash;
- lists of choices with no prompt and no hash;
- a leak that rewords the prompt or the choices;
- base64 or other encoded carriers, and banks inside a PDF, zip or other binary file;
- files over 8 MB (the private cross-check skips them);
- a prompt and its choices more than 1,500 characters apart (a "prompts first, choices later" dump with no hash);
- items with fewer than two choices of four characters or more, and prompts under 12 characters (the hash still covers them);
- the private cross-check does not run in the GitHub deploy (no private folder there). Only the heuristic checks do.
