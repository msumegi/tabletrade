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
  const put = (rel, contents) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof contents === "string" || Buffer.isBuffer(contents) ? contents : JSON.stringify(contents)); };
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

// Extra carriers and names (QA recheck d206a65c): encodings, gzip, 64-hex, escaped JSON, file names.
import zlib from "zlib";
const jsBank = "window.BANK=" + JSON.stringify([item("x1")]) + ";";
const utf16 = (str, bom = true) => Buffer.concat([bom ? Buffer.from([0xff, 0xfe]) : Buffer.alloc(0), Buffer.from(str, "utf16le")]);
const more = {
  "N3b UTF-16LE .js": ({ put }) => put("assets/e.js", utf16(jsBank)),
  "N3e UTF-16LE .html with id=exam-bank": ({ put }) => put("courses/" + slug + "/final/index.html", utf16("<script id=exam-bank type=application/json>[]</script>")),
  "N3c UTF-8 BOM .json bank": ({ put }) => put("data/b.json", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify({ bank: [item("x1")] }))])),
  "N4a gzipped .json.gz": ({ put }) => put("data/b.json.gz", zlib.gzipSync(JSON.stringify({ bank: [item("x1")] }))),
  "N4c gzipped course JSON with finalExam.bank": ({ put, course }) => { const c = JSON.parse(JSON.stringify(course)); c.finalExam.bank = [item("x1")]; put("data/courses/z.json.gz", zlib.gzipSync(JSON.stringify(c))); },
  "X1 64-hex hash plus markers in .js": ({ put }) => put("assets/e.js", jsBank.replace("0123456789abcdef01234567", "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")),
  "X11 .map with escaped JSON": ({ put }) => put("assets/e.js.map", JSON.stringify({ version: 3, sourcesContent: [jsBank] })),
  "X11b JSON-escaped (backslash-u 0022) quotes in a .js string": ({ put }) => put("assets/e.js", "var s='" + JSON.stringify([item("x1")]).replace(/"/g, "\\u0022") + "';"),
  "X2 exam_bank.json": ({ put }) => put("data/exam_bank.json", {}),
  "X3 answer-key.json": ({ put }) => put("data/answer-key.json", {}),
  "questions.md (1)": ({ put }) => put("questions (1).md", "x"),
  "exam-bank.json.gz by name": ({ put }) => put("exam-bank.json.gz", "x"),
  "answers.txt": ({ put }) => put("data/answers.txt", "Q12: B"),
  "Answer-Sheet.MD": ({ put }) => put("answer-sheet.MD", "Q12: B"),
  "solutions.csv": ({ put }) => put("data/solutions.csv", "12,B"),
  "key.json": ({ put }) => put("data/key.json", {}),
  "Answers (1).txt": ({ put }) => put("Answers (1).txt", "x"),
  "answers.txt.bak": ({ put }) => put("answers.txt.bak", "x"),
  "solutions copy.json": ({ put }) => put("solutions copy.json", {}),
};
for (const [label, mutate] of Object.entries(more)) {
  assert.ok(findBankLeaks(mini(mutate), NOPRIV).length > 0, label + " must fail the guard");
}
// Names that are not private files must not hard-fail on name alone.
for (const ok of ["questions.html", "exam-key.svg", "exam-banking.html", "questions-for-council.html", "answers.html", "key.svg", "solutions.html", "keynote.txt"]) {
  assert.deepStrictEqual(findBankLeaks(mini(({ put }) => put(ok, /\.svg$/.test(ok) ? '<svg xmlns="http://www.w3.org/2000/svg"></svg>' : "<!doctype html><title>x</title><p>fine</p>")), NOPRIV), [], ok + " must not fail on its name");
}

// Private cross-check. A bank question counts as leaked only with its answerHash or with at least two of its own choices.
{
  const priv = fs.mkdtempSync(path.join(os.tmpdir(), "bank-priv-"));
  fs.mkdirSync(path.join(priv, slug));
  const prompt = "Why does a full payment credit the receivable for the invoice total, not only the fee?";
  const choices = [{ id: "A", text: "Because the whole invoice is paid" }, { id: "B", text: "Because fees are never charged" }, { id: "C", text: "Because the bank says so" }, { id: "D", text: "Because it is rounded up" }];
  fs.writeFileSync(path.join(priv, slug, "exam-bank.json"), JSON.stringify({ slug, bank: [
    { id: "x62", prompt, choices, answerHash: "feedfacefeedfacefeedface" },
    { id: "x7", prompt: "Which app is it?", choices: [{ id: "A", text: "Alpha answer" }, { id: "B", text: "Beta answer" }], answerHash: "deadbeefdeadbeefdeadbeef" },
  ] }));
  const P = { privateDir: priv };
  const page = (body) => "<!doctype html><title>x</title><main>" + body + "</main>";
  const withPage = (body) => mini(({ put }) => put("courses/" + slug + "/lesson-13/index.html", page(body)));
  assert.deepStrictEqual(findBankLeaks(mini(() => {}), P), [], "clean mini site passes with the private folder present");
  assert.deepStrictEqual(findBankLeaks(demoRoot, { skipSourceTools: true, ...P }), [], "the real clean site passes with this sidecar present");
  // Self-check prose quoting the exam question (and even one sample answer) is legitimate.
  assert.deepStrictEqual(findBankLeaks(withPage('<p class="check-q">' + prompt + "</p><p>Sample answer: Because the whole invoice is paid.</p>"), P), [], "prompt in self-check prose must pass");
  assert.deepStrictEqual(findBankLeaks(withPage("<p>" + prompt + "</p>"), P), [], "prompt alone must pass");
  // Two of its choice texts elsewhere in a big course file (far from the prompt) are just course text.
  assert.deepStrictEqual(findBankLeaks(withPage("<p>" + prompt + "</p>" + "<p>filler text about invoices.</p>".repeat(200) + "<li>Because the whole invoice is paid</li><li>Because fees are never charged</li>"), P), [], "choices far from the prompt must pass");
  // The same prompt next to two of its choices is a dump of the item.
  assert.ok(findBankLeaks(withPage("<p>" + prompt + "</p><li>Because the whole invoice is paid</li><li>Because fees are never charged</li>"), P).length > 0, "prompt plus its choices must fail");
  // Tags, entities, case and spacing do not hide it.
  assert.ok(findBankLeaks(withPage("<p>WHY does a  full payment credit the <em>receivable</em> for the invoice total, not only the&nbsp;fee?</p><li>BECAUSE the whole invoice is paid</li><li>Because fees are never charged</li>"), P).length > 0, "tags, entities and case must not hide a dumped item");
  assert.ok(findBankLeaks(mini(({ put }) => put("assets/q.js", "var q='" + JSON.stringify({ p: prompt, c: ["Because the whole invoice is paid", "Because it is rounded up"] }).replace(/"/g, '\\"') + "';")), P).length > 0, "escaped JSON dump must fail");
  // A short prompt is covered when its choices come with it.
  assert.ok(findBankLeaks(withPage("<p>Which app is it?</p><li>Alpha answer</li><li>Beta answer</li>"), P).length > 0, "short prompt plus choices must fail");
  assert.deepStrictEqual(findBankLeaks(withPage("<p>Which app is it?</p>"), P), [], "short prompt alone must pass");
  // The answer hash alone is always a leak, whatever the key names and file type.
  assert.ok(findBankLeaks(mini(({ put }) => put("assets/z.js", "var q={zz:'feedfacefeedfacefeedface'}")), P).length > 0, "private hash in public output must fail");
  assert.ok(findBankLeaks(mini(({ put }) => put("data/z.txt", "FEEDFACEFEEDFACEFEEDFACE")), P).length > 0, "private hash (upper case) must fail");
}

console.log("bank-guard tests passed: clean site passes, " + (Object.keys(variants).length + Object.keys(more).length + 1) + " leak variants fail the guard; self-check prose passes; the private cross-check passes and fails where it should");
