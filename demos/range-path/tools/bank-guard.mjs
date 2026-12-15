/**
 * Exam-bank leak guard. The final-exam bank (questions plus answerHash) must live only in the
 * private folder and the server. answerHash is an unsalted SHA-256 of the letter, so a public
 * bank is a full answer key. Used by check-demo.mjs and publish-learnhere.mjs (both hard-fail).
 *
 *   node tools/bank-guard.mjs [dir]     scan a built site folder (default: the demo root)
 *
 * What it looks at (every file, not just data/courses):
 *  1. Private-looking file names (questions, published-exam, expected-answers, exam-bank), any case,
 *     with any suffix (.bak, " (1)", .JSON ...).
 *  2. Any JSON (a .json file or a JSON script tag) with an object that has a hash-like field
 *     (24 or 64 hex) plus bank markers: a lesson, topic or review key, or an id like x1.
 *     Public quiz items ({id: "l1-q1", answerHash, choices, prompt, sealed}) have no such marker.
 *  3. The same hash-plus-marker pattern in any other text (js, svg, xml, csv, html, ...).
 *  4. finalExam.bank, finalExam.questions or answerHash inside finalExam in course JSON.
 *  5. HTML that embeds id=exam-bank or id=exam-key (any quoting) or data-exam-bank.
 *  6. When the private folder is there: any private exam-bank.json answer hash, or any bank
 *     question text over 40 characters, found in public output.
 *  7. A tools/ folder inside the published folder.
 * Returns messages that name the file and the course. [] means clean.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const PRIVATE_STEM = /^(questions|published-exam|expected-answers|exam-bank|exam-key)(?![a-z0-9])/i;
const BINARY = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".xlsx", ".docx", ".pptx", ".pdf", ".zip", ".woff", ".woff2", ".ttf", ".otf", ".mp3", ".mp4", ".webm", ".apk"]);
const HASH = /^(?:[0-9a-f]{24}|[0-9a-f]{64})$/i;
const HASH_TOKEN = /(?<![0-9a-zA-Z])[0-9a-f]{24}(?![0-9a-zA-Z])/gi;
const WINDOW_MARKER = /["']?(?:lesson|topic|review)["']?\s*:|(?<![0-9a-zA-Z_-])["']?x\d{1,3}["']?\s*[,:=]/i;
const DEFAULT_PRIVATE = process.env.LEARNHERE_PRIVATE || "/workspace/handoffs/learnhere-private";

function walk(dir, files = []) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    if (entry.name === "node_modules" || entry.name === ".git") return;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (entry.isFile()) files.push(full);
  });
  return files;
}

function loadPrivateBanks(privateDir) {
  const hashes = new Map();
  const prompts = [];
  if (!privateDir || !fs.existsSync(privateDir)) return { hashes, prompts, count: 0 };
  let count = 0;
  fs.readdirSync(privateDir, { withFileTypes: true }).forEach((entry) => {
    if (!entry.isDirectory()) return;
    const file = path.join(privateDir, entry.name, "exam-bank.json");
    if (!fs.existsSync(file)) return;
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      count += 1;
      (data.bank || []).forEach((q) => {
        if (q.answerHash) hashes.set(String(q.answerHash).toLowerCase(), entry.name);
        if (typeof q.prompt === "string" && q.prompt.length > 40) prompts.push([q.prompt, entry.name]);
      });
    } catch { /* an unreadable private file is not a public leak */ }
  });
  return { hashes, prompts, count };
}

function isBankObject(obj) {
  const values = Object.values(obj);
  const hasHash = values.some((v) => typeof v === "string" && HASH.test(v));
  if (!hasHash) return false;
  const marker = ["lesson", "topic", "review"].some((k) => k in obj) || (typeof obj.id === "string" && /^x\d+$/i.test(obj.id));
  return marker;
}

function findInJson(node, hits, trail = "") {
  if (Array.isArray(node)) { node.forEach((v, i) => findInJson(v, hits, trail + "[" + i + "]")); return; }
  if (!node || typeof node !== "object") return;
  if (isBankObject(node)) hits.push(trail || "(root)");
  Object.keys(node).forEach((k) => findInJson(node[k], hits, trail ? trail + "." + k : k));
}

function jsonScripts(text) {
  const out = [];
  const re = /<script\b[^>]*type\s*=\s*["']?application\/(?:ld\+)?json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(text))) out.push(m[1]);
  return out;
}

/**
 * Messages for every public file that carries exam-bank data.
 * options.skipSourceTools: skip the builder tools/ folder (true when scanning the source tree, false for a published folder).
 * options.privateDir: folder with <slug>/exam-bank.json (default LEARNHERE_PRIVATE or the box path). Missing folder = that check is skipped.
 */
export function findBankLeaks(root, options = {}) {
  const skipSourceTools = options.skipSourceTools !== false;
  const privateDir = options.privateDir === undefined ? DEFAULT_PRIVATE : options.privateDir;
  const priv = loadPrivateBanks(privateDir);
  const errors = [];
  const rel = (file) => path.relative(root, file).split(path.sep).join("/");
  if (!skipSourceTools && fs.existsSync(path.join(root, "tools"))) {
    errors.push("EXAM BANK LEAK: tools/ is inside the published folder (builder tooling must not ship)");
  }
  walk(root).forEach((file) => {
    const name = rel(file);
    if (skipSourceTools && name.startsWith("tools/")) return;
    const base = path.basename(file);
    if (PRIVATE_STEM.test(base)) {
      errors.push("EXAM BANK LEAK: " + name + " looks like a private exam file (" + base + ") and must not be public");
      return;
    }
    if (BINARY.has(path.extname(file).toLowerCase())) return;
    let text;
    try { text = fs.readFileSync(file, "utf8"); } catch { return; }
    const course = (/^courses\/([^/]+)\//.exec(name) || /^data\/courses\/([^/]+)\.json$/.exec(name) || [])[1] || "unknown course";
    const isHtml = /\.html?$/i.test(base);
    if (isHtml && (/\bid\s*=\s*["']?exam-(?:bank|key)\b/i.test(text) || /\bdata-exam-bank\b/i.test(text))) {
      errors.push("EXAM BANK LEAK: " + name + " (course " + course + ") embeds the exam bank or answer key in the page (exam-bank / exam-key script)");
    }
    // Structured JSON: whole file, or the JSON script tags in a page.
    let structured = false;
    const jsonBodies = [];
    if (/\.json$/i.test(base)) {
      try { jsonBodies.push(JSON.parse(text)); structured = true; } catch { errors.push(name + " is not valid JSON"); }
    } else if (isHtml) {
      jsonScripts(text).forEach((body) => { try { jsonBodies.push(JSON.parse(body)); } catch { /* not JSON */ } });
    }
    jsonBodies.forEach((json) => {
      const hits = [];
      findInJson(json, hits);
      if (hits.length) {
        errors.push("EXAM BANK LEAK: " + name + " (course " + (json.slug || course) + ") has " + hits.length + " exam-bank-style items (answer hash with lesson/topic/review or an x-number id), first at " + hits[0]);
      }
      const fe = json && json.finalExam;
      if (fe && typeof fe === "object") {
        if (Array.isArray(fe.bank) && fe.bank.length) errors.push("EXAM BANK LEAK: " + name + " (course " + (json.slug || course) + ") has finalExam.bank with " + fe.bank.length + " questions. Build with the default (no --with-bank) and set finalExam.serverGraded to true.");
        if (Array.isArray(fe.questions) && fe.questions.length) errors.push("EXAM BANK LEAK: " + name + " (course " + (json.slug || course) + ") has finalExam.questions with " + fe.questions.length + " items");
        if (/"answerHash"/.test(JSON.stringify(fe))) errors.push("EXAM BANK LEAK: " + name + " (course " + (json.slug || course) + ") has answerHash inside finalExam");
      }
    });
    // Anything that is not clean parsed JSON: look for a hash with bank markers close by (js, svg, xml, csv, html ...).
    if (!structured && !errors.some((e) => e.includes(name + " (course"))) {
      let m;
      HASH_TOKEN.lastIndex = 0;
      while ((m = HASH_TOKEN.exec(text))) {
        const window = text.slice(Math.max(0, m.index - 300), m.index + 300);
        if (WINDOW_MARKER.test(window)) {
          errors.push("EXAM BANK LEAK: " + name + " (course " + course + ") has an answer hash next to exam-bank markers (lesson/topic/review or x-number id)");
          break;
        }
      }
    }
    if (priv.count && text.length < 5000000) {
      const tokens = new Set((text.match(HASH_TOKEN) || []).map((t) => t.toLowerCase()));
      for (const t of tokens) {
        if (priv.hashes.has(t)) { errors.push("EXAM BANK LEAK: " + name + " has a private exam answer hash for course " + priv.hashes.get(t)); break; }
      }
      for (const [prompt, slug] of priv.prompts) {
        if (text.includes(prompt)) { errors.push("EXAM BANK LEAK: " + name + " contains a private exam question from " + slug); break; }
      }
    }
  });
  return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
  const published = !fs.existsSync(path.join(root, "tools"));
  const errors = findBankLeaks(root, { skipSourceTools: !published ? true : false });
  if (errors.length) { errors.forEach((e) => console.error(e)); process.exit(1); }
  console.log("No exam-bank data in " + root);
}
