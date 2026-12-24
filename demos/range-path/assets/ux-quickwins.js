/* LearnHere UX quick wins (2026-12-23).
   Catalogue search and topic chips, the new-visitor progress line, lesson auto-mark-as-read,
   phone drawing close-ups, and a local-only lesson-end / course progress summary with a printable sheet.
   Everything stays on this device. No data is sent anywhere. Progress is read through the site's
   existing store (window.LearnHereData), the same one site.js uses. */
(function () {
  "use strict";

  function view() {
    var api = window.LearnHereData || window.RangePathData;
    try { return api && api.getLearnerView ? api.getLearnerView() : null; } catch (e) { return null; }
  }
  function plan() {
    var el = document.getElementById("learnhere-plan");
    if (el) { try { return JSON.parse(el.textContent); } catch (e) { return null; } }
    return null;
  }
  function catalogueList() {
    return window.LEARNHERE && window.LEARNHERE.courses ? window.LEARNHERE.courses : [];
  }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function isStatic() { return window.LH_BACKEND !== "server"; }

  /* ---------- Catalogue ---------- */
  function setupCatalogue() {
    var tools = document.getElementById("catalog-tools");
    if (!tools) return;
    tools.hidden = false;
    var search = document.getElementById("catalog-search");
    var chips = Array.prototype.slice.call(tools.querySelectorAll(".chip"));
    var cards = Array.prototype.slice.call(document.querySelectorAll(".catalog-card"));
    var count = document.getElementById("catalog-count");
    var extraHeading = document.getElementById("short-guides");
    var current = "all";
    var text = cards.map(function (card) { return (card.textContent || "").toLowerCase().replace(/\s+/g, " "); });

    function apply() {
      var q = (search.value || "").trim().toLowerCase();
      var words = q ? q.split(/\s+/) : [];
      var shown = 0;
      cards.forEach(function (card, i) {
        var okCat = current === "all" || card.getAttribute("data-category") === current;
        var okText = words.every(function (w) { return text[i].indexOf(w) !== -1; });
        var show = okCat && okText;
        card.hidden = !show;
        if (show) shown += 1;
      });
      if (extraHeading) {
        var grid = extraHeading.nextElementSibling;
        while (grid && !grid.classList.contains("cards")) grid = grid.nextElementSibling;
        var anyExtra = grid && Array.prototype.some.call(grid.querySelectorAll(".catalog-card"), function (c) { return !c.hidden; });
        extraHeading.classList.toggle("catalog-group-hidden", !anyExtra);
        var intro = extraHeading.nextElementSibling;
        if (intro && intro !== grid) intro.classList.toggle("catalog-group-hidden", !anyExtra);
        if (grid) grid.classList.toggle("catalog-group-hidden", !anyExtra);
      }
      if (count) {
        count.textContent = shown === cards.length
          ? "Showing all " + cards.length + " courses."
          : shown === 0
            ? "No courses match. Try another word, or choose All."
            : "Showing " + shown + " of " + cards.length + " courses.";
      }
    }
    chips.forEach(function (chip) {
      chip.addEventListener("click", function () {
        current = chip.getAttribute("data-filter") || "all";
        chips.forEach(function (c) { c.setAttribute("aria-pressed", c === chip ? "true" : "false"); });
        apply();
      });
    });
    search.addEventListener("input", apply);
    search.addEventListener("keydown", function (e) { if (e.key === "Escape") { search.value = ""; apply(); } });
    apply();

    // Name field: never show the built-in demo name to a new visitor.
    var nameField = document.getElementById("learner-name-courses");
    if (nameField) {
      var api = window.LearnHereData || window.RangePathData;
      var user = null;
      try { user = api && api.getSessionUser ? api.getSessionUser() : null; } catch (e) { user = null; }
      var demoDefault = !user || user.id === "user-demo-learner";
      if (demoDefault && /^sample learner$/i.test((nameField.value || "").trim())) nameField.value = "";
      if (!nameField.getAttribute("placeholder")) nameField.setAttribute("placeholder", "Your name (optional)");
    }
  }

  // New visitors: show a friendly start line instead of "0% of the catalogue finished".
  function softenCatalogueSummary() {
    var summary = document.getElementById("continue-summary");
    if (!summary) return;
    var list = catalogueList();
    var v = view();
    var anyProgress = false;
    if (v && v.courses) {
      Object.keys(v.courses).forEach(function (id) {
        var c = v.courses[id] || {};
        if (c.final) anyProgress = true;
        Object.keys(c.lessons || {}).forEach(function (n) {
          var row = c.lessons[n] || {};
          if (row.done || row.assignment || (row.sections && Object.keys(row.sections).length)) anyProgress = true;
        });
      });
    }
    if (!anyProgress) {
      var lessons = list.reduce(function (a, c) { return a + (c.lessons || 0); }, 0);
      summary.textContent = (list.length || 31) + " courses · Start anywhere. Your progress is saved on this device.";
      summary.setAttribute("data-lessons", String(lessons));
      var hub = document.getElementById("continue-all");
      if (hub && /^Continue:/.test(hub.textContent)) hub.textContent = hub.textContent.replace(/^Continue:/, "Start:");
    }
  }

  /* ---------- Course syllabus ---------- */
  function setupSyllabus() {
    var list = document.querySelector("ol.lesson-list");
    if (!list) return;
    var items = Array.prototype.slice.call(list.querySelectorAll("details.lesson-sections"));
    if (items.length > 1) {
      var bar = el("p", "syllabus-tools no-print");
      var btn = el("button", "btn btn-secondary", "Show all lesson sections");
      btn.type = "button";
      btn.setAttribute("aria-expanded", "false");
      btn.addEventListener("click", function () {
        var open = btn.getAttribute("aria-expanded") !== "true";
        items.forEach(function (d) { d.open = open; });
        btn.setAttribute("aria-expanded", open ? "true" : "false");
        btn.textContent = open ? "Hide all lesson sections" : "Show all lesson sections";
      });
      bar.appendChild(btn);
      var heading = list.previousElementSibling;
      if (heading && heading.tagName === "H2") heading.insertAdjacentElement("afterend", bar);
      else list.parentNode.insertBefore(bar, list);
    }
    // Open the lesson that holds the #hash target, if any.
    if (location.hash) {
      var target = document.getElementById(location.hash.slice(1));
      var d = target && target.closest ? target.closest("details") : null;
      if (d) d.open = true;
    }
    setupCourseProgress();
  }

  function lessonRows(courseId, p, v) {
    var course = v && v.courses ? v.courses[courseId] || {} : {};
    var lessons = course.lessons || {};
    var meta = null;
    catalogueList().forEach(function (c) { if (c.id === courseId) meta = c; });
    var planLessons = (p && p.lessons) || (meta && meta.plan && meta.plan.lessons) || [];
    return planLessons.map(function (item) {
      var row = lessons[item.n] || lessons[String(item.n)] || {};
      var sections = item.sections || [];
      var read = 0;
      sections.forEach(function (s) { if (row.sections && row.sections[s.id]) read += 1; });
      return {
        n: item.n,
        title: item.title,
        sections: sections.length,
        read: read,
        quizDone: Boolean(row.done),
        quizScore: row.done && row.total ? row.correct + " of " + row.total + " (" + row.percent + "%)" : "",
        assignment: Boolean(row.assignment),
        hasAssignment: Boolean(item.assignment)
      };
    });
  }

  function buildSheet(courseTitle, rows) {
    var sheet = el("section", "lh-print-sheet");
    sheet.appendChild(el("p", "cheat-print-kicker", "LearnHere · Progress on this device"));
    sheet.appendChild(el("h1", "", courseTitle));
    sheet.appendChild(el("p", "", "Printed " + new Date().toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric" }) + ". This is a personal progress sheet saved on this device. It is not a certificate."));
    var table = el("table", "lh-lesson-table");
    var thead = el("thead");
    var hr = el("tr");
    ["Lesson", "Sections read", "Lesson quiz", "Practice task"].forEach(function (h) { var th = el("th", "", h); th.scope = "col"; hr.appendChild(th); });
    thead.appendChild(hr);
    table.appendChild(thead);
    var tb = el("tbody");
    rows.forEach(function (r) {
      var tr = el("tr");
      tr.appendChild(el("td", "", "Lesson " + r.n + " — " + r.title));
      tr.appendChild(el("td", "", r.sections ? r.read + " of " + r.sections : "—"));
      tr.appendChild(el("td", "", r.quizDone ? "Done" + (r.quizScore ? ", " + r.quizScore : "") : "Not done"));
      tr.appendChild(el("td", "", r.hasAssignment ? (r.assignment ? "Done" : "Not done") : "—"));
      tb.appendChild(tr);
    });
    table.appendChild(tb);
    sheet.appendChild(table);
    sheet.appendChild(el("p", "", "The official graded final exam and certificate unlock with the full launch."));
    sheet.appendChild(el("p", "", "LearnHere · learnhere.ca · A product of Range Road Technologies."));
    return sheet;
  }

  function printSheet(sheet) {
    var old = document.querySelector("body > .lh-print-sheet");
    if (old) old.remove();
    document.body.appendChild(sheet);
    document.body.classList.add("lh-printing-progress");
    var done = function () { document.body.classList.remove("lh-printing-progress"); window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done);
    window.print();
    setTimeout(done, 1000);
  }

  function courseTitleText() {
    var h1 = document.querySelector("main h1");
    return h1 ? h1.textContent.trim() : "Course";
  }

  function setupCourseProgress() {
    var body = document.body;
    var courseId = body.getAttribute("data-course-gate");
    var list = document.querySelector("ol.lesson-list");
    if (!courseId || !list || document.querySelector(".lh-course-progress")) return;
    var p = plan();
    var rows = lessonRows(courseId, p, view());
    if (!rows.length) return;
    var quizzes = rows.filter(function (r) { return r.quizDone; }).length;
    var box = el("section", "lh-course-progress no-print");
    box.setAttribute("aria-labelledby", "lh-course-progress-title");
    box.appendChild(el("h2", "", "Your progress in this course")).id = "lh-course-progress-title";
    box.appendChild(el("p", "", "Lesson quizzes done: " + quizzes + " of " + rows.length + "."));
    var details = el("details", "lh-course-progress-details");
    details.appendChild(el("summary", "", "See each lesson"));
    var table = el("table", "lh-lesson-table");
    var tb = el("tbody");
    rows.forEach(function (r) {
      var tr = el("tr");
      tr.appendChild(el("td", "", "Lesson " + r.n + " — " + r.title));
      var bits = [];
      if (r.sections) bits.push(r.read + " of " + r.sections + " sections read");
      bits.push(r.quizDone ? "quiz done" + (r.quizScore ? " (" + r.quizScore + ")" : "") : "quiz not done");
      tr.appendChild(el("td", "", bits.join(" · ")));
      tb.appendChild(tr);
    });
    table.appendChild(tb);
    details.appendChild(table);
    box.appendChild(details);
    var actions = el("p", "actions");
    var print = el("button", "btn btn-secondary", "Print my progress sheet");
    print.type = "button";
    print.addEventListener("click", function () { printSheet(buildSheet(courseTitleText(), lessonRows(courseId, p, view()))); });
    actions.appendChild(print);
    box.appendChild(actions);
    box.appendChild(el("p", "lh-progress-note", "Saved on this device only. Nothing is sent anywhere. The official graded final exam and certificate unlock with the full launch."));
    list.insertAdjacentElement("afterend", box);
  }

  /* ---------- Lesson pages ---------- */
  function lessonMatch() {
    return location.pathname.match(/\/courses\/([a-z0-9-]+)\/lesson-(\d+)\/?$/i);
  }

  function setupLessonNav() {
    var m = lessonMatch();
    if (!m) return;
    var sections = Array.prototype.slice.call(document.querySelectorAll(".lesson-section"));
    if (!sections.length) return;
    var courseId = m[1];
    var lessonNumber = m[2];

    function markButton(section) {
      return section.querySelector(".section-mark");
    }
    function markRead(section) {
      var btn = markButton(section);
      if (!btn) return;
      var status = section.querySelector("[data-section-status]");
      if (status && status.textContent.trim() === "Read") return;
      btn.click(); // uses the existing save logic in site.js (and account sync in server mode)
    }

    // Scrolling past a section marks it as read.
    var passed = [];
    function checkScroll() {
      sections.forEach(function (section, i) {
        if (passed[i]) return;
        var r = section.getBoundingClientRect();
        var atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
        if (window.scrollY > 0 && (r.bottom < 80 || (atBottom && r.top < window.innerHeight))) { passed[i] = true; markRead(section); }
      });
    }
    function refreshReadLine() {
      var line = document.querySelector(".lh-read-line");
      if (!line) return;
      var readCount = sections.filter(function (s) { var st = s.querySelector("[data-section-status]"); return st && st.textContent.trim() === "Read"; }).length;
      line.textContent = "Sections read: " + readCount + " of " + sections.length + ".";
    }
    var ticking = false;
    window.addEventListener("scroll", function () {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(function () { ticking = false; checkScroll(); refreshReadLine(); });
    }, { passive: true });

    // Clicking Next marks the section as read (the Next link already carries data-read-section).
    // Make sure keyboard and script activation behave the same.
    sections.forEach(function (section) {
      section.querySelectorAll('a[href^="#section-"]').forEach(function (a) {
        if (/^Next/.test(a.textContent.trim())) a.addEventListener("click", function () { markRead(section); setTimeout(refreshReadLine, 50); });
      });
    });

    // Lesson-end moment, placed before "Take the quiz".
    var quizLink = document.querySelector('main .actions a[href="quiz/"]');
    if (quizLink && !document.querySelector(".lh-lesson-end")) {
      var v = view();
      var course = v && v.courses ? v.courses[courseId] || {} : {};
      var row = (course.lessons || {})[lessonNumber] || {};
      var box = el("section", "lh-lesson-end no-print");
      box.setAttribute("aria-labelledby", "lh-lesson-end-title");
      var h = el("h2", "", row.done ? "Lesson " + lessonNumber + " quiz done" : "End of lesson " + lessonNumber);
      h.id = "lh-lesson-end-title";
      box.appendChild(h);
      if (row.done && row.total) box.appendChild(el("p", "", "Your lesson quiz score: " + row.correct + " of " + row.total + " (" + row.percent + "%)."));
      else box.appendChild(el("p", "", "Nice work. Take the short quiz to check what you learned."));
      var readCount = sections.filter(function (s) { var st = s.querySelector("[data-section-status]"); return st && st.textContent.trim() === "Read"; }).length;
      var readLine = el("p", "lh-read-line", "Sections read: " + readCount + " of " + sections.length + ".");
      box.appendChild(readLine);
      var actions = el("p", "actions");
      var take = el("a", "btn", row.done ? "Try the lesson quiz again" : "Take the lesson quiz");
      take.href = "quiz/";
      actions.appendChild(take);
      var n = Number(lessonNumber);
      var total = catalogueList().filter(function (c) { return c.id === courseId; }).map(function (c) { return c.lessons; })[0] || 0;
      if (total && n < total) {
        var next = el("a", "btn" + (row.done ? "" : " btn-secondary"), "Next lesson: Lesson " + (n + 1));
        next.href = "../lesson-" + (n + 1) + "/";
        actions.appendChild(next);
      } else if (total) {
        var back = el("a", "btn btn-secondary", "Back to the course overview");
        back.href = "../";
        actions.appendChild(back);
      }
      box.appendChild(actions);
      box.appendChild(el("p", "lh-progress-note", "Your progress is saved on this device only."));
      var holder = quizLink.parentNode;
      holder.parentNode.insertBefore(box, holder);
      // The end box already has the quiz and next-lesson buttons, so hide the repeated pair below it.
      if (holder.classList.contains("actions")) holder.classList.add("lh-dup-actions");
    }
  }

  /* ---------- Lesson quiz result: completion moment ---------- */
  function setupQuizEnd() {
    var m = location.pathname.match(/\/courses\/([a-z0-9-]+)\/lesson-(\d+)\/quiz\/?$/i);
    var form = document.querySelector("[data-quiz]");
    if (!m || !form || form.getAttribute("data-part") !== "lesson") return;
    var live = form.querySelector(".quiz-result");
    if (!live) return;
    var courseId = m[1];
    var n = Number(m[2]);
    function enhance() {
      if (!live.querySelector("h2") || live.querySelector(".lh-quiz-extra")) return;
      var extra = el("div", "lh-quiz-extra");
      var total = catalogueList().filter(function (c) { return c.id === courseId; }).map(function (c) { return c.lessons; })[0] || 0;
      var v = view();
      var course = v && v.courses ? v.courses[courseId] || {} : {};
      var doneCount = Object.keys(course.lessons || {}).filter(function (k) { return course.lessons[k] && course.lessons[k].done; }).length;
      if (total) extra.appendChild(el("p", "lh-course-line", "Course progress: " + doneCount + " of " + total + " lesson quizzes done."));
      var actions = el("p", "actions");
      // The result already shows its own "Go to lesson N" button; do not repeat it.
      var existingNext = Array.prototype.some.call(live.querySelectorAll("a"), function (a) {
        return !extra.contains(a) && /lesson\s*\d+/i.test(a.textContent) && /^(go to|next)/i.test(a.textContent.trim());
      });
      if (total && n < total && existingNext) {
        // keep the existing button only
      } else if (total && n < total) {
        var next = el("a", "btn", "Next lesson: Lesson " + (n + 1));
        next.href = "../../lesson-" + (n + 1) + "/";
        actions.appendChild(next);
      } else {
        var overview = el("a", "btn", "Back to the course overview");
        overview.href = "../../";
        actions.appendChild(overview);
      }
      var print = el("button", "btn btn-secondary", "Print my progress sheet");
      print.type = "button";
      print.addEventListener("click", function () {
        var title = "";
        var crumb = document.querySelector(".crumbs a[href='../../']");
        title = crumb ? crumb.textContent.trim() : "Course";
        var meta = null;
        catalogueList().forEach(function (c) { if (c.id === courseId) meta = c; });
        printSheet(buildSheet(title, lessonRows(courseId, meta && meta.plan, view())));
      });
      actions.appendChild(print);
      extra.appendChild(actions);
      extra.appendChild(el("p", "lh-progress-note", "Saved on this device only. Nothing is sent anywhere. The official graded final exam and certificate unlock with the full launch."));
      live.appendChild(extra);
    }
    new MutationObserver(enhance).observe(live, { childList: true });
  }

  /* ---------- Phone drawings: stacked close-ups where real crops exist ---------- */
  function setupPhoneFigures() {
    var gate = document.body.getAttribute("data-course-gate") || "";
    if (gate !== "caec-prep-support" && gate !== "everyday-english-daily-life-canada") return;
    var phone = window.matchMedia("(max-width: 640px)");
    if (!phone.matches) return;
    var figs = Array.prototype.slice.call(document.querySelectorAll("figure.block-figure"));
    function viewBoxWidth(svgText) {
      var m = svgText.match(/viewBox="\s*[\d.\-]+[\s,]+[\d.\-]+[\s,]+([\d.\-]+)/);
      return m ? parseFloat(m[1]) : 0;
    }
    function get(url) { return fetch(url).then(function (r) { return r.ok ? r.text() : ""; }).catch(function () { return ""; }); }
    figs.forEach(function (fig) {
      var pan = fig.querySelector(".figure-scroll--pan");
      var img = pan && pan.querySelector("img");
      if (!img) return;
      var src = img.getAttribute("src") || "";
      if (!/\.svg$/i.test(src)) return;
      var base = src.replace(/\.svg$/i, "");
      Promise.all([get(src), get(base + "-part1.svg"), get(base + "-part2.svg")]).then(function (t) {
        if (!t[0] || !t[1] || !t[2]) return;
        var full = viewBoxWidth(t[0]);
        var w1 = viewBoxWidth(t[1]);
        var w2 = viewBoxWidth(t[2]);
        // Only stack when both parts are real crops (clearly narrower than the full drawing).
        if (!full || !w1 || !w2 || w1 > full * 0.7 || w2 > full * 0.7) return;
        var wrap = el("div", "figure-phone-parts");
        [base + "-part1.svg", base + "-part2.svg"].forEach(function (u, i) {
          var im = document.createElement("img");
          im.src = u;
          im.alt = "";
          im.loading = "lazy";
          im.decoding = "async";
          wrap.appendChild(im);
        });
        wrap.setAttribute("aria-hidden", "true"); // the full drawing's alt text and caption stay available
        pan.insertAdjacentElement("afterend", wrap);
        fig.classList.add("figure-split-phone");
      });
    });
  }

  function start() {
    setupCatalogue();
    softenCatalogueSummary();
    setupSyllabus();
    setupLessonNav();
    setupQuizEnd();
    // Phone drawing split left off: the existing "-part1/-part2" crops start at y=80 and cut off
    // each drawing's title (checked on CAEC L1 and Everyday English L1 at 360px), so the original
    // sideways scroller with "Open a larger copy to zoom" stays.
    setTimeout(function () { var l = document.querySelector(".lh-read-line"); if (l) { var secs = document.querySelectorAll(".lesson-section"); var n = 0; secs.forEach(function (s) { var st = s.querySelector("[data-section-status]"); if (st && st.textContent.trim() === "Read") n += 1; }); l.textContent = "Sections read: " + n + " of " + secs.length + "."; } }, 300);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
