#!/usr/bin/env node
/**
 * Regression tests for tools/bank-guard.mjs. The clean site must pass, and every hand-made leak
 * variant (QA V1-V18, the exam-key page, a "(1)" copy, and the private-hash cross-check) must fail.
 * test.mjs runs this file.
 */
import assert from "assert";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { findBankLeaks } from "./bank-guard.mjs";

const demoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NOPRIV = { privateDir: "/nonexistent-private-dir" };

// 1. The real site is clean (source tree and, when there is no private folder, without the sidecar check).
assert.deepStrictEqual(findBankLeaks(demoRoot, { skipSourceTools: true, ...NOPRIV }), [], "clean demo must pass the guard");

// 2. Mini-site with one real course JSON, then leak variants.
const slug = "google-workspace-canada";
const courseJson = JSON.parse(fs.readFileSync(path.join(demoRoot, "data", "courses", slug + ".json"), "utf8"));
const item = (id) => ({
  id, lesson: 1, prompt: "Which Google app is best for writing a letter that several people edit together?",
  choices: [{ id: "A", text: "Docs" }, { id: "B", text: "Sheets" }], answerHash: "0123456789abcdef01234567",
  topic: "Lesson 1: The Google apps", review: "../lesson-1/#section-a",
});

function mini(mutate) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bank-guard-"));
  const put = (rel, contents) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof contents === "string" ? contents : JSON.stringify(contents)); };
  const course = JSON.parse(JSON.stringify(courseJson));
  mutate({ course, put, dir });
  put("data/courses/" + slug + ".json", course);
  put("index.html", "<!doctype html><title>x</title><p>clean</p>");
  return dir;
}
const bankPage = (attrs) => "<!doctype html><script type=\"application/json\" " + attrs + ">" + JSON.stringify([item("x1")]) + "</script>";

assert.deepStrictEqual(findBankLeaks(mini(() => {}), NOPRIV), [], "mini clean site must pass");

const variants = {
  "V1 finalExam.examBank": ({ course }) => { course.finalExam.examBank = [item("x1")]; },
  "V2 top-level bank": ({ course }) => { course.bank = [item("x1")]; },
  "V3 nested extras.exam.bank": ({ course }) => { course.extras = { exam: { bank: [item("x1")] } }; },
  "V4 bank items in lessons[0].quiz": ({ course }) => { course.lessons[0].quiz.push(item("x1")); },
  "V5 finalExam.bank as a map": ({ course }) => { course.finalExam.bank = { x1: item("x1") }; },
  "V6 finalExam.items with renamed hash": ({ course }) => { const q = item("x1"); q.h = q.answerHash; delete q.answerHash; course.finalExam.items = [q]; },
  "V7 window.BANK in a .js file": ({ put }) => put("assets/exam-data.js", "window.BANK=" + JSON.stringify([item("x1")]) + ";"),
  "V8 JSON outside data/courses": ({ put }) => put("data/exam/gws.json", { gws: [item("x1")] }),
  "V9 id=exam-key with plaintext answers": ({ put }) => put("courses/" + slug + "/final/index.html", "<script type=\"application/json\" id=\"exam-key\">" + JSON.stringify([{ id: "x1", answer: "A" }]) + "</script>"),
  "V10 unquoted id=exam-bank": ({ put }) => put("courses/" + slug + "/final/index.html", bankPage("id=exam-bank").replace('type="application/json"', "type=application/json")),
  "V11 quoted id=exam-bank": ({ put }) => put("courses/" + slug + "/final/index.html", bankPage('id="exam-bank"')),
  "V12 form data-exam-bank (reordered)": ({ put }) => put("courses/" + slug + "/final/index.html", "<form data-course=\"x\" data-exam-bank data-exam></form>"),
  "V13 questions.md": ({ put }) => put("questions.md", "## Lesson 1 exam\n1. Q"),
  "V14 exam-bank.JSON (case)": ({ put }) => put("data/exam-bank.JSON", { bank: [] }),
  "V15 questions.md.bak": ({ put }) => put("questions.md.bak", "## Lesson 1 exam"),
  "V16 bank in an svg comment": ({ put }) => put("media/x.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"><!-- " + JSON.stringify([item("x1")]) + " --></svg>"),
  "V17 ids plus hashes in a csv": ({ put }) => put("data/bank.csv", "id,hash\nx1,0123456789abcdef01234567\nx2,89abcdef0123456789abcdef\n"),
  "V19 exam-bank (1).json copy": ({ put }) => put("data/exam-bank (1).json", {}),
  "V20 published-exam.json": ({ put }) => put("data/published-exam.json", {}),
};
for (const [label, mutate] of Object.entries(variants)) {
  const errors = findBankLeaks(mini(mutate), NOPRIV);
  assert.ok(errors.length > 0, label + " must fail the guard");
}

// V18: tools/ inside a published folder (scanned as a published dest) must fail; the source tools/ is skipped.
{
  const dir = mini(({ put }) => put("tools/bank-dump.json", { bank: [item("x1")] }));
  assert.ok(findBankLeaks(dir, { ...NOPRIV, skipSourceTools: false }).length > 0, "V18 tools/ in the published folder must fail");
  assert.deepStrictEqual(findBankLeaks(dir, { ...NOPRIV, skipSourceTools: true }), [], "the source tools/ folder is skipped");
}

// Private cross-check: a bank hash or a long bank prompt in public output fails, whatever the key names.
{
  const priv = fs.mkdtempSync(path.join(os.tmpdir(), "bank-priv-"));
  fs.mkdirSync(path.join(priv, slug));
  fs.writeFileSync(path.join(priv, slug, "exam-bank.json"), JSON.stringify({ slug, bank: [{ id: "x1", prompt: "A long private exam question that no public page should ever contain.", answerHash: "feedfacefeedfacefeedface" }] }));
  assert.deepStrictEqual(findBankLeaks(mini(() => {}), { privateDir: priv }), [], "mini clean site passes with the private folder present");
  assert.ok(findBankLeaks(mini(({ put }) => put("assets/z.js", "var q={zz:'feedfacefeedfacefeedface'}")), { privateDir: priv }).length > 0, "private hash in public output must fail");
  assert.ok(findBankLeaks(mini(({ put }) => put("media/z.svg", "<svg><text>A long private exam question that no public page should ever contain.</text></svg>")), { privateDir: priv }).length > 0, "private question text in public output must fail");
}

console.log("bank-guard tests passed: clean site passes, " + (Object.keys(variants).length + 1) + " leak variants and the private cross-check fail the guard");
