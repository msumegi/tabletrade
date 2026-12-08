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
  The build also writes `<private>/<slug>/expected-answers.json` there.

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

## Answers
Quiz, check, exam and Try-it answers ship as `sha256(slug|id|answer)[:24]`. Explanations are XOR-sealed with a key from the right answer.
This stops answers showing in View Source. It does **not** stop a determined person (four choices can be tried in a loop).
Real protection needs server-side grading and learner accounts. Until then the certificate says Demo/Sample.
