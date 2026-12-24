#!/usr/bin/env node
/**
 * Build catalogue, course, lesson, quiz, and certificate pages from
 * data/registry.json and data/courses/*.json.
 *
 * Usage:
 *   node tools/build-pages.mjs
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { renderBlocks, md, mdHtml } from "./blocks.mjs";

const demoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE = "https://rangeroadtech.com/demos/range-path/";
const DISCLAIMER =
  "This course is general information for adult learners in Canada. It is not legal, tax, financial, medical, driving-instruction, or immigration advice. Always check official pages on Canada.ca, Alberta.ca, or your council staff for your situation.";
const MARK =
  '<svg class="mark" viewBox="0 0 32 32" width="32" height="32" aria-hidden="true"><rect width="32" height="32" rx="7" fill="#123c2e"/><path d="M6.5 23.5c4-8 7.2-8.4 10-3.6 2.2 3.8 4.6 3.2 9.2-8.4" fill="none" stroke="#f4efe4" stroke-width="2.4" stroke-linecap="round"/><circle cx="25.2" cy="11.2" r="2.1" fill="#e4c27a"/></svg>';

// Static-site copy (B1/B5). Shown when window.LH_BACKEND is "static" (see assets/backend-config.js).
const STATIC_EXAM_MSG = "Final exams and certificates are launching soon, for learning on your own or through an adult learning council";
const STATIC_COURSE_LINE = "All lessons are free to preview. The graded final exam and certificate are launching soon, for learning on your own or through an adult learning council.";

function esc(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function neededCorrect(total, ratio) {
  let count = 0;
  while (count < total && count / total < ratio) count += 1;
  return count;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

const brand = readJson(path.join(demoRoot, "data", "brand.json"));

function branded(title) {
  return title + " · " + brand.name;
}

function write(file, contents) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}

function replaceMarked(html, name, inner) {
  const start = "<!-- range-path:" + name + " -->";
  const end = "<!-- /range-path:" + name + " -->";
  const from = html.indexOf(start);
  const to = html.indexOf(end);
  if (from === -1 || to === -1 || to < from) {
    throw new Error("Missing marker " + name);
  }
  return html.slice(0, from + start.length) + "\n" + inner.trim() + "\n" + html.slice(to);
}

function prefixSrcset(srcset, prefix) {
  return srcset
    .split(",")
    .map((part) => {
      const bits = part.trim().split(/\s+/);
      if (!bits[0]) return "";
      bits[0] = prefix + bits[0].replace(/^(?:\.\.\/)+/, "");
      return bits.join(" ");
    })
    .filter(Boolean)
    .join(", ");
}

function page({ depth, title, description, canonical, nav, main, wide, courseId, bodyClass, extraHead }) {
  const root = "../".repeat(depth);
  const canonicalUrl = SITE + canonical;
  return `<!DOCTYPE html>
<html lang="en-CA">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <meta name="referrer" content="no-referrer">
  <meta name="theme-color" content="#123c2e">
  <meta name="application-name" content="${esc(brand.name)}">
  <meta name="description" content="${esc(description)}">
  <title>${esc(title)}</title>
  <link rel="canonical" href="${esc(canonicalUrl)}">
  <meta property="og:site_name" content="${esc(brand.name)}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${esc(canonicalUrl)}">
  <meta property="og:image" content="${SITE}og.jpg">
  <meta property="og:image:alt" content="${esc(brand.name)} — a grain terminal on the prairie">
  <meta property="og:locale" content="en_CA">
  <link rel="icon" href="${root}favicon.svg" type="image/svg+xml">
  <link rel="icon" href="${root}favicon.png" type="image/png" sizes="32x32">
  <link rel="apple-touch-icon" href="${root}apple-touch.png">
  <link rel="stylesheet" href="${root}assets/site.css">
  <link rel="stylesheet" href="${root}assets/phase1.css">
  <script src="${root}assets/backend-config.js"></script>
  <script>document.documentElement.classList.add("js");</script>${extraHead ? "\n  " + extraHead : ""}
</head>
<body${courseId ? ` data-course-gate="${esc(courseId)}"` : ""}${bodyClass ? ` class="${esc(bodyClass)}"` : ""}>
  <a class="skip" href="#main">Skip to content</a>
  <header class="site">
    <div class="site-bar">
      <a class="brand" href="${root}">
        ${MARK}
        <span class="brand-text"><span class="brand-name">${esc(brand.name)}</span><span class="brand-sub">Practical skills for rural adult learners</span></span>
      </a>
      <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-nav">Menu</button>
    </div>
    <nav id="site-nav" class="is-collapsed" aria-label="Main">
      <div class="site-bar">${nav}</div>
    </nav>
  </header>
  <main id="main">
    <div class="${wide ? "wrap-wide" : "wrap"}">
${main}
      <p data-storage-note hidden>Progress could not be saved on this device. You can still read the course.</p>
    </div>
  </main>
  <footer class="site">
    <div class="wrap">
      <p class="disclaimer">${DISCLAIMER}</p>
      <p class="credit"><a href="https://rangeroadtech.com/" target="_blank" rel="noopener noreferrer">A product of Range Road Technologies.</a> · <a href="${root}terms/">Terms</a> · <a href="${root}refunds/">Refunds</a> · <a href="${root}privacy/">Privacy</a><span data-backend-only> · <a href="${root}verify/">Verify certificate</a></span> · <a href="${root}walkthrough/">For councils</a></p>
    </div>
  </footer>
  <script src="${root}assets/brand.js"></script>
  <script>
    (function () {
      var demo = /(?:\\?|&)demo=1(?:&|$)/.test(location.search);
      var staff = /\\/admin\\//.test(location.pathname);
      if (demo || staff) document.write('<script src="${root}assets/demo-seed.js"><\\/script>');
    })();
  </script>
  <script src="${root}assets/billing.js"></script>
  <script src="${root}assets/data.js"></script>
  <script src="${root}assets/report-fields.js"></script>
  <script src="${root}assets/catalogue.js"></script>
  <script src="${root}assets/player-blocks.js"></script>
  <script src="${root}assets/site.js"></script>
  <script src="${root}assets/ux-quickwins.js"></script>
  <script src="${root}assets/phase1-app.js"></script>
</body>
</html>
`;
}

function mainNav(root, current) {
  const items = [
    ["", "Home"],
    ["courses/", "Courses"],
    ["pricing/", "Pricing"],
    ["my-courses/", "My Courses"],
    ["account/", "Sign in"],
    ["verify/", "Verify"]
  ];
  return (
    "<ul>" +
    items
      .map(([href, label]) => {
        const on = current === href ? ' aria-current="page"' : "";
        const acct = href === "account/" ? ' data-nav-account' : "";
        const backendOnly = ["my-courses/", "account/", "verify/"].includes(href) ? " data-backend-only" : "";
        return `<li${backendOnly}><a href="${root}${href}"${on}${acct}>${label}</a></li>`;
      })
      .join("") +
    "</ul>"
  );
}

function lessonNav(root, courseHref, label) {
  return `<ul><li><a href="${root}courses/">Courses</a></li><li><a href="${courseHref}">${esc(label)}</a></li><li><a href="${root}privacy/">Privacy</a></li></ul>`;
}

function imageTag(media, prefix, eager) {
  if (!media || !media.src) return "";
  const src = prefix + media.src.replace(/^(?:\.\.\/)+/, "");
  const srcset = media.srcset ? ` srcset="${esc(prefixSrcset(media.srcset, prefix))}"` : "";
  const sizes = media.sizes ? ` sizes="${esc(media.sizes)}"` : "";
  const loading = eager ? ' fetchpriority="high"' : ' loading="lazy"';
  return `<div class="${esc(media.frameClass || "frame frame-wide")}"><img src="${esc(src)}"${srcset}${sizes} width="${Number(media.width) || 1280}" height="${Number(media.height) || 853}" alt="${esc(media.alt || "")}"${loading} decoding="async"></div>`;
}

function sourceList(sources) {
  if (!sources || !sources.length) return "";
  const isExternal = (source) => /^https?:\/\//i.test(source.url);
  // LearnHere companion lessons are stored as relative links (../../other-course/lesson-N/).
  // Keep them in the list, opening in the same tab, instead of dropping them.
  const isInternal = (source) => /^\.\.\/[\w./#-]*$/.test(source.url);
  const items = sources
    .filter((source) => isExternal(source) || isInternal(source))
    .map(
      (source) => isExternal(source)
        ? `<li><a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${md(source.label)} <span>(opens in a new tab)</span></a></li>`
        : `<li><a href="${esc(source.url)}">${md(source.label)}</a></li>`
    )
    .join("\n");
  if (!items) return "";
  const intro = sources.some((source) => isExternal(source))
    ? "These links open official sites in a new tab."
    : "Links to other LearnHere lessons open in the same tab.";
  return `<h2>Official sources</h2>
<p>${intro}</p>
<ul class="sources">
${items}
</ul>`;
}

function quizForm({ course, part, partId, questions, nextUrl, nextLabel, certUrl }) {
  const items = questions
    .map((question, index) => {
      const name = "q" + (index + 1);
      const choices = question.choices
        .map(
          (choice) =>
            `<label class="option"><input type="radio" name="${name}" value="${esc(choice.id)}"> <span>${md(choice.text)}</span></label>`
        )
        .join("\n");
      if (question.answerHash) {
        // Hashed answer: the right choice and its explanation are not in the page as plain text.
        return `<li class="q" data-qid="${esc(question.id)}" data-hash="${esc(question.answerHash)}" data-sealed="${esc(question.sealed || "")}">
      <fieldset>
        <legend>${md(question.prompt)}</legend>
        ${choices}
      </fieldset>
      <p class="explain" hidden></p>
    </li>`;
      }
      const explain = question.explain ? `<p class="explain" hidden>${md(question.explain)}</p>` : `<p class="explain" hidden></p>`;
      return `<li class="q" data-answer="${esc(question.answer)}">
      <fieldset>
        <legend>${md(question.prompt)}</legend>
        ${choices}
      </fieldset>
      ${explain}
    </li>`;
    })
    .join("\n");
  return `<form class="quiz" data-quiz data-course="${esc(course.slug)}" data-part="${part}" data-id="${esc(partId)}" data-next-url="${esc(nextUrl)}" data-next-label="${esc(nextLabel)}" data-cert-url="${esc(certUrl)}"${!course.shortGuide && part === "lesson" && /final\/$/.test(nextUrl) ? ' data-next-static-url="../../" data-next-static-label="Back to the course overview"' : ""}>
  <p class="quiz-progress">Question <span data-qnow>1</span> of <span>${questions.length}</span></p>
  <ol class="questions">${items}</ol>
  <div class="quiz-actions actions">
    <button type="button" class="btn" data-check>Check answer</button>
    <button type="button" class="btn" data-next hidden>Next question</button>
  </div>
  <div class="quiz-result" aria-live="polite"></div>
</form>`;
}

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + " bytes";
  const kb = bytes / 1024;
  return (kb >= 10 ? Math.round(kb) : Math.round(kb * 10) / 10) + " KB";
}

function isPlayerV2(course) {
  return course.lessons.some((lesson) => lesson.sections && lesson.sections.length);
}

function coursePlan(course) {
  if (!isPlayerV2(course) && !course.finalExam) return null;
  return {
    id: course.slug,
    requireAllLessons: Boolean(course.finalExam && course.finalExam.requireAllLessons),
    exam: Boolean(course.finalExam),
    attemptLimit: course.finalExam ? course.finalExam.attemptLimit || 2 : 0,
    statedHours: hoursNumber(course),
    hoursLabel: (course.player && course.player.hoursLabel) || "",
    lessons: course.lessons.map((lesson, index) => ({
      n: index + 1,
      title: lesson.title,
      sections: (lesson.sections || []).map((section) => ({
        id: section.id,
        title: section.title,
        optional: /optional discussion/i.test(section.title || "")
      })),
      assignment: lesson.assignment ? lesson.assignment.id || "lesson-" + (index + 1) + "-task" : "",
      quiz: Boolean(lesson.quiz && lesson.quiz.length)
    }))
  };
}

function sectionNav(sections) {
  if (!sections.length) return "";
  const items = sections
    .map(
      (section, index) =>
        `<li><a href="#section-${esc(section.id)}" data-section-link="${index + 1}">${esc(section.title)}</a> <span class="meta">${section.minutes || 0} min</span></li>`
    )
    .join("");
  const next = sections[1] || sections[0];
  return `<div class="section-picker">
  <p class="section-now">Section <span data-section-now>1</span> of ${sections.length}</p>
  <p class="actions"><a class="btn btn-secondary" data-section-prev href="#section-${esc(sections[0].id)}">Previous section</a> <a class="btn" data-section-next href="#section-${esc(next.id)}">Next section</a></p>
  <details>
    <summary>Sections in this lesson</summary>
    <ol>${items}</ol>
  </details>
</div>`;
}

function programName(course) {
  const names = {
    "word-basics-canada": "Word",
    "excel-basics-canada": "Excel",
    "outlook-workplace-email": "Outlook"
  };
  return (course && names[course.slug]) || "the program";
}

function filesBlock(files, course) {
  if (!files || !files.length) return "";
  const starters = files.filter((file) => !file.solved);
  const solved = files.filter((file) => file.solved);
  const app = programName(course);
  const item = (file) => {
    const label = file.label || (file.solved ? "Solved sample" : "Practice file");
    const saveAs = file.downloadName || file.name;
    const gated = file.solved ? ` data-solved-file hidden` : "";
    return `<li${gated}><a class="btn" href="${esc(file.href)}" download="${esc(saveAs)}">${esc(label)}</a> <span class="meta">${esc(file.kind || "File")} · ${formatBytes(file.bytes || 0)}</span></li>`;
  };
  return `<h2>Practice files</h2>
<p>Download a practice file and open it in ${esc(app)}. Windows, Mac, and ${esc(app)} for the web can look a little different. Each lesson's answer file shows up after you tick “I tried this” or get every answer right. The files are not locked: anyone can download them. Hiding them at first is only a nudge to try the task yourself.</p>
<ul class="file-list">${starters.map(item).join("")}${solved.map(item).join("")}</ul>`;
}

function isCapstone(section) {
  return section.id === "capstone" || /^capstone/i.test(section.title || "");
}

function shareMinutes(lesson) {
  const sections = lesson.sections || [];
  if (sections.length && sections.every((section) => typeof section.minutes === "number" && section.minutes > 0) && lesson.minutesBreakdown) {
    return sections.map((section) => Object.assign({}, section));
  }
  const reading = sections.filter((section) => !isCapstone(section));
  const total = lesson.minutes || reading.length || 1;
  const count = reading.length || 1;
  const base = Math.floor(total / count);
  let extra = total - base * count;
  let index = 0;
  return sections.map((section) => {
    if (isCapstone(section)) return Object.assign({}, section, { minutes: 20, capstone: true });
    const minutes = base + (index < extra ? 1 : 0);
    index += 1;
    return Object.assign({}, section, { minutes });
  });
}

function sectionedLesson(course, lesson, number) {
  const timed = shareMinutes(lesson);
  const sections = timed
    .map((section, index) => {
      const blocks = section.blocks && section.blocks.length ? section.blocks : [{ type: "prose", html: section.html || "" }];
      const rendered = renderBlocks(blocks, { lessonNumber: number, slug: course.slug });
      rendered.unknown.forEach((type) => {
        console.warn(course.slug + " lesson " + number + ": no renderer for block type " + type);
      });
      const prev = index > 0 ? timed[index - 1] : null;
      const next = timed[index + 1];
      return `<section class="lesson-section longform reading" id="section-${esc(section.id)}">
  <h2>${esc(section.title)}</h2>
  <p class="meta">${section.capstone ? "About " + section.minutes + " minutes of practice." : "About " + (section.minutes || 0) + " " + (section.minutes === 1 ? "minute" : "minutes") + (lesson.minutesBreakdown ? "." : " to read, plus a short practice.")}</p>
  <p class="actions no-print"><button type="button" class="btn btn-secondary" data-listen hidden>Listen to this section</button></p>
  ${rendered.html}
  <p class="actions">
    ${prev ? `<a class="btn btn-secondary section-prev" href="#section-${esc(prev.id)}">Previous section</a>` : ""}
    <button type="button" class="btn section-mark${next ? " section-mark-mid" : ""}" data-read-section="${esc(section.id)}" data-lesson="${number}">Mark this section as read</button>
    ${next ? `<a class="btn" href="#section-${esc(next.id)}" data-read-section="${esc(section.id)}" data-lesson="${number}">Next section</a>` : ""}
  </p>
  <p class="meta" data-section-status="${esc(course.slug)}:${number}:${esc(section.id)}">Not read yet.</p>
</section>`;
    })
    .join("\n");
  const assignment = lesson.assignment
    ? renderBlocks([Object.assign({ type: "assignment" }, lesson.assignment)], { lessonNumber: number, slug: course.slug }).html
    : "";
  return `${sectionNav(timed)}
<p>This lesson is split into short sections. Read a section, then choose Next section. Your place is saved on this device.</p>
${sections}
${filesBlock(lesson.files, course)}
${assignment}
${lesson.practiceMore ? renderBlocks([Object.assign({ type: "assignment" }, lesson.practiceMore)], { lessonNumber: number, slug: course.slug }).html : ""}
${lesson.cheatSheet ? renderBlocks([{ type: "cheatSheet", ...lesson.cheatSheet }], { lessonNumber: number, slug: course.slug }).html : ""}`;
}

function syllabusExtras(course, passLabel) {
  if (!course.player && !(course.comingSoon || []).length) return "";
  const outcomes = ((course.player && course.player.outcomes) || []).map((item) => "<li>" + esc(item) + "</li>").join("");
  const need = ((course.player && course.player.youNeed) || []).map((item) => "<li>" + esc(item) + "</li>").join("");
  const minutes = (course.lessons || []).reduce((sum, lesson) => sum + (lesson.minutes || 0), 0);
  const hours = minutes ? Math.round((minutes / 60) * 10) / 10 : 0;
  const attempts = course.finalExam ? course.finalExam.attemptLimit || 2 : 0;
  const later = (course.comingSoon || []).length;
  const practiceLabel = {
    "word-basics-canada": "practice documents",
    "outlook-workplace-email": "practice message files",
    "job-search-canada": "practice worksheets",
    "everyday-computers-smartphones": "practice checklists"
  };
  const included = {
    practiceFile: practiceLabel[course.slug] || "a practice workbook",
    checks: "in-lesson checks",
    assignment: "a practice task in every lesson",
    cheatSheets: "a cheat sheet you can print",
    final: "a " + passLabel + " final exam with " + attempts + " attempts",
    sampleCertificate: '<span data-static-only>a certificate (launching soon)</span><span data-backend-only>a verifiable certificate</span>'
  };
  const includeLine = (course.includes || []).map((key) => key === "sampleCertificate" ? included[key] : esc(included[key] || key)).join(", ");
  return `<section class="syllabus">
  <h2>Syllabus</h2>
  <p>Your place in the lessons is saved on this device.</p>
  ${(course.player && course.player.hoursLabel) ? `<p><strong>${esc(course.player.hoursLabel)}</strong></p>` : hours ? `<p><strong>About ${hours} hours</strong> for the ${course.lessons.length} lessons (estimate).</p>` : ""}
  ${includeLine ? `<h3>What's included</h3><p>${includeLine}.</p>` : ""}
  ${course.player && course.player.version === 3 ? `<p><a class="btn btn-secondary" href="study-plan/">Printable study plan and checklist</a> A weekly pace with a box to tick for every part.</p>` : ""}
  ${course.projects && course.projects.projects && course.projects.projects.length ? `<p><a class="btn btn-secondary" href="projects/">${course.projects.projects.length} longer projects</a> Real jobs that use many lessons at once, with files and answers you can check.</p>` : ""}
  ${(course.lessons || []).some((lesson) => (lesson.sections || []).some((section) => (section.blocks || []).some((block) => block.type === "cheatSheet"))) ? `<p><a href="cheat-sheet/">Print the course cheat sheet</a>. You can also save that page as a PDF from the print dialog.</p>` : ""}${course.tutorGuide ? `
  <p class="tutor-guide-link"><a href="tutor-guide/">For tutors and facilitators</a>: a printable guide for scheduled sessions with this course.</p>` : ""}
  ${outcomes ? `<h3>Learning outcomes</h3><ul class="check">${outcomes}</ul>` : ""}
  ${course.player && course.player.syllabusMap && course.player.syllabusMap.length ? `<h3>How this course compares with ${esc((course.player && course.player.compareTitle) || "a typical Intro to Excel 365 syllabus")}</h3><div class="table-wrap"><table class="syllabus-map"><caption class="visually-hidden">Topic map</caption><thead><tr><th scope="col">Topic</th><th scope="col">Where it is here</th><th scope="col">Notes</th></tr></thead><tbody>${course.player.syllabusMap.map((row) => `<tr><td data-label="Topic">${md(row.topic || row.benchmark || "")}</td><td data-label="Where it is here">${md(row.learnhere)}</td><td data-label="Notes">${md(row.note)}</td></tr>`).join("")}</tbody></table></div>` : ""}
  ${course.player && course.player.screensNote ? `<p class="meta">${md(course.player.screensNote)}</p>` : ""}
  ${need ? `<h3${course.tutorGuide ? ` id="what-you-need"` : ""}>What you need</h3><ul class="check">${need}</ul>` : ""}
  <h3>${course.shortGuide ? "Final quiz" : "Final exam and certificate"}</h3>
  <p>${course.shortGuide
    ? `The final quiz covers all ${course.lessons.length} lessons. The pass mark is ${passLabel}. You can try it as many times as you like. Your score is saved on this device only. There is no timer. Free short guides do not issue certificates.`
    : `The final exam ${course.examScopeText || `covers all ${course.lessons.length} lessons`}. The pass mark is ${passLabel}. You have ${attempts} attempt${attempts === 1 ? "" : "s"}. <span data-static-only>The graded final exam and certificate (CA$189) are launching soon, for learning on your own or through an adult learning council. All lessons are free to preview now.</span><span data-backend-only>The exam is graded on LearnHere's server, which also counts your ${attempts} attempts. Resetting your lesson progress does not give attempts back.</span> There is no timer. The certificate means you passed the knowledge exam. It does not mean a tutor watched you do the task. It is issued only after you pass, and it is not an accredited credential.${course.finalExam && course.finalExam.bank ? " For now it is a demo certificate: the exam is marked on this device, not on a server." : ""}`}</p>
  <p class="actions"><button type="button" class="btn btn-secondary" data-reset-course="${esc(course.slug)}" aria-expanded="false" aria-controls="reset-confirm">Reset my progress for this course</button></p>
  <div id="reset-confirm" class="reset-confirm" hidden>
    <p><strong>Clear your lesson progress on this device?</strong> This clears the sections you marked as read, your quiz scores and your practice ticks for this course.${course.shortGuide ? " Your final quiz score stays." : ""}</p>
    <p class="actions"><button type="button" class="btn" data-reset-yes>Yes, clear my lesson progress</button> <button type="button" class="btn btn-secondary" data-reset-no>Cancel</button></p>
  </div>
  <p id="reset-status" role="status"></p>
</section>`;
}


// Printable study plan: a weekly pace built from the calculated lesson minutes, plus a checklist
// of every required part. Ticks fill in from progress saved on this device.
function weeklyPlan(course, budget = 150) {
  const weeks = [];
  let cur = { items: [], minutes: 0 };
  course.lessons.forEach((lesson, index) => {
    const m = lesson.minutes || 45;
    if (cur.items.length && cur.minutes + m > budget) { weeks.push(cur); cur = { items: [], minutes: 0 }; }
    cur.items.push({ kind: "lesson", n: index + 1, lesson, minutes: m });
    cur.minutes += m;
  });
  ((course.projects && course.projects.projects) || []).forEach((pr) => {
    if (cur.items.length && cur.minutes + pr.minutes > budget) { weeks.push(cur); cur = { items: [], minutes: 0 }; }
    cur.items.push({ kind: "project", project: pr, minutes: pr.minutes });
    cur.minutes += pr.minutes;
  });
  const examMin = Math.ceil(((course.finalExam && course.finalExam.draw) || 30) * 1.5);
  if (cur.minutes + examMin > budget + 30) { weeks.push(cur); cur = { items: [], minutes: 0 }; }
  cur.items.push({ kind: "exam", minutes: examMin });
  cur.minutes += examMin;
  weeks.push(cur);
  return weeks;
}

function studyPlanPage(course, navLabel) {
  const weeks = weeklyPlan(course);
  const total = weeks.reduce((sum, w) => sum + w.minutes, 0);
  const fmt = (m) => (m >= 60 ? Math.floor(m / 60) + " h " + (m % 60 ? (m % 60) + " min" : "") : m + " min").trim();
  const box = (id, label, extra = "") => `<li><label class="plan-check"><input type="checkbox" data-plan-item="${esc(id)}" ${extra}> <span>${label}</span></label></li>`;
  const weekRows = weeks.map((w, i) => `<tr><th scope="row">Week ${i + 1}</th><td data-label="What to do">${w.items.map((it) => it.kind === "exam" ? "Final exam" : it.kind === "project" ? esc(it.project.title) : "Lesson " + it.n + ": " + esc(it.lesson.title)).join("<br>")}</td><td data-label="Time">about ${fmt(w.minutes)}</td><td class="plan-date" data-label="Target date" aria-label="Write your target date"></td></tr>`).join("");
  const lessonLists = weeks.map((w, i) => `<section class="plan-week"><h2>Week ${i + 1} <span class="meta">about ${fmt(w.minutes)}</span></h2>${w.items.map((it) => {
    if (it.kind === "exam") return `<h3>Final exam</h3><ul class="plan-list">${box("exam", "Take the final exam (" + ((course.finalExam && course.finalExam.draw) || 30) + " questions, about " + it.minutes + " min, pass at 70%)", `data-plan-exam="1"`)}</ul>`;
    if (it.kind === "project") return `<h3><a href="../projects/#${esc(it.project.id)}">${esc(it.project.title)}</a> <span class="meta">about ${it.minutes} min</span></h3><ul class="plan-list">${box("P:" + it.project.id, "Project done: every answer right", `data-plan-extra="${esc(it.project.id)}"`)}</ul>`;
    const L = it.lesson;
    const items = (L.sections || []).filter((sec) => !sec.optional).map((sec) => box("L" + it.n + ":" + sec.id, "Read: " + esc(sec.title), `data-plan-lesson="${it.n}" data-plan-section="${esc(sec.id)}"`)).join("");
    const rawTry = (L.assignment && L.assignment.title) || "practice task";
    const tryTitle = rawTry.replace(/^Try it:\s*/i, "");
    const tryIt = L.assignment ? box("L" + it.n + ":tryit", "Try it: " + esc(tryTitle), `data-plan-lesson="${it.n}" data-plan-assignment="1"`) : "";
    const quiz = L.quiz && L.quiz.length ? box("L" + it.n + ":quiz", "Lesson " + it.n + " quiz (" + L.quiz.length + " questions)", `data-plan-lesson="${it.n}" data-plan-quiz="1"`) : "";
    const more = L.practiceMore ? box("L" + it.n + ":more", esc(L.practiceMore.title) + " (about " + L.practiceMore.minutes + " min)", `data-plan-extra="${esc(L.practiceMore.id)}"`) : "";
    return `<h3><a href="../lesson-${it.n}/">Lesson ${it.n}. ${esc(L.title)}</a> <span class="meta">about ${it.minutes} min</span></h3><ul class="plan-list">${items}${tryIt}${more}${quiz}</ul>`;
  }).join("")}</section>`).join("\n");
  const main = `<p class="crumbs"><a href="../../../">Home</a><a href="../../../courses/">Courses</a><a href="../">${esc(course.title)}</a><span class="crumb-here">Study plan</span></p>
<h1>Study plan and checklist</h1>
${STUDY_PLAN_FROM_HOURS_LABEL.has(course.slug) ? `<p>A steady pace for ${esc(course.title)}: ${(course.player && course.player.hoursLabel) ? esc(course.player.hoursLabel.replace(/\s+Worked out from.*$/, "").replace(/\s+Calculated from.*$/, "").trim()) + " This plan spreads that work over " + weeks.length + " weeks." : "about " + fmt(total) + " in total, spread over " + weeks.length + " weeks."} Weekly times are in the table; they are not all the same, because some weeks include a project or the exam. The times are calculated from the lesson text and activities, not timed by a person yet. Go faster or slower if you like.${STUDY_PLAN_TWO_A_WEEK.has(course.slug) ? " Two lessons a week suits most people." : ""}</p>` : `<p>A steady pace for ${esc(course.title)}: about ${fmt(Math.round(total / weeks.length / 5) * 5)} a week for ${weeks.length} weeks, about ${fmt(total)} in total. The times are calculated from the lesson text and activities, not timed by a person yet. Go faster or slower if you like. Two lessons a week suits most people.</p>`}
<p>Ticks fill in by themselves for parts you have finished on this device. On paper, tick the boxes yourself and write a target date for each week.</p>
<p class="actions no-print"><button type="button" class="btn" onclick="window.print()">Print or save as PDF</button> <a class="btn btn-secondary" href="../">Back to the course</a></p>
<p data-plan-summary class="meta" aria-live="polite"></p>
<h2>Weekly pace</h2>
<div class="table-wrap"><table class="syllabus-map plan-table"><thead><tr><th scope="col">Week</th><th scope="col">What to do</th><th scope="col">Time</th><th scope="col">Target date</th></tr></thead><tbody>${weekRows}</tbody></table></div>
${lessonLists}
<p class="meta">Tip: if a week is busy, do one section a day. Each section takes about 2 to 10 minutes.</p>`;
  return page({
    depth: 3,
    title: branded("Study plan — " + course.title),
    description: "A printable weekly study plan and checklist for " + course.title + ".",
    canonical: "courses/" + course.slug + "/study-plan/",
    nav: lessonNav("../../../", "../", navLabel),
    courseId: course.slug,
    main,
  });
}

// Tutor guides (2026-12-23). Optional course.tutorGuide object. A course without it builds
// exactly as before. With it, the build adds courses/<slug>/tutor-guide/ (a printable two-page,
// front-and-back guide for scheduled tutor or facilitator sessions) and a quiet link on the course overview.
//
// tutorGuide fields (all required unless marked optional):
//   calpCategory  "lfl" | "ccb" | "none"   strict enum; picks the header label from TUTOR_CALP_LABELS
//   category      exact label text, must be on the allowlist for calpCategory
//   note          optional short course note
//   sessions      1 or more sessions, each { lessons: [numbers], together, solo }; together they must
//                 cover every lesson of the course once, in order (works for 5, 14, 15 ... lessons)
//   prompts       exactly 3 discussion prompts
//   aloudTask     the "Practise aloud" task
//   stuck         exactly 5 stuck points, each { text, action, links: [[href, label], ...] }
//                 action is one short line saying what the tutor should do
const TUTOR_CALP_LABELS = {
  lfl: [
    "LFL \u00b7 Literacy",
    "LFL \u00b7 Numeracy",
    "LFL \u00b7 Skills for Learning",
    "LFL \u00b7 Basic Digital Skills",
    "LFL \u00b7 English Language Learning",
    "LFL \u00b7 CAEC Preparation"
  ],
  ccb: ["CCB \u00b7 Workplace and software skills (learner fees may apply)"],
  none: ["Community learning \u00b7 Tutor companion"]
};
const TUTOR_STUCK_COUNT = 5;
const TUTOR_MAX_SESSIONS = 6;
const TUTOR_WHAT_YOU_NEED_ID = "what-you-need";
const TUTOR_CCB_LINE = "This topic is usually offered as a fee-based Community Capacity Building (CCB) workshop. Your council coordinator decides placement and cost-recovery fees.";

function tutorFail(course, message) {
  throw new Error(course.slug + " tutorGuide: " + message);
}

function tutorNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function tutorHasCheatSheet(course) {
  return (course.lessons || []).some((lesson) => (lesson.sections || []).some((section) => (section.blocks || []).some((block) => block.type === "cheatSheet")));
}

function tutorHasStudyPlan(course) {
  return Boolean(course.player && course.player.version === 3);
}

function tutorLessonLabel(course, n) {
  const lesson = Number.isInteger(n) ? course.lessons[n - 1] : undefined;
  if (!lesson) tutorFail(course, "names lesson " + JSON.stringify(n) + ", which does not exist");
  return "Lesson " + n + " \u2014 " + esc(lesson.title);
}

// Data-only checks. These run before the build deletes or writes anything.
function validateTutorGuideData(course) {
  const tg = course.tutorGuide;
  if (!tg || typeof tg !== "object" || Array.isArray(tg)) tutorFail(course, "must be an object");
  if (!Object.prototype.hasOwnProperty.call(TUTOR_CALP_LABELS, tg.calpCategory)) {
    tutorFail(course, "calpCategory must be one of " + Object.keys(TUTOR_CALP_LABELS).join(", ") + " (got " + JSON.stringify(tg.calpCategory) + ")");
  }
  if (!tutorNonEmptyString(tg.category) || !TUTOR_CALP_LABELS[tg.calpCategory].includes(tg.category)) {
    tutorFail(course, "category " + JSON.stringify(tg.category) + " is not an allowed label for calpCategory " + tg.calpCategory +
      " (allowed: " + TUTOR_CALP_LABELS[tg.calpCategory].map((l) => JSON.stringify(l)).join(", ") + ")");
  }
  if (tg.note !== undefined && !tutorNonEmptyString(tg.note)) tutorFail(course, "note must be a non-empty string when present");
  if (!tutorNonEmptyString(tg.aloudTask)) tutorFail(course, "aloudTask is missing or empty");

  if (!Array.isArray(tg.sessions) || tg.sessions.length === 0) tutorFail(course, "needs a sessions list with at least 1 session");
  if (tg.sessions.length > TUTOR_MAX_SESSIONS) tutorFail(course, "supports at most " + TUTOR_MAX_SESSIONS + " sessions so the printed guide fits on 2 US Letter pages (got " + tg.sessions.length + ")");
  const order = [];
  tg.sessions.forEach((s, i) => {
    const where = "session " + (i + 1);
    if (!s || typeof s !== "object") tutorFail(course, where + " must be an object");
    if (!Array.isArray(s.lessons) || s.lessons.length === 0) tutorFail(course, where + " needs at least 1 lesson");
    if (!tutorNonEmptyString(s.together)) tutorFail(course, where + " has an empty 'together' text");
    if (!tutorNonEmptyString(s.solo)) tutorFail(course, where + " has an empty 'solo' text");
    s.lessons.forEach((n) => {
      if (order.includes(n)) tutorFail(course, "lists lesson " + n + " twice");
      tutorLessonLabel(course, n);
      order.push(n);
    });
  });
  course.lessons.forEach((_, i) => {
    if (!order.includes(i + 1)) tutorFail(course, "leaves out lesson " + (i + 1));
  });
  order.forEach((n, i) => {
    if (n !== i + 1) tutorFail(course, "sessions must list lessons in course order (found lesson " + n + " in position " + (i + 1) + ")");
  });

  if (!Array.isArray(tg.prompts) || tg.prompts.length !== 3) tutorFail(course, "needs exactly 3 discussion prompts");
  tg.prompts.forEach((p, i) => { if (!tutorNonEmptyString(p)) tutorFail(course, "discussion prompt " + (i + 1) + " is empty"); });

  if (!Array.isArray(tg.stuck) || tg.stuck.length !== TUTOR_STUCK_COUNT) {
    tutorFail(course, "needs exactly " + TUTOR_STUCK_COUNT + " stuck points (got " + (Array.isArray(tg.stuck) ? tg.stuck.length : JSON.stringify(tg.stuck)) + ")");
  }
  tg.stuck.forEach((p, i) => {
    const where = "stuck point " + (i + 1);
    if (!p || typeof p !== "object") tutorFail(course, where + " must be an object");
    if (!tutorNonEmptyString(p.text)) tutorFail(course, where + " has an empty text");
    if (!tutorNonEmptyString(p.action)) tutorFail(course, where + " needs a short tutor action line");
    if (!Array.isArray(p.links) || p.links.length === 0) tutorFail(course, where + " needs at least 1 link");
    p.links.forEach((pair) => {
      if (!Array.isArray(pair) || pair.length !== 2 || !tutorNonEmptyString(pair[0]) || !tutorNonEmptyString(pair[1])) {
        tutorFail(course, where + " has a link that is not a [href, label] pair");
      }
      if (/^[a-z][a-z0-9+.-]*:/i.test(pair[0]) || pair[0].startsWith("//")) tutorFail(course, where + " links outside this site: " + pair[0]);
    });
  });
}

// Link checks. These run against the rendered course pages (staged in a temp folder during the build).
function tutorResolveLink(course, href, pageDir) {
  const [clean, fragment] = [href.split("#")[0], href.includes("#") ? href.split("#").slice(1).join("#") : null];
  const target = path.resolve(pageDir, clean || "index.html");
  const asFile = clean === "" ? path.join(pageDir, "index.html") : (clean.endsWith("/") || !path.extname(target) ? path.join(target, "index.html") : target);
  if (!fs.existsSync(asFile)) return { ok: false, reason: "missing " + href };
  if (fragment !== null) {
    if (!fragment) return { ok: false, reason: "empty anchor in " + href };
    if (!asFile.endsWith(".html")) return { ok: false, reason: "anchor on a non-page file " + href };
    const html = fs.readFileSync(asFile, "utf8");
    const id = fragment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!new RegExp("\\sid=\"" + id + "\"").test(html) && !new RegExp("\\sname=\"" + id + "\"").test(html)) {
      return { ok: false, reason: "anchor #" + fragment + " not found in " + (clean || "this page") };
    }
  }
  return { ok: true, file: asFile };
}

function tutorIsWithin(filePath, rootDir) {
  if (!fs.existsSync(rootDir)) return false;
  const realFile = fs.realpathSync(filePath);
  const realRoot = fs.realpathSync(rootDir);
  return realFile === realRoot || realFile.startsWith(realRoot + path.sep);
}

function validateTutorGuideLinks(course, courseDir) {
  const tg = course.tutorGuide;
  const pageDir = path.join(courseDir, "tutor-guide");
  const practiceDir = path.join(demoRoot, "practice", course.slug);
  tg.stuck.forEach((p, i) => p.links.forEach(([href]) => {
    const res = tutorResolveLink(course, href, pageDir);
    if (!res.ok) tutorFail(course, "stuck point " + (i + 1) + " link is " + res.reason);
    if (!tutorIsWithin(res.file, courseDir) && !tutorIsWithin(res.file, practiceDir)) {
      tutorFail(course, "stuck point " + (i + 1) + " link must stay inside this course (no cross-course or council links): " + href);
    }
  }));
  const overview = path.join(courseDir, "index.html");
  if (fs.existsSync(overview)) {
    const hasAnchor = fs.readFileSync(overview, "utf8").includes('id="' + TUTOR_WHAT_YOU_NEED_ID + '"');
    const wantsAnchor = tg.stuck.some((p) => p.links.some(([href]) => href === "../#" + TUTOR_WHAT_YOU_NEED_ID));
    if (wantsAnchor && !hasAnchor) tutorFail(course, "links to the course overview 'What you need' anchor, which is missing");
  }
}

function tutorStuckHtml(course, point) {
  const links = point.links.map(([href, label]) => '<a href="' + esc(href) + '">' + esc(label) + "</a>");
  return "<li>" + esc(point.text) + ' <span class="tg-do"><strong>Tutor:</strong> ' + esc(point.action) + "</span>" +
    ' <span class="tg-where">See ' + links.join(", ") + ".</span></li>";
}

function tutorReflectionHtml() {
  const fields = readJson(path.join(demoRoot, "data", "report-fields.json")).fields;
  const wanted = [
    ["pulse_skills_used_in_daily_life", "Since we started, have you used this skill in daily life?"],
    ["pulse_progress_toward_goal", "Have you made progress toward your learning goal?"],
    ["pulse_program_relevant", "Was this program relevant to your needs and goals?"]
  ];
  const rows = wanted.map(([name, question]) => {
    const field = fields.find((f) => f.name === name);
    if (!field || !tutorNonEmptyString(field.label)) throw new Error("report-fields.json is missing " + name);
    const area = field.label.replace(/\s*\([^)]*\)\s*$/, "");
    return '<tr><td class="tg-area">' + esc(area) + '</td><td>' + esc(question) + '</td><td class="tg-tick">\u2610 Yes</td><td class="tg-tick">\u2610 Partly</td><td class="tg-tick">\u2610 Not yet</td><td class="tg-words"></td></tr>';
  }).join("\n");
  const notesLines = '<p class="tg-notes-line"></p>'.repeat(5);
  return '<section class="tg-reflect"><h2>Learner reflection <span class="tg-sub">(for the council\u2019s CALP outcomes)</span></h2>' +
    '<div class="table-wrap"><table class="tg-table tg-reflect-table"><thead><tr><th scope="col">Outcome area</th><th scope="col">Ask the learner</th><th scope="col" colspan="3">Learner\u2019s answer</th><th scope="col">Notes in the learner\u2019s words</th></tr></thead><tbody>' + rows + "</tbody></table></div>" +
    '<p class="tg-session-line"><span>Session date: ____________________</span><span>Tutor or facilitator time with the learner: __________ minutes</span></p>' +
    '<div class="tg-notes"><p class="tg-notes-title">Tutor or facilitator notes for the next session</p>' + notesLines + "</div>" +
    '<p class="tg-privacy">Paper only. If you scan or share this sheet, leave off the learner\u2019s name, email and ID numbers. This page stores nothing.</p></section>';
}

function tutorSessionLogHtml(course) {
  const count = Math.max(5, course.tutorGuide.sessions.length);
  const rows = [];
  for (let i = 1; i <= count; i++) {
    rows.push('<tr><th scope="row">' + i + '</th><td class="tg-log-date"></td><td class="tg-log-min"></td><td class="tg-log-what"></td></tr>');
  }
  return '<section class="tg-log"><h2>Session log <span class="tg-sub">(fill in by hand)</span></h2>' +
    '<div class="table-wrap"><table class="tg-table tg-log-table"><thead><tr><th scope="col">Session</th><th scope="col">Date</th><th scope="col">Minutes</th><th scope="col">What we covered / next step</th></tr></thead><tbody>' +
    rows.join("\n") + "</tbody></table></div>" +
    '<p class="tg-log-note">Minutes are the tutor or facilitator time with the learner. If you scan or share this log, leave off the learner\u2019s name, email and ID numbers.</p></section>';
}

function tutorPrepLine(course) {
  const skim = tutorHasCheatSheet(course) ? "skim the cheat sheet" : tutorHasStudyPlan(course) ? "skim the study plan" : "";
  const hasPractice = fs.existsSync(path.join(demoRoot, "practice", course.slug));
  const parts = ["open the lessons below"];
  if (skim) parts.push(skim);
  parts.push(hasPractice ? "have any practice files and answer files for those lessons ready" : "have paper and a pen ready");
  return "Before the session: " + parts.slice(0, -1).join(", ") + ", and " + parts[parts.length - 1] +
    ". The learner can use the same course on their own between visits.";
}

function tutorCategoryHtml(tg) {
  const label = tg.calpCategory === "none" ? tg.category : "CALP: " + tg.category;
  return '<span class="tg-cat">' + esc(label) + "</span>";
}

function tutorGuidePage(course, navLabel) {
  const tg = course.tutorGuide;
  validateTutorGuideData(course);
  const hasSheets = tutorHasCheatSheet(course);
  const hasPlan = tutorHasStudyPlan(course);
  const rows = tg.sessions.map((s, i) => {
    const list = s.lessons.map((n) => "<li>" + tutorLessonLabel(course, n) + "</li>").join("");
    return '<tr><th scope="row">Session ' + (i + 1) + "</th><td><ul class='tg-lessons'>" + list + "</ul></td><td>" + esc(s.together) + "</td><td>" + esc(s.solo) + "</td></tr>";
  }).join("\n");
  const main = '<article class="tutor-guide">' +
    '<p class="crumbs"><a href="../../../">Home</a><a href="../../../courses/">Courses</a><a href="../">' + esc(course.title) + '</a><span class="crumb-here">Tutor guide</span></p>' +
    '<header class="tg-head"><p class="tg-kicker">Tutor guide</p>' +
    "<h1>" + esc(course.title) + "</h1>" +
    '<p class="tg-meta">' + tutorCategoryHtml(tg) + '<span>Classroom instructional aid \u00b7 Companion for scheduled tutor or facilitator sessions</span></p>' +
    (tg.calpCategory === "ccb" ? '<p class="tg-ccb-note">' + esc(TUTOR_CCB_LINE) + "</p>" : "") +
    (tg.note ? '<p class="tg-note">' + esc(tg.note) + "</p>" : "") +
    "</header>" +
    '<p class="actions no-print"><button type="button" class="btn" onclick="window.print()">Print or save as PDF</button> <a class="btn btn-secondary" href="../">Back to the course</a>' +
    (hasPlan ? ' <a class="btn btn-secondary" href="../study-plan/">Study plan</a>' : "") +
    (hasSheets ? ' <a class="btn btn-secondary" href="../cheat-sheet/">Cheat sheet</a>' : "") + "</p>" +
    '<section><h2>5-minute prep and session split</h2>' +
    '<p class="tg-prep">' + esc(tutorPrepLine(course)) + "</p>" +
    '<div class="table-wrap"><table class="tg-table tg-sessions"><thead><tr><th scope="col">Session</th><th scope="col">Lessons</th><th scope="col">Together in session (30\u201360 min)</th><th scope="col">Solo practice (between visits)</th></tr></thead><tbody>' + rows + "</tbody></table></div></section>" +
    tutorSessionLogHtml(course) +
    '<div class="tg-cols"><section><h2>Talk about it</h2><ol class="tg-prompts">' + tg.prompts.map((p) => "<li>" + esc(p) + "</li>").join("") + "</ol>" +
    '<p class="tg-aloud"><strong>Practise aloud:</strong> ' + esc(tg.aloudTask) + "</p></section>" +
    '<section><h2>Common stuck points</h2><ul class="tg-stuck">' + tg.stuck.map((p) => tutorStuckHtml(course, p)).join("") + "</ul></section></div>" +
    tutorReflectionHtml() +
    "</article>";
  if (/\bundefined\b|\bNaN\b|\[object Object\]/.test(main)) tutorFail(course, "rendered page contains undefined, NaN or [object Object]");
  return page({
    depth: 3,
    title: branded("Tutor guide \u2014 " + course.title),
    description: "A printable two-page guide for tutors and facilitators using " + course.title + " in scheduled sessions.",
    canonical: "courses/" + course.slug + "/tutor-guide/",
    nav: lessonNav("../../../", "../", navLabel),
    courseId: course.slug,
    wide: true,
    bodyClass: "tutor-guide-page",
    extraHead: '<link rel="stylesheet" href="../../../assets/tutor-guide.css">',
    main,
  });
}

function projectsPage(course, navLabel) {
  const pj = course.projects;
  const blocks = pj.projects.map((pr) => renderBlocks([Object.assign({ type: "assignment" }, pr)], { lessonNumber: 0, slug: course.slug }).html).join("\n");
  const sources = (pj.sources || []).map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.label)}<span class="visually-hidden"> (opens in a new tab)</span></a></li>`).join("");
  const total = pj.projects.reduce((sum, pr) => sum + pr.minutes, 0);
  const main = `<p class="crumbs"><a href="../../../">Home</a><a href="../../../courses/">Courses</a><a href="../">${esc(course.title)}</a><span class="crumb-here">Projects</span></p>
<h1>${esc(pj.title || "Projects")}</h1>
<p class="meta">${pj.projects.length} projects, about ${total} minutes in total.</p>
${pj.intro || ""}
<ul>${pj.projects.map((pr) => `<li><a href="#${esc(pr.id)}">${esc(pr.title)}</a> <span class="meta">about ${pr.minutes} min</span></li>`).join("")}</ul>
${blocks}
<h2>Sources</h2>
<ul class="sources">${sources}</ul>
<p class="actions"><a class="btn btn-secondary" href="../">Back to the course</a> <a class="btn btn-secondary" href="../study-plan/">Study plan</a></p>`;
  return page({
    depth: 3,
    title: branded("Projects — " + course.title),
    description: "Longer practice projects for " + course.title + ".",
    canonical: "courses/" + course.slug + "/projects/",
    nav: lessonNav("../../../", "../", navLabel),
    courseId: course.slug,
    main,
  });
}

function examBankPage(course, passLabel, need, total) {
  const exam = course.finalExam;
  const bank = exam.bank.map((q) => ({ id: q.id, lesson: q.lesson, prompt: q.prompt, choices: q.choices, hash: q.answerHash, topic: q.topic, review: q.review }));
  const attemptLimit = exam.attemptLimit || 2;
  return `<div data-phase1-exam="${esc(course.slug)}"></div>
<p id="exam-attempts" class="meta">Attempts remaining: ${attemptLimit} of ${attemptLimit}.</p>
<div id="exam-used" hidden>
  <h2 data-exam-used-title>No attempts left</h2>
  <p data-exam-used-copy>You have used every attempt. Ask council staff if you should have another try.</p>
  <p><a class="btn" href="../">Back to the syllabus</a></p>
</div>
<div id="exam-locked">
  <h2>Finish the lessons first</h2>
  <p>This exam stays closed until the required sections, lesson quizzes, and practice tasks are done. The pass mark is ${passLabel} (at least ${need} of ${total}). The certificate is issued only after you pass.</p>
  <div data-exam-remaining></div>
  <p><a class="btn" href="../">Back to the syllabus</a></p>
</div>
<div id="exam-open" hidden>
  <p>Each attempt draws ${total} questions from a bank of ${bank.length}, with at least ${exam.perLessonMin || 2} from every lesson. One question at a time. You can go back, then review your answers before you submit. After you submit, you see which questions you got right and which lessons to review. This exam allows ${attemptLimit} attempts. There is no timer.</p>
  <p class="meta">Demo grading: the exam is marked in your browser and the score is kept on this device. Answers are stored as codes, not as plain text. The codes stop casual peeking, not determined cheating. Grading on a server with learner accounts is planned before certificates are official.</p>
  <form data-exam data-exam-bank data-course="${esc(course.slug)}" data-pass="${exam.passMark || 0.7}" data-attempts="${attemptLimit}" data-draw="${total}" data-per-lesson="${exam.perLessonMin || 2}">
    <p data-exam-progress>Question 1 of ${total}</p>
    <div data-exam-questions></div>
    <div data-exam-review hidden></div>
    <p class="actions"><button type="button" class="btn btn-secondary" data-exam-back>Back</button> <button type="button" class="btn" data-exam-next>Next</button> <button type="submit" class="btn" data-exam-submit hidden>Submit exam</button></p>
    <div class="quiz-result" aria-live="polite"></div>
  </form>
</div>
<script type="application/json" id="exam-bank">${JSON.stringify(bank).replace(/</g, "\\u003c")}</script>`;
}

function examPage(course, passLabel, need, total) {
  if (course.finalExam.bank && course.finalExam.bank.length) return examBankPage(course, passLabel, need, total);
  const questions = course.finalExam.questions || [];
  const key = questions.map((question) => ({
    answer: question.answer,
    topic: question.topic || "",
    review: question.review || "../"
  }));
  const fields = questions
    .map((question, index) => {
      const choices = (question.choices || [])
        .map(
          (choice) =>
            `<label class="option"><input type="radio" name="e${index}" value="${esc(choice.id)}"> <span>${md(choice.text)}</span></label>`
        )
        .join("");
      return `<fieldset class="q exam-q" data-exam-q="${index}" ${index ? "hidden" : ""}><legend>${md(question.prompt)}</legend>${choices}</fieldset>`;
    })
    .join("");
  const attemptLimit = course.finalExam.attemptLimit || 2;
  return `<div data-phase1-exam="${esc(course.slug)}"></div>
<p id="exam-attempts" class="meta">Attempts remaining: ${attemptLimit} of ${attemptLimit}.</p>
<div id="exam-used" hidden>
  <h2 data-exam-used-title>No attempts left</h2>
  <p data-exam-used-copy>You have used every attempt. Ask council staff if you should have another try.</p>
  <p><a class="btn" href="../">Back to the syllabus</a></p>
</div>
<div id="exam-locked">
  <h2>Finish the lessons first</h2>
  <p>This exam stays closed until the required sections, lesson quizzes, and practice tasks are done. Optional discussions are not required. The pass mark is ${passLabel} (at least ${need} of ${total}). The certificate is issued only after you pass.</p>
  <div data-exam-remaining></div>
  <p><a class="btn" href="../">Back to the syllabus</a></p>
</div>
<div id="exam-open" hidden>
  <p>One question at a time. You can go back, then review every answer before you submit. Correct answers stay hidden. This exam allows ${attemptLimit} attempts. Your score stays on this device.</p>
  <form data-exam data-course="${esc(course.slug)}" data-pass="${course.finalExam.passMark || 0.7}" data-attempts="${attemptLimit}">
    <p data-exam-progress>Question 1 of ${questions.length}</p>
    ${fields}
    <div data-exam-review hidden></div>
    <p class="actions"><button type="button" class="btn btn-secondary" data-exam-back>Back</button> <button type="button" class="btn" data-exam-next>Next</button> <button type="submit" class="btn" data-exam-submit hidden>Submit exam</button></p>
    <div class="quiz-result" aria-live="polite"></div>
  </form>
</div>
<script type="application/json" id="exam-key">${JSON.stringify(key)}</script>`;
}

function serverGradedExamPage(course, passLabel) {
  const attempts = course.finalExam && course.finalExam.attemptLimit ? course.finalExam.attemptLimit : 2;
  return `<div class="callout p1-static-note" data-static-only><p><strong>${STATIC_EXAM_MSG}.</strong></p><p>All lessons are free to preview now. Your progress is saved on this device.</p><p class="actions"><a class="btn" href="../">Back to the course</a> <a class="btn btn-secondary" href="../../../pricing/">How council enrolment works</a></p></div>
<div data-backend-only><p class="lede">Complete all course lessons first, then take this server-graded final exam (${passLabel} pass mark, ${attempts} attempts maximum). Answer keys are stored privately on the server and never sent to your browser.</p>
<section class="p1-panel" data-phase1-exam="${esc(course.slug)}"><p>Loading server-graded final exam…</p></section></div>`;
}

// Tutor guide staging (2026-12-23). Course folders are built in a temp folder that mirrors
// demos/range-path (assets, practice and data are symlinked), so a failed build never deletes or
// half-writes an existing course folder. After every course passes, the staged folders replace the live ones.
let tutorStageRoot = null;
let courseOutRoot = demoRoot;

function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, entry.name);
    const b = path.join(to, entry.name);
    if (entry.isDirectory()) copyTree(a, b);
    else fs.copyFileSync(a, b);
  }
}

function buildCoursePages(course, entry, passMark) {
  const slug = course.slug;
  const dir = path.join(courseOutRoot, "courses", slug);
  fs.rmSync(dir, { recursive: true, force: true });
  const count = course.lessons.length;
  const finalCount = course.finalQuiz && course.finalQuiz.questions
    ? course.finalQuiz.questions.length
    : course.finalExam && course.finalExam.questions
      ? course.finalExam.questions.length
      : 0;
  const need = neededCorrect(finalCount, passMark);
  const passLabel = Math.round(passMark * 100) + "%";
  const navLabel = entry.navLabel || entry.shortTitle || course.title;
  const summary = course.summary || course.goals || "";
  const intro = course.introHtml
    ? selfPacedWording(course.introHtml)
    : `<p class="lede">${esc(selfPacedWording(summary))}</p>${course.player && course.player.outcomes && course.player.outcomes.length ? "" : course.goals && course.goals !== summary ? "\n<p>" + esc(course.goals) + "</p>" : ""}`;

  const isServerGraded = Boolean(course.finalExam && course.finalExam.serverGraded);
  const hasBank = Boolean(course.finalExam && course.finalExam.bank && course.finalExam.bank.length);
  const examMode = isServerGraded || hasBank || Boolean(course.finalExam && course.finalExam.questions && course.finalExam.questions.length);
  const finalCountShown = isServerGraded || hasBank ? course.finalExam.draw || 30 : examMode ? course.finalExam.questions.length : finalCount;
  const needShown = neededCorrect(finalCountShown, examMode && course.finalExam.passMark ? course.finalExam.passMark : passMark);
  const lessonItems = course.lessons
    .map((lesson, index) => {
      const number = index + 1;
      const minutes = lesson.minutes ? ` · about ${lesson.minutes} min` : "";
      const sectionList = (lesson.sections || [])
        .map(
          (section) =>
            `<li><a href="lesson-${number}/#section-${esc(section.id)}">${esc(section.title)}</a> <span data-section-status="${esc(slug)}:${number}:${esc(section.id)}">Not read yet</span></li>`
        )
        .join("");
      // UX quick wins 2026-12-23: each lesson's section list sits in a native <details> so the
      // course page is a short, scannable syllabus. Works with no JavaScript; keyboard accessible.
      const lessonLink = `<a href="lesson-${number}/">Lesson ${number} — ${esc(lesson.title)}</a>`;
      const sectionCount = (lesson.sections || []).length;
      const head = sectionList
        ? `<details class="lesson-sections"><summary><span class="lesson-summary-title">Lesson ${number} — ${esc(lesson.title)}</span><span class="meta">${minutes} · ${sectionCount} section${sectionCount === 1 ? "" : "s"}</span></summary><p class="lesson-open"><a class="btn btn-secondary" href="lesson-${number}/">Open lesson ${number}</a></p><ul>${sectionList}</ul></details>`
        : `${lessonLink}<span class="meta">${minutes}</span>`;
      return `<li>${head}<p class="status" data-status="${esc(slug)}:${number}">Not started</p></li>`;
    })
    .join("\n");
  const plan = coursePlan(course);
  const planScript = plan ? `<script type="application/json" id="learnhere-plan">${JSON.stringify(plan)}</script>` : "";
  const examNote = course.shortGuide
    ? `Pass mark ${passLabel} (at least ${needShown} of ${finalCountShown}). There is no timer.`
    : `Pass mark ${passLabel} (at least ${needShown} of ${finalCountShown}). ${examMode ? "Opens after every lesson is complete. " : ""}Unlocks the certificate. There is no timer.`;

  const courseMain = `<p class="crumbs"><a href="../../">Home</a><a href="../">Courses</a><span>${esc(course.title)}</span></p>
<div class="syllabus-top">
<div>
<h1>${esc(course.title)}</h1>
${course.shortGuide ? `<p class="step-label">Short guide · ${course.lessons.length} short lessons · ${courseHours(course) || "under 1 hour"}. Not yet a full course.</p>` : ""}
${intro}
${!course.shortGuide ? `<p class="p1-static-note" data-static-only>${STATIC_COURSE_LINE}</p>` : ""}
${!course.shortGuide && entry.featured ? `<div class="p1-enrol-box" data-enrol-mount="${esc(slug)}" data-backend-only hidden></div>
<p class="actions" data-static-only><a class="btn" data-continue="${esc(slug)}" data-base="" href="lesson-1/">Start lesson 1</a></p>` : `<p class="actions"><a class="btn" data-continue="${esc(slug)}" data-base="" href="lesson-1/">Start lesson 1</a></p>`}
<p class="progress-line"><span>Your progress</span><span data-pct="${esc(slug)}">0% done</span></p><div class="bar" data-bar="${esc(slug)}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-label="Course progress"><span style="width:0%"></span></div>
${syllabusExtras(course, passLabel)}
</div>
${imageTag(course.media, "../../", true)}
</div>
<h2>Lessons</h2>
<ol class="lesson-list">
${lessonItems}
${course.shortGuide
  ? `<li><a href="final/">${examMode ? "Final exam" : "Final quiz"}</a><p class="status" data-final-note="${esc(slug)}">${examNote}</p></li>`
  : `<li data-backend-only><a href="final/">${examMode ? "Final exam" : "Final quiz"}</a><p class="status" data-final-note="${esc(slug)}">${examNote}</p></li>
<li data-static-only><strong>Final exam and certificate</strong><p class="status">${STATIC_EXAM_MSG}.</p></li>`}
</ol>
<p class="meta"${course.shortGuide ? "" : " data-backend-only"}>${course.shortGuide ? "Free short guides do not issue certificates." : `Pass the ${examMode ? "final exam" : "final quiz"} with ${passLabel} or more to open your certificate.`}</p>
${(course.badges || []).length ? `<h2>Milestones</h2><ul class="badge-list">${course.badges.map((badge) => `<li class="badge" data-badge="${esc(badge.id)}" data-label="${esc(badge.label)}" data-when="${esc(badge.when && badge.when.type || "")}" data-when-id="${esc(badge.when && badge.when.id || "")}" data-earned="false">${esc(badge.label)}</li>`).join("")}</ul>` : ""}
${planScript}`;

  write(
    path.join(dir, "index.html"),
    page({
      depth: 2,
      title: branded(course.title),
      description: selfPacedWording(summary),
      canonical: "courses/" + slug + "/",
      nav: mainNav("../../", "courses/"),
      courseId: slug,
      ...(course.tutorGuide ? { extraHead: '<link rel="stylesheet" href="../../assets/tutor-guide.css">' } : {}),
      main: courseMain
    })
  );
  const sheets = [];
  (course.lessons || []).forEach((lesson, index) => {
    (lesson.sections || []).forEach((section) => {
      (section.blocks || []).forEach((block) => {
        if (block.type === "cheatSheet") sheets.push({ lesson: index + 1, title: block.title || lesson.title, items: block.items || [] });
      });
    });
  });
  if (sheets.length) {
    const body = sheets
      .map(
        (sheet) =>
          `<section><h2>Lesson ${sheet.lesson}. ${esc(sheet.title)}</h2><ul>${sheet.items.map((item) => "<li>" + md(item) + "</li>").join("")}</ul></section>`
      )
      .join("\n");
    write(
      path.join(dir, "cheat-sheet", "index.html"),
      page({
        depth: 3,
        title: branded("Cheat sheet — " + course.title),
        description: "Printable steps for " + course.title + ".",
        canonical: "courses/" + slug + "/cheat-sheet/",
        nav: lessonNav("../../../", "../", navLabel),
        courseId: slug,
        ...cheatSheetVariant(course, slug, body)
      })
    );
  }

  if (course.player && course.player.version === 3) {
    write(path.join(dir, "study-plan", "index.html"), studyPlanPage(course, navLabel));
    if (course.projects && course.projects.projects && course.projects.projects.length) write(path.join(dir, "projects", "index.html"), projectsPage(course, navLabel));
  }

  course.lessons.forEach((lesson, index) => {
    const number = index + 1;
    const width = Math.round((number / count) * 100);
    const lessonBody = lesson.sections && lesson.sections.length
      ? sectionedLesson(course, lesson, number)
      : `<div class="prose">${lesson.html || ""}</div>`;
    const lessonMain = `<p class="crumbs"><a href="../../../">Home</a><a href="../../../courses/">Courses</a><a href="../">${esc(course.title)}</a><span class="crumb-here">Lesson ${number}</span></p>
<p class="step-label">Lesson ${number} of ${count}${lesson.minutes ? " · about " + lesson.minutes + (lesson.minutesBreakdown ? " min with practice and quiz" : " min to read") : ""}</p>
<div class="bar" role="progressbar" aria-valuemin="1" aria-valuemax="${count}" aria-valuenow="${number}" aria-label="Lesson ${number} of ${count}"><span style="width:${width}%"></span></div>
<h1>${esc(lesson.title)}</h1>
${lessonBody}
${sourceList(lesson.sources)}
<div class="actions">
  <a class="btn" href="quiz/">Take the quiz</a>
  <a class="btn btn-secondary" href="../">Back to course</a>
</div>`;
    write(
      path.join(dir, "lesson-" + number, "index.html"),
      page({
        depth: 3,
        title: branded("Lesson " + number + " — " + lesson.title),
        description: lesson.title,
        canonical: "courses/" + slug + "/lesson-" + number + "/",
        nav: lessonNav("../../../", "../", navLabel),
        courseId: slug,
        main: lessonMain
      })
    );

    const last = number === count;
    const quizMain = `<p class="crumbs"><a href="../../../../">Home</a><a href="../../../../courses/">Courses</a><a href="../../">${esc(course.title)}</a><a href="../">Lesson ${number}</a><span>Quiz</span></p>
<p class="step-label">Quiz · Lesson ${number} of ${count}</p>
<h1>${esc(lesson.title)}</h1>
<p>Choose an answer, then check it. Your score stays on this device.</p>
${quizForm({
  course,
  part: "lesson",
  partId: String(number),
  questions: lesson.quiz,
  nextUrl: last ? "../../final/" : "../../lesson-" + (number + 1) + "/",
  nextLabel: last ? (examMode ? "Go to the final exam" : "Go to the final quiz") : "Go to lesson " + (number + 1),
  certUrl: course.shortGuide ? "../../" : "../../../../certificate/?course=" + encodeURIComponent(slug)
})}
<p class="no-print"><a href="../">Back to the lesson</a></p>`;
    write(
      path.join(dir, "lesson-" + number, "quiz", "index.html"),
      page({
        depth: 4,
        title: branded("Quiz — Lesson " + number),
        description: "Short quiz for lesson " + number + " of " + course.title + ".",
        canonical: "courses/" + slug + "/lesson-" + number + "/quiz/",
        nav: lessonNav("../../../../", "../../", navLabel),
        courseId: slug,
        main: quizMain
      })
    );
  });

  const finalBody = isServerGraded
    ? serverGradedExamPage(course, passLabel)
    : examMode
    ? examPage(course, passLabel, needShown, finalCountShown)
    : `<p>You need at least ${need} out of ${finalCount}.${course.shortGuide ? " Free short guides do not issue certificates." : " A pass opens a sample certificate on this device."}</p>
${quizForm({
  course,
  part: "final",
  partId: "final",
  questions: course.finalQuiz.questions,
  nextUrl: "../",
  nextLabel: "Back to course",
  certUrl: course.shortGuide ? "../" : "../../../certificate/?course=" + encodeURIComponent(slug)
})}`;
  const finalMain = isServerGraded
    ? `<p class="crumbs"><a href="../../../">Home</a><a href="../../../courses/">Courses</a><a href="../">${esc(course.title)}</a><span class="crumb-here">Final exam</span></p>
<h1>Final exam</h1>
${finalBody}`
    : `<p class="crumbs"><a href="../../../">Home</a><a href="../../../courses/">Courses</a><a href="../">${esc(course.title)}</a><span class="crumb-here">${examMode ? "Final exam" : "Final quiz"}</span></p>
<p class="step-label">${examMode ? "Final exam" : "Final quiz"} · ${finalCountShown} questions · pass at ${passLabel}</p>
<h1>${examMode ? "Final exam" : "Final quiz"}</h1>
<p>${esc(course.title)}</p>
${finalBody}
<p><a href="../">Back to the course</a></p>
${planScript}`;
  write(
    path.join(dir, "final", "index.html"),
    page({
      depth: 3,
      title: branded((examMode ? "Final exam — " : "Final quiz — ") + course.title),
      description: "Final quiz for " + course.title + ". Pass mark " + passLabel + ".",
      canonical: "courses/" + slug + "/final/",
      nav: lessonNav("../../../", "../", navLabel),
      courseId: slug,
      main: finalMain
    })
  );

  // Tutor guide is rendered last so its link check can see every lesson, study plan and cheat sheet page.
  // It is staged in the temp folder first; nothing under courses/ is replaced until every course passes.
  if (course.tutorGuide) {
    const html = tutorGuidePage(course, navLabel);
    const staged = path.join(tutorStageRoot, "courses", slug);
    write(path.join(staged, "tutor-guide", "index.html"), html);
    validateTutorGuideLinks(course, staged);
  }
}

// Wave 2 (Bookkeeping): stated hours follow the course's own "About N hours" label when present,
// falling back to estimatedMinutes / 60 (identical for every course whose label already matches).
function hoursNumber(course) {
  const lab = (course.player && course.player.hoursLabel) || "";
  const m = lab.match(/About ([\d.]+) hours/);
  if (m) return Number(m[1]);
  const minutes = course.player && course.player.estimatedMinutes;
  if (!minutes) return null;
  return Number((minutes / 60).toFixed(1));
}
function courseHours(course) {
  const minutes = course.player && course.player.estimatedMinutes;
  if (!minutes) return "";
  if (minutes < 55) return "about " + Math.round(minutes / 5) * 5 + " minutes";
  const n = hoursNumber(course);
  return n != null ? "about " + n + " hours" : "";
}

// Wave 2 integration: study-plan intro that quotes the hours label (Bookkeeping QA fix). Opt-in per
// course so Wave 1 (Word, Excel) study plans stay byte-identical.
const STUDY_PLAN_FROM_HOURS_LABEL = new Set(["bookkeeping-fundamentals-canada", "everyday-math-numeracy"]);
// Wave 3 (Everyday Math): same hours-label intro, plus the closing pacing sentence its QA pass had.
const STUDY_PLAN_TWO_A_WEEK = new Set(["everyday-math-numeracy"]);

// Wave 2 integration: per-course cheat-sheet print layouts, each exactly as QA passed it on its
// course branch. Courses not listed keep the Wave 1 default layout (Word, Excel, Outlook, Job Search).
const CHEAT_SHEET_VARIANTS = {
  "bookkeeping-fundamentals-canada": "bookkeeping",
  "email-online-safety": "named-page",
  "writing-simple-grant-application-canada": "named-page",
  "workplace-writing-grammar-canada": "writing",
  // Wave 3
  "everyday-math-numeracy": "math",
  "sin-cra-getting-paid": "sincra",
  "invoices-expenses-gst-canada": "named-page",
  "everyday-work-english": "named-page",
  "everyday-computers-smartphones": "computers",
  // New courses 2026-12-07 (QA m6): LearnHere brand line in the printed cheat sheet.
  "ai-everyday-life-work": "branded-page",
  "learners-licence-reading-prep": "branded-page",
  // Health-Care Words: branded "LearnHere · course" running header (QA m2).
  "health-care-words-canada": "named-page"
};
// QA HCW n3: drop the "Sample steps only." opener on these courses' cheat sheets.
const CHEAT_HINT_NO_SAMPLE = new Set(["health-care-words-canada"]);
function cssString(v) {
  return String(v).replace(/\\/g, "\\\\").replace(/"/g, "\\'");
}
function cheatSheetVariant(course, slug, body) {
  const crumbs = `<p class="crumbs"><a href="../../../">Home</a><a href="../">${esc(course.title)}</a><span>Cheat sheet</span></p>`;
  const printBtn = `<p class="actions no-print"><button type="button" class="btn" onclick="window.print()">Print or save as PDF</button></p>`;
  const defaultMain = `${crumbs}<p class="print-course-title">${esc(course.title)}</p><h1>Cheat sheet</h1><p class="print-dialog-hint">${CHEAT_HINT_NO_SAMPLE.has(slug) ? "" : "Sample steps only. "}Use the browser print dialog to save a PDF.</p>${body}${printBtn}`;
  const variant = CHEAT_SHEET_VARIANTS[slug] || "default";
  if (variant === "bookkeeping") {
    return {
      bodyClass: "cheat-sheet-page",
      main: `<p class="crumbs no-print"><a href="../../../">Home</a><a href="../">${esc(course.title)}</a><span>Cheat sheet</span></p>
<div class="cheat-print-header" aria-hidden="true">${esc(course.title)}</div>
<h1>Cheat sheet</h1>
<p class="cheat-course-title">${esc(course.title)}</p>
<p class="print-hint">Sample steps only. Use the browser print dialog to save a PDF.</p>
${body}
${printBtn}`
    };
  }
  if (variant === "math") {
    // Everyday Math: Bookkeeping-style header-free layout, but its own named page carries the course title.
    return {
      bodyClass: "cheat-sheet-page",
      extraHead: `<style>
@page math-cheat-sheet {
  size: letter;
  margin: 1in 0.65in 0.75in 0.65in;
  @top-center {
    content: "${cssString(course.title)}";
    font-family: "Source Sans 3", "Segoe UI", sans-serif;
    font-size: 9pt;
    color: #333;
  }
  @bottom-center {
    content: "Page " counter(page);
    font-family: "Source Sans 3", "Segoe UI", sans-serif;
    font-size: 9pt;
    color: #444;
  }
}
@media print {
  body.cheat-sheet-page { page: math-cheat-sheet; }
}
</style>`,
      main: `<p class="crumbs no-print"><a href="../../../">Home</a><a href="../">${esc(course.title)}</a><span>Cheat sheet</span></p>
<div class="cheat-print-header" aria-hidden="true">${esc(course.title)}</div>
<h1>Cheat sheet</h1>
<p class="cheat-course-title">${esc(course.title)}</p>
<p class="print-hint">Sample steps only. Use the browser print dialog to save a PDF.</p>
${body}
${printBtn}`
    };
  }
  if (variant === "computers") {
    return {
      bodyClass: "cheat-sheet-page",
      main: `${crumbs}
<div class="cheat-print-header" aria-hidden="true">${esc(course.title)} · LearnHere cheat sheet</div>
<h1>Cheat sheet</h1>
<p class="print-hint no-print">Sample steps only. Use the browser print dialog to save a PDF.</p>
${body}
<div class="cheat-print-footer" aria-hidden="true"><span class="cheat-print-title">${esc(course.title)}</span><span class="cheat-page-num"></span></div>
${printBtn}`
    };
  }
  if (variant === "sincra") {
    return {
      bodyClass: "cheat-sheet-doc",
      extraHead: `<style>
@media print {
  body.cheat-sheet-doc { page: cheat-sheet; }
  body.cheat-sheet-doc .print-course-title { display: none !important; }
  @page cheat-sheet {
    size: letter;
    margin: 18mm 16mm 22mm 16mm;
    @top-center { content: "LearnHere · ${cssString(course.title)}"; font-family: "Segoe UI", Arial, sans-serif; font-size: 9pt; color: #333; }
    @bottom-center { content: "Page " counter(page); font-family: "Segoe UI", Arial, sans-serif; font-size: 9pt; color: #333; }
  }
}
</style>`,
      main: defaultMain
    };
  }
  if (variant === "named-page") {
    return {
      bodyClass: "cheat-sheet-doc",
      extraHead: `<style>
@media print {
  body.cheat-sheet-doc { page: cheat-sheet; }
  @page cheat-sheet {
    size: letter;
    margin: 18mm 16mm 22mm 16mm;
    @top-left { content: "LearnHere · ${cssString(course.title)}"; font-size: 9pt; color: #333; }
    @bottom-right { content: "Page " counter(page); font-size: 9pt; color: #333; }
    @bottom-center { content: none; }
  }
}
</style>`,
      main: defaultMain
    };
  }
  if (variant === "branded-page") {
    // Page 1 opens with the site brand (logo mark + "LearnHere"); every page carries
    // "LearnHere · <course>" at the top and "Page N" at the bottom right.
    return {
      bodyClass: "cheat-sheet-doc cheat-sheet-branded",
      extraHead: `<style>
@media print {
  body.cheat-sheet-branded { page: cheat-sheet-branded; }
  @page cheat-sheet-branded {
    size: letter;
    margin: 18mm 16mm 22mm 16mm;
    @top-center { content: "LearnHere · ${cssString(course.title)}"; font-family: "Segoe UI", Arial, sans-serif; font-size: 9pt; color: #123c2e; }
    @bottom-right { content: "Page " counter(page); font-family: "Segoe UI", Arial, sans-serif; font-size: 9pt; color: #333; }
    @bottom-center { content: none; }
  }
}
</style>`,
      main: `${crumbs}<div class="cheat-print-brand">${MARK}<span>LearnHere</span></div>${defaultMain}`
    };
  }
  if (variant === "writing") {
    return {
      bodyClass: "cheat-sheet-doc",
      // Unnamed @page is page-local (this <style> only ships on the Writing cheat sheet). The
      // bottom-center reset stops the Wave 1 site-wide page number doubling up with "Page N of M".
      extraHead: `<style>
@media print {
  @page {
    size: letter;
    margin: 18mm 16mm 22mm 16mm;
    @top-left { content: "LearnHere · ${cssString(course.title)}"; font-size: 9pt; color: #333; }
    @bottom-right { content: "Page " counter(page) " of " counter(pages); font-size: 9pt; color: #333; }
    @bottom-center { content: none; }
  }
}
</style>`,
      main: `${crumbs}<p class="cheat-print-kicker">LearnHere · ${esc(course.title)}</p><div class="cheat-print-brand">${MARK}<span>LearnHere · ${esc(course.title)}</span></div><h1>Cheat sheet — ${esc(course.title)}</h1><p class="print-hint">Sample steps only. Use the browser print dialog to save a PDF.</p>${body}${printBtn}`
    };
  }
  return { main: defaultMain };
}

function lessonMeta(course) {
  const ready = course.lessons.length;
  const fe = course.finalExam;
  const exam = fe && fe.serverGraded
    ? (fe.draw || 30) + "-question server-graded final"
    : fe && fe.bank && fe.bank.length
    ? (fe.draw || 30) + "-question final from a " + fe.bank.length + "-question bank"
    : fe && fe.questions ? fe.questions.length + "-question final" : "final quiz";
  const hours = courseHours(course);
  const kind = course.shortGuide ? "Short guide · " : "";
  return kind + ready + (course.shortGuide ? " short lessons" : " lessons") + " · " + exam + (hours ? " · " + hours : "") + (course.shortGuide ? " · no certificate" : " · certificate at 70%");
}

function homeCard(course) {
  const isFlagship = !course.shortGuide;
  // UX quick wins 2026-12-23: short first-sentence blurb on the home cards, like the catalogue cards.
  const short = shortBlurb(course);
  return `<article class="card">
      ${isFlagship ? '' : '<p class="p1-price-row"><span class="p1-badge p1-badge-warm">Free short guide</span></p>'}
      <h3><a href="courses/${esc(course.slug)}/">${esc(course.title)}</a></h3>
      <p>${esc(short)}</p>
      <p class="meta">${lessonMeta(course)}</p>
      <a class="btn" data-continue="${esc(course.slug)}" data-resume="progress" data-base="courses/${esc(course.slug)}/" href="courses/${esc(course.slug)}/">View course</a>
    </article>`;
}


// UX quick wins 2026-12-23: catalogue filter categories (one per course). Every catalogue course must be listed here;
// the build stops with the missing slug if one is not (QA M1, 2026-12-23).
const CATALOG_CATEGORY = {
  "adult-literacy-canada": "literacy",
  "everyday-english-daily-life-canada": "literacy",
  "everyday-work-english": "literacy",
  "workplace-writing-grammar-canada": "literacy",
  "citizenship-test-reading-study-prep": "literacy",
  "forms-documents-canada": "literacy",
  "health-care-words-canada": "literacy",
  "caec-reading-writing-practice": "literacy",
  "everyday-math-numeracy": "math",
  "caec-prep-support": "math",
  "caec-math-practice": "math",
  "caec-social-studies-practice": "math",
  "caec-science-practice": "math",
  "learners-licence-reading-prep": "math",
  "everyday-computers-smartphones": "computers",
  "excel-basics-canada": "computers",
  "online-government-services-alberta": "computers",
  "excel-level-2-canada": "computers",
  "word-basics-canada": "computers",
  "outlook-workplace-email": "computers",
  "powerpoint-basics-canada": "computers",
  "google-workspace-canada": "computers",
  "keyboarding-typing-practice": "computers",
  "email-online-safety": "computers",
  "ai-everyday-life-work": "computers",
  "how-to-learn-online": "computers",
  "microsoft-teams-online-meetings": "computers",
  "listening-english-canada": "literacy",
  "phone-calls-appointments-canada": "literacy",
  "job-search-canada": "work",
  "customer-service-teamwork-canada": "work",
  "project-management-basics": "work",
  "money-basics-canada": "work",
  "bookkeeping-fundamentals-canada": "work",
  "invoices-expenses-gst-canada": "work",
  "sin-cra-getting-paid": "work",
  "alberta-workplace-rights": "work",
  "writing-simple-grant-application-canada": "work",
  "workplace-culture-canada": "work",
  "alberta-renting-tenant-rights": "alberta",
  "alberta-health-care-basics": "alberta",
  "winter-safety-rural-alberta": "alberta"
};

// Self-paced learners can use these courses too, so the intro does not imply a tutor is required.
function selfPacedWording(text) {
  return String(text || "").split("with a tutor or an adult learning council beside you").join("on your own, or with a tutor or adult learning council");
}
function shortBlurb(course) {
  const blurb = selfPacedWording(course.summary || course.goals || "").trim();
  const sentences = blurb.match(/[^.!?]+[.!?]+(\s|$)/g) || [blurb];
  let short = (sentences[0] || blurb).trim();
  if (short.length < 40 && sentences[1]) short = (short + " " + sentences[1].trim()).trim();
  if (short.length > 150) short = short.slice(0, 147).replace(/\s+\S*$/, "") + "…";
  return short;
}

const CATALOG_CATEGORIES = ["literacy", "math", "computers", "work", "alberta"];

function catalogueCard(course) {
  const image = imageTag(course.media, "../", false);
  const priceTag = !course.shortGuide
    ? ''
    : '<p class="p1-price-row"><span class="p1-badge p1-badge-warm">Free short guide</span></p>';
  const cat = CATALOG_CATEGORY[course.slug];
  if (!cat || !CATALOG_CATEGORIES.includes(cat)) {
    throw new Error("CATALOG_CATEGORY: course \"" + course.slug + "\" has " + (cat ? "an unknown category \"" + cat + "\"" : "no category") + ". Add it to CATALOG_CATEGORY in tools/build-pages.mjs.");
  }
  const short = shortBlurb(course);
  return `<article class="card catalog-card"${cat ? ` data-category="${esc(cat)}"` : ""}>
  ${priceTag}
  <h3><a href="${esc(course.slug)}/">${esc(course.title)}</a></h3>
  <p class="catalog-blurb">${esc(short)}</p>
  <p class="meta">${lessonMeta(course)}</p>
  <p class="progress-line"><span>Your progress</span><span data-pct="${esc(course.slug)}">0% done</span></p><div class="bar" data-bar="${esc(course.slug)}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-label="Course progress"><span style="width:0%"></span></div>
  <a class="btn" href="${esc(course.slug)}/">Open course</a>
</article>`;
}

function ensureScript(html, root, file) {
  if (html.includes(root + file)) return html;
  const tag = '<script src="' + root + file + '"></script>';
  const catalogue = '<script src="' + root + 'catalogue.js"></script>';
  if (html.includes(catalogue)) return html.replace(catalogue, tag + "\n  " + catalogue);
  const site = '<script src="' + root + 'site.js"></script>';
  if (html.includes(site)) return html.replace(site, tag + "\n  " + site);
  return html;
}

function ensureDataScripts(html, root) {
  let out = html;
  ["brand.js", "billing.js", "data.js", "report-fields.js", "player-blocks.js"].forEach((file) => {
    out = ensureScript(out, root, file);
  });
  return out;
}

function previousBrandNames() {
  const names = [];
  const indexPath = path.join(demoRoot, "index.html");
  if (fs.existsSync(indexPath)) {
    const match = fs.readFileSync(indexPath, "utf8").match(/name="application-name" content="([^"]*)"/);
    if (match && match[1] && match[1] !== brand.name) names.push(match[1]);
  }
  if (brand.name !== "Range Path") names.push("Range Path");
  return names;
}

function rewriteBrandText(text, names) {
  let out = text;
  names.forEach((name) => {
    if (name && name !== brand.name) out = out.split(name).join(brand.name);
  });
  return out;
}

function rewriteBrandFiles() {
  const names = previousBrandNames();
  if (!names.length) return;
  function walk(dir) {
    fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      if (entry.name === "practice" || entry.name === "node_modules") return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        return;
      }
      if (!/\.(html|js|mjs|json|md|css)$/.test(entry.name)) return;
      if (full.endsWith(path.join("data", "brand.json")) || full.endsWith("build-pages.mjs") || full.endsWith(path.join("assets", "brand.js"))) return;
      const text = fs.readFileSync(full, "utf8");
      const next = rewriteBrandText(text, names);
      if (next !== text) fs.writeFileSync(full, next);
    });
  }
  walk(demoRoot);
}

function stampBrand(html) {
  let out = html.split(brand.name + " (a Range Road Tech product)").join(brand.name + " (" + brand.domain + "), a Range Road Tech product");
  const application = `<meta name="application-name" content="${esc(brand.name)}">`;
  if (out.includes('name="application-name"')) {
    out = out.replace(/<meta name="application-name" content="[^"]*">/, application);
  } else {
    out = out.replace("<head>", "<head>\n  " + application);
  }
  const siteName = `<meta property="og:site_name" content="${esc(brand.name)}">`;
  if (out.includes('property="og:site_name"')) {
    out = out.replace(/<meta property="og:site_name" content="[^"]*">/, siteName);
  } else {
    out = out.replace('<meta property="og:title"', siteName + "\n  " + '<meta property="og:title"');
  }
  return out;
}

function stampBrandFiles() {
  function walk(dir) {
    fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      if (entry.name === "practice" || entry.name === "node_modules") return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".html")) {
        const text = fs.readFileSync(full, "utf8");
        const next = stampBrand(text);
        if (next !== text) fs.writeFileSync(full, next);
      }
    });
  }
  walk(demoRoot);
}

function main() {
  rewriteBrandFiles();
  const seed = readJson(path.join(demoRoot, "data", "demo-store.json"));
  const reportFields = readJson(path.join(demoRoot, "data", "report-fields.json"));
  write(
    path.join(demoRoot, "assets", "brand.js"),
    "/* Generated by tools/build-pages.mjs from data/brand.json. Do not edit by hand. */\nwindow.COURSE_BRAND = " +
      JSON.stringify({ name: brand.name, domain: brand.domain }) +
      ";\n"
  );
  write(
    path.join(demoRoot, "assets", "report-fields.js"),
    "/* Generated by tools/build-pages.mjs. Do not edit by hand. */\nwindow.LEARNHERE_REPORT_FIELDS = " +
      JSON.stringify(reportFields) +
      ";\n"
  );
  write(
    path.join(demoRoot, "assets", "demo-seed.js"),
    "/* Generated by tools/build-pages.mjs. Do not edit by hand. */\nwindow.LEARNHERE_SEED = " +
      JSON.stringify(seed) +
      ";\n"
  );

  const registry = readJson(path.join(demoRoot, "data", "registry.json"));
  const passMark = typeof registry.passMark === "number" ? registry.passMark : 0.7;
  const courses = registry.courses.map((entry) => {
    const file = path.join(demoRoot, "data", "courses", entry.slug + ".json");
    if (!fs.existsSync(file)) throw new Error("Missing course file for " + entry.slug);
    const course = readJson(file);
    if (course.slug !== entry.slug) throw new Error("Slug mismatch in " + file);
    return { entry, course };
  });

  const catalogue = {
    passMark,
    courses: courses.map(({ entry, course }) => ({
      id: course.slug,
      title: course.title,
      shortTitle: entry.shortTitle || course.title,
      navLabel: entry.navLabel || entry.shortTitle || course.title,
      lessons: course.lessons.length,
      featured: entry.featured !== false && !entry.extra,
      extra: Boolean(entry.extra),
      shortGuide: Boolean(entry.shortGuide),
      certificateNote: course.certificateNote || "",
      // Optional per-course line printed on the certificate (only when the course JSON sets it).
      ...(course.certificatePrintNote ? { certificatePrintNote: course.certificatePrintNote } : {}),
      plan: coursePlan(course)
    }))
  };
  write(
    path.join(demoRoot, "assets", "catalogue.js"),
    "/* Generated by tools/build-pages.mjs. Do not edit by hand. */\nwindow.LEARNHERE = " +
      JSON.stringify(catalogue, null, 2) +
      ";\n"
  );

  const known = new Set(courses.map(({ course }) => course.slug));
  const coursesDir = path.join(demoRoot, "courses");
  fs.readdirSync(coursesDir, { withFileTypes: true }).forEach((entry) => {
    if (entry.isDirectory() && !known.has(entry.name)) {
      fs.rmSync(path.join(coursesDir, entry.name), { recursive: true, force: true });
    }
  });
  courses.forEach(({ entry, course }) => { course.shortGuide = Boolean(entry.shortGuide); });

  // Tutor guides: check the course data before anything is written, then build every course folder
  // in a temp staging folder. Live course folders are replaced only after all courses have built.
  courses.forEach(({ course }) => { if (course.tutorGuide !== undefined) validateTutorGuideData(course); });
  // Stage beside the demo folder so the staged folders are on the same file system as courses/.
  tutorStageRoot = fs.mkdtempSync(path.join(path.dirname(demoRoot), ".learnhere-build-"));
  try {
    for (const name of fs.readdirSync(demoRoot)) {
      if (name !== "courses") fs.symlinkSync(path.join(demoRoot, name), path.join(tutorStageRoot, name));
    }
    fs.mkdirSync(path.join(tutorStageRoot, "courses"), { recursive: true });
    if (fs.existsSync(path.join(coursesDir, "index.html"))) {
      fs.copyFileSync(path.join(coursesDir, "index.html"), path.join(tutorStageRoot, "courses", "index.html"));
    }
    courseOutRoot = tutorStageRoot;
    courses.forEach(({ entry, course }) => buildCoursePages(course, entry, passMark));
    courseOutRoot = demoRoot;
    // Every course built and every tutor guide passed: swap the staged course folders into place.
    courses.forEach(({ course }) => {
      const live = path.join(coursesDir, course.slug);
      const staged = path.join(tutorStageRoot, "courses", course.slug);
      // Copy to a sibling folder first, then swap with a .__backup rollback so the live folder is never deleted before rename succeeds.
      const incoming = live + ".__incoming";
      const backup = live + ".__backup";
      fs.rmSync(incoming, { recursive: true, force: true });
      fs.rmSync(backup, { recursive: true, force: true });
      try {
        copyTree(staged, incoming);
      } catch (err) {
        fs.rmSync(incoming, { recursive: true, force: true });
        throw err;
      }
      const hadLive = fs.existsSync(live);
      if (hadLive) fs.renameSync(live, backup);
      try {
        fs.renameSync(incoming, live);
      } catch (err) {
        if (hadLive && !fs.existsSync(live) && fs.existsSync(backup)) {
          fs.renameSync(backup, live);
        }
        throw err;
      }
      if (hadLive) fs.rmSync(backup, { recursive: true, force: true });
    });
  } finally {
    courseOutRoot = demoRoot;
    fs.rmSync(tutorStageRoot, { recursive: true, force: true });
    tutorStageRoot = null;
  }

  const featured = courses.filter(({ entry }) => entry.featured !== false && !entry.extra);
  const mainCourses = courses.filter(({ entry }) => !entry.extra && !entry.shortGuide);
  const extras = courses.filter(({ entry }) => entry.extra || entry.shortGuide);

  const homeFile = path.join(demoRoot, "index.html");
  let home = fs.readFileSync(homeFile, "utf8");
  home = replaceMarked(home, "home-courses", featured.map(({ course }) => homeCard(course)).join("\n"));
  if (!home.includes('src="assets/catalogue.js"')) {
    home = home.replace('<script src="assets/site.js"></script>', '<script src="assets/catalogue.js"></script>\n  <script src="assets/site.js"></script>');
  }
  home = ensureDataScripts(home, "assets/");
  fs.writeFileSync(homeFile, home);

  const catalogueFile = path.join(demoRoot, "courses", "index.html");
  let catalogueHtml = fs.readFileSync(catalogueFile, "utf8");
  catalogueHtml = replaceMarked(catalogueHtml, "catalogue", mainCourses.map(({ course }) => catalogueCard(course)).join("\n"));
  const extraHtml = extras.length
    ? `<h2 class="section" id="short-guides">Short guides</h2>
<p>Short guides take under an hour each: 5 short lessons with quizzes and a short final quiz. They are not full courses yet. Each one is due to be rebuilt to the full-course standard.</p>
<div class="cards cols-3">
${extras.map(({ course }) => catalogueCard(course)).join("\n")}
</div>`
    : "";
  catalogueHtml = replaceMarked(catalogueHtml, "catalogue-extra", extraHtml);
  if (!catalogueHtml.includes('src="../assets/catalogue.js"')) {
    catalogueHtml = catalogueHtml.replace(
      '<script src="../assets/site.js"></script>',
      '<script src="../assets/catalogue.js"></script>\n  <script src="../assets/site.js"></script>'
    );
  }
  catalogueHtml = ensureDataScripts(catalogueHtml, "../assets/");
  fs.writeFileSync(catalogueFile, catalogueHtml);

  const certFile = path.join(demoRoot, "certificate", "index.html");
  let cert = fs.readFileSync(certFile, "utf8");
  const links = courses
    .filter(({ entry }) => entry.featured !== false && !entry.extra)
    .map(
      ({ course }) =>
        `<li><a href="../courses/${esc(course.slug)}/final/">${esc(course.title)} final quiz</a></li>`
    )
    .join("\n");
  const options = courses
    .map(
      ({ course }) =>
        `<option value="${esc(course.slug)}" data-note="${esc(course.certificateNote || "")}">${esc(course.title)}</option>`
    )
    .join("\n");
  if (cert.includes("<!-- range-path:cert-links -->")) cert = replaceMarked(cert, "cert-links", links);
  if (cert.includes("<!-- range-path:cert-options -->")) cert = replaceMarked(cert, "cert-options", options);
  if (!cert.includes('src="../assets/catalogue.js"')) {
    cert = cert.replace(
      '<script src="../assets/site.js"></script>',
      '<script src="../assets/catalogue.js"></script>\n  <script src="../assets/site.js"></script>'
    );
  }
  cert = ensureDataScripts(cert, "../assets/");
  fs.writeFileSync(certFile, cert);

  ["admin", "pricing", "privacy", "walkthrough"].forEach((folder) => {
    const file = path.join(demoRoot, folder, "index.html");
    let html = fs.readFileSync(file, "utf8");
    if (!html.includes('src="../assets/catalogue.js"')) {
      html = html.replace(
        '<script src="../assets/site.js"></script>',
        '<script src="../assets/catalogue.js"></script>\n  <script src="../assets/site.js"></script>'
      );
    }
    html = ensureDataScripts(html, "../assets/");
    fs.writeFileSync(file, html);
  });

  stampBrandFiles();
  console.log("Built " + courses.length + " courses.");
}

main();
