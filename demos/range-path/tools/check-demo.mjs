#!/usr/bin/env node
/** Check the built LearnHere demo: links, quizzes, disclaimer, noindex. */
import fs from "fs";
import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import { findBankLeaks } from "./bank-guard.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DISCLAIMER =
  "This course is general information for adult learners in Canada. It is not legal, tax, financial, medical, driving-instruction, or immigration advice. Always check official pages on Canada.ca, Alberta.ca, or your council staff for your situation.";
const SHORT = "Demo. Sample data. Not accredited.";
const LIVE_SHORT = "LearnHere offers self-paced non-credit courses in Canada. Not accredited. Not legal, tax, financial, or medical advice.";
const errors = [];
// Hard fail: no exam bank or answer hashes may ship in any public file.
findBankLeaks(root, { skipSourceTools: true }).forEach((message) => errors.push(message));

function walk(dir, files = []) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    if (entry.name === "node_modules") return;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else files.push(full);
  });
  return files;
}

function rel(file) {
  return path.relative(root, file);
}

const htmlFiles = walk(root).filter((file) => file.endsWith(".html"));
const registry = JSON.parse(fs.readFileSync(path.join(root, "data", "registry.json"), "utf8"));

htmlFiles.forEach((file) => {
  const html = fs.readFileSync(file, "utf8");
  const name = rel(file);
  if (!html.includes('content="noindex, nofollow"') && !html.includes("content='noindex, nofollow'")) {
    errors.push(name + " is missing noindex");
  }
  if (/Adult Learning Subscription/i.test(html)) errors.push(name + " says Adult Learning Subscription");
  // The approved static-state line (assets/backend-config.js) is the only allowed "coming soon".
  if (/coming soon/i.test(html.replace(/open when your council enrols — coming soon/g, ""))) errors.push(name + " says coming soon");
  if (/Later, not in this demo/.test(html)) errors.push(name + " still has a Later label");
  if (new RegExp("ed" + "2go", "i").test(html)) errors.push(name + " mentions a forbidden competitor name");
  const longCount = html.split(DISCLAIMER).length - 1;
  const shortCount = (html.split(SHORT).length - 1) + (html.split(LIVE_SHORT).length - 1);
  const learning = name.startsWith("courses") || name.startsWith("certificate");
  if (learning) {
    if (longCount !== 1) errors.push(name + " has the learning disclaimer " + longCount + " times");
    if (shortCount) errors.push(name + " also has the short disclaimer");
  } else if (longCount + shortCount !== 1) {
    errors.push(name + " should have one disclaimer (long " + longCount + ", short " + shortCount + ")");
  }
  const hrefs = html.match(/href="([^"]+)"/g) || [];
  hrefs.forEach((raw) => {
    const href = raw.slice(6, -1);
    if (!href || href.startsWith("#") || href.startsWith("/c/") || href.startsWith("https://") || href.startsWith("http://") || href.startsWith("mailto:") || href.startsWith("tel:")) return;
    const clean = href.split("#")[0].split("?")[0];
    if (!clean) return;
    const target = path.normalize(path.join(path.dirname(file), clean));
    const asFile = target.endsWith(path.sep) || !path.extname(target) ? path.join(target, "index.html") : target;
    if (!asFile.startsWith(root)) {
      errors.push(name + " links outside the demo: " + href);
      return;
    }
    if (!fs.existsSync(asFile)) errors.push(name + " broken link " + href);
  });
});

registry.courses.forEach((entry) => {
  const file = path.join(root, "data", "courses", entry.slug + ".json");
  if (!fs.existsSync(file)) {
    errors.push("Missing data for " + entry.slug);
    return;
  }
  const course = JSON.parse(fs.readFileSync(file, "utf8"));
  // Courses built by course-kit ship hashed answers. Work out the letter so the same checks still run.
  const unhash = (question) => {
    if (!question.answerHash) return question;
    const hits = (question.choices || []).filter((choice) =>
      crypto.createHash("sha256").update(course.slug + "|" + question.id + "|" + String(choice.id).toUpperCase()).digest("hex").slice(0, 24) === question.answerHash
    );
    return Object.assign({}, question, { answer: hits.length === 1 ? hits[0].id : "?" });
  };
  (course.lessons || []).forEach((lesson) => { if (lesson.quiz) lesson.quiz = lesson.quiz.map(unhash); });
  if (!fs.existsSync(path.join(root, "courses", entry.slug, "index.html"))) {
    errors.push("Missing course page " + entry.slug);
  }
  course.lessons.forEach((lesson, index) => {
    const number = index + 1;
    const lessonPage = path.join(root, "courses", entry.slug, "lesson-" + number, "index.html");
    const quizPage = path.join(root, "courses", entry.slug, "lesson-" + number, "quiz", "index.html");
    if (!fs.existsSync(lessonPage)) errors.push(entry.slug + " missing lesson " + number);
    if (!fs.existsSync(quizPage)) errors.push(entry.slug + " missing quiz " + number);
    if (!lesson.quiz || !lesson.quiz.length) errors.push(entry.slug + " lesson " + number + " has no questions");
    (lesson.quiz || []).forEach((question, qIndex) => {
      const ids = (question.choices || []).map((choice) => choice.id);
      if (question.answer && ids.indexOf(question.answer) === -1) {
        errors.push(entry.slug + " lesson " + number + " Q" + (qIndex + 1) + " has a bad answer");
      }
      if (question.generated) {
        errors.push(entry.slug + " lesson " + number + " Q" + (qIndex + 1) + " was generated because the source had no quiz");
      }
    });
  });
  const finals = course.finalExam && course.finalExam.bank && course.finalExam.bank.length
    ? course.finalExam.bank.map(unhash)
    : course.finalExam && course.finalExam.questions && course.finalExam.questions.length
    ? course.finalExam.questions
    : course.finalQuiz && course.finalQuiz.questions
      ? course.finalQuiz.questions.map(unhash)
      : [];
  const isServerGraded = Boolean(course.finalExam && course.finalExam.serverGraded);
  if (!isServerGraded && finals.length < 1) errors.push(entry.slug + " has no final quiz");
  if (isServerGraded && finals.length > 0) errors.push(entry.slug + " leaks final exam questions in public JSON (B2 violation)");
  finals.forEach((question, index) => {
    const ids = question.choices.map((choice) => choice.id);
    if (ids.indexOf(question.answer) === -1) errors.push(entry.slug + " final Q" + (index + 1) + " has a bad answer");
  });
  const letters = finals.map((question) => question.answer).filter((answer) => /^[A-D]$/.test(answer || ""));
  if (letters.length >= 4) {
    const counts = {};
    letters.forEach((answer) => { counts[answer] = (counts[answer] || 0) + 1; });
    Object.keys(counts).forEach((answer) => {
      if (counts[answer] / letters.length > 0.4) {
        errors.push(entry.slug + " final puts " + counts[answer] + " of " + letters.length + " answers on " + answer);
      }
    });
  }
  (course.lessons || []).forEach((lesson, lessonIndex) => {
    const quiz = lesson.quiz || [];
    const quizLetters = quiz.map((question) => question.answer).filter((answer) => /^[A-D]$/.test(answer || ""));
    if (quizLetters.length >= 2) {
      const counts = {};
      quizLetters.forEach((answer) => { counts[answer] = (counts[answer] || 0) + 1; });
      const cap = Math.ceil(quizLetters.length / 4) + 1;
      Object.keys(counts).forEach((answer) => {
        if (counts[answer] > cap) {
          errors.push(entry.slug + " lesson " + (lessonIndex + 1) + " puts " + counts[answer] + " of " + quizLetters.length + " answers on " + answer);
        }
      });
    }
    (lesson.sections || []).forEach((section) => {
      (section.blocks || []).forEach((block) => {
        if (block.type !== "workedExample") return;
        const steps = block.steps || [];
        if (!steps.length) errors.push(entry.slug + " " + (block.title || block.id || "example") + " has no steps");
        if ((block.problem || "").trim() && (block.problem || "").trim() === (block.result || "").trim()) {
          errors.push(entry.slug + " " + (block.title || "example") + " repeats the problem as the result");
        }
      });
    });
  });
  const finalPage = path.join(root, "courses", entry.slug, "final", "index.html");
  if (!fs.existsSync(finalPage)) errors.push(entry.slug + " missing final page");
});

const home = fs.readFileSync(path.join(root, "index.html"), "utf8");
registry.courses.forEach((entry) => {
  const linked = home.includes("courses/" + entry.slug + "/");
  if (entry.extra && linked) errors.push("Home features extra course " + entry.slug);
  if (!entry.extra && entry.featured !== false && !linked) errors.push("Home is missing " + entry.slug);
  if (entry.featured === false && linked) errors.push("Home lists " + entry.slug + " outside the five featured courses");
});

if (!fs.existsSync(path.join(root, "assets", "catalogue.js"))) errors.push("Missing assets/catalogue.js");
if (!fs.existsSync(path.join(root, "assets", "data.js"))) errors.push("Missing assets/data.js");
if (!fs.existsSync(path.join(root, "data", "demo-store.json"))) errors.push("Missing data/demo-store.json");
if (!fs.existsSync(path.join(root, "data", "report-fields.json"))) errors.push("Missing data/report-fields.json");

walk(path.join(root, "assets"))
  .filter((file) => file.endsWith(".js") && path.basename(file) !== "data.js")
  .forEach((file) => {
    const source = fs.readFileSync(file, "utf8");
    if (source.includes("localStorage")) errors.push(path.relative(root, file) + " touches localStorage");
  });

// Download sizes in the course JSON must match the committed files (coursekit.py sync-bytes fixes it).
fs.readdirSync(path.join(root, "data", "courses")).filter((f) => f.endsWith(".json")).forEach((f) => {
  const walkJson = (node) => {
    if (Array.isArray(node)) return node.forEach(walkJson);
    if (!node || typeof node !== "object") return;
    if (typeof node.bytes === "number" && typeof node.href === "string" && node.href.includes("/practice/")) {
      const file = path.join(root, "practice", node.href.split("/practice/")[1]);
      const size = fs.existsSync(file) ? fs.statSync(file).size : -1;
      if (size !== node.bytes) errors.push(`data/courses/${f}: ${node.href} says ${node.bytes} bytes, file is ${size}`);
    }
    Object.values(node).forEach(walkJson);
  };
  walkJson(JSON.parse(fs.readFileSync(path.join(root, "data", "courses", f), "utf8")));
});

// Hours must agree everywhere: course page and certificate (course JSON) and the staff/funder sample store.
{
  const store = JSON.parse(fs.readFileSync(path.join(root, "data", "demo-store.json"), "utf8"));
  const seed = fs.readFileSync(path.join(root, "assets", "demo-seed.js"), "utf8");
  (store.courseAssignments || []).forEach((row) => {
    const file = path.join(root, "data", "courses", row.courseId + ".json");
    if (!fs.existsSync(file)) return;
    const course = JSON.parse(fs.readFileSync(file, "utf8"));
    const minutes = course.player && course.player.estimatedMinutes;
    if (typeof minutes !== "number") return;
    const shown = /About ([\d.]+) hours/.exec((course.player && course.player.hoursLabel) || "");
    const hours = shown ? Number(shown[1]) : Math.round((minutes / 60) * 10) / 10;
    if (row.statedCourseHours !== hours) errors.push(`demo-store.json ${row.courseId}: statedCourseHours ${row.statedCourseHours}, course page says ${hours} (run hours.py --sync-demo)`);
    if (/20.24 hours|about 16 hours/.test(row.statedHoursNote || "")) errors.push(`demo-store.json ${row.courseId}: stale hours note`);
  });
  if (/20.24 hours|"statedCourseHours":22\b/.test(seed)) errors.push("assets/demo-seed.js has stale hours (rebuild pages after hours.py --sync-demo)");
}

if (errors.length) {
  errors.forEach((error) => console.error(error));
  process.exit(1);
}
console.log("Checked " + htmlFiles.length + " pages and " + registry.courses.length + " courses.");
