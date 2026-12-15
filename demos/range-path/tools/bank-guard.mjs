/**
 * Exam-bank leak guard. The final-exam bank (questions plus answerHash) must live only in the
 * private folder and the server. answerHash is an unsalted SHA-256 of the letter, so a public
 * bank is a full answer key. Used by check-demo.mjs and publish-learnhere.mjs (both hard-fail).
 *
 *   node tools/bank-guard.mjs [dir]     scan a built site folder (default: the demo root)
 *
 * Returns messages that name the file and the course.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const PRIVATE_NAMES = new Set(["questions.md", "published-exam.json", "expected-answers.json", "exam-bank.json"]);
const TEXT = new Set([".html", ".js", ".mjs", ".json", ".txt", ".md"]);

function walk(dir, files = []) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    if (entry.name === "node_modules" || entry.name === ".git") return;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (entry.isFile()) files.push(full);
  });
  return files;
}

/** Messages for every public file that carries exam-bank data. [] means clean. */
export function findBankLeaks(root) {
  const errors = [];
  const rel = (file) => path.relative(root, file).split(path.sep).join("/");
  walk(root).forEach((file) => {
    const name = rel(file);
    if (name.startsWith("tools/")) return; // builder tooling is not published
    if (PRIVATE_NAMES.has(path.basename(file))) {
      errors.push("EXAM BANK LEAK: " + name + " is a private exam file and must not be public");
      return;
    }
    if (!TEXT.has(path.extname(file))) return;
    const text = fs.readFileSync(file, "utf8");
    const course = (/^courses\/([^/]+)\//.exec(name) || /^data\/courses\/([^/]+)\.json$/.exec(name) || [])[1] || "unknown course";
    if (name.endsWith(".html") && (/<script[^>]*id=["']exam-bank["']/.test(text) || /<form[^>]*data-exam-bank/.test(text))) {
      errors.push("EXAM BANK LEAK: " + name + " (course " + course + ") embeds the exam bank in the page (exam-bank script)");
    }
    if (name.startsWith("data/courses/") && name.endsWith(".json")) {
      let json;
      try { json = JSON.parse(text); } catch { errors.push(name + " is not valid JSON"); return; }
      const slug = json.slug || course;
      const fe = json.finalExam || {};
      if (Array.isArray(fe.bank) && fe.bank.length) {
        errors.push("EXAM BANK LEAK: " + name + " (course " + slug + ") has finalExam.bank with " + fe.bank.length + " questions and answer hashes. Build with the default (no --with-bank) or delete finalExam.bank, and set finalExam.serverGraded to true.");
      }
      if (Array.isArray(fe.questions) && fe.questions.length) {
        errors.push("EXAM BANK LEAK: " + name + " (course " + slug + ") has finalExam.questions with " + fe.questions.length + " items");
      }
      if (/"answerHash"/.test(JSON.stringify(fe))) {
        errors.push("EXAM BANK LEAK: " + name + " (course " + slug + ") has answerHash or answer data inside finalExam");
      }
    }
  });
  return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
  const errors = findBankLeaks(root);
  if (errors.length) { errors.forEach((e) => console.error(e)); process.exit(1); }
  console.log("No exam-bank data in " + root);
}
