/**
 * Exam-bank leak guard. The final-exam bank (questions plus answerHash) must live only in the
 * private folder and the server. answerHash is an unsalted SHA-256 of the letter, so a public
 * bank is a full answer key. Used by check-demo.mjs and publish-learnhere.mjs (both hard-fail).
 *
 *   node tools/bank-guard.mjs [dir]     scan a built site folder (default: the demo root)
 *
 * What it looks at (every file, not just data/courses):
 *  1. Private-looking file names: the exact private stems (questions, published-exam,
 *     expected-answers, exam-bank, exam-key, answer-key, answers, answer-sheet, solutions, key) in any case, with copy / backup / .gz suffixes.
 *     questions.html or exam-key.svg are not private names; their contents are still scanned.
 *  2. Any JSON (a .json file or a JSON script tag) with an object that has a hash-like field
 *     (24 or 64 hex) plus bank markers: a lesson, topic or review key, or an id like x1.
 *     Public quiz items ({id: "l1-q1", answerHash, choices, prompt, sealed}) have no such marker.
 *  3. The same hash-plus-marker pattern in any other text (js, map, svg, xml, csv, html ...), after
 *     decoding UTF-16 / UTF-8 BOM, gunzipping .gz, and unescaping \\uXXXX and \\" JSON escapes.
 *  4. finalExam.bank, finalExam.questions or answerHash inside finalExam in course JSON.
 *  5. HTML that embeds id=exam-bank or id=exam-key (any quoting) or data-exam-bank.
 *  6. When the private folder is there (<slug>/exam-bank.json): any private answer hash, or a bank
 *     question that appears together with at least two of its own choice texts (a dump of the item),
 *     found in public output. A prompt alone is not a leak: lesson self-checks may quote exam
 *     questions, and different courses can share a generic question.
 *  7. A tools/ folder inside the published folder.
 * Returns messages that name the file and the course. [] means clean.
 */
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { fileURLToPath } from "url";

// Private file names, matched on the whole name (any case). Anything else is only scanned by content.
const PRIVATE_NAME = new RegExp(
  "^(?:questions|published-exam|expected-answers|exam[-_]bank|exam[-_]key|answer[-_ ]?keys?|answers?|answer[-_ ]?sheets?|solutions?|keys?)" +
    "(?:\\s*\\(\\d+\\)|[ _-]copy(?:\\s*\\(\\d+\\))?|[._-](?:bak|old|orig|tmp|backup))*" +
    "\\.(?:md|json|jsonl|txt|csv|tsv|yml|yaml|gz)" +
    "(?:\\.(?:bak|old|orig|tmp|gz|\\d+)|\\s*\\(\\d+\\))*~?$",
  "i"
);
const BINARY = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".xlsx", ".xltx", ".docx", ".pptx", ".pdf", ".zip", ".woff", ".woff2", ".ttf", ".otf", ".mp3", ".mp4", ".webm", ".apk"]);
const HASH = /^(?:[0-9a-f]{24}|[0-9a-f]{64})$/i;
const HASH_TOKEN = /(?<![0-9a-zA-Z])(?:[0-9a-f]{64}|[0-9a-f]{24})(?![0-9a-zA-Z])/gi;
const WINDOW_MARKER = /["']?(?:lesson|topic|review)["']?\s*:|(?<![0-9a-zA-Z_-])["']?x\d{1,3}["']?\s*[,:=]/i;
const DEFAULT_PRIVATE = process.env.LEARNHERE_PRIVATE || "/workspace/handoffs/learnhere-private";
const MIN_PROMPT = 12; // normalised characters; the choices-or-hash rule keeps short prompts safe
const MIN_CHOICE = 4;
const NEAR = 1500; // characters either side of the prompt in which its choices must appear

function walk(dir, files = []) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    if (entry.name === "node_modules" || entry.name === ".git") return;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (entry.isFile()) files.push(full);
  });
  return files;
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', ndash: "-", mdash: "-" };
/** Strip tags, decode entities, straighten quotes and dashes, collapse space, lower-case. */
export function normaliseText(s) {
  return String(s)
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === "#") { const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
      return ENTITIES[e.toLowerCase()] !== undefined ? ENTITIES[e.toLowerCase()] : m;
    })
    .replace(/[\u2018\u2019\u201b]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/\s+/g, " ").trim().toLowerCase();
}

function unescapeJson(s) {
  if (!s.includes("\\")) return s;
  return s.replace(/\\u([0-9a-fA-F]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(["'\/\\])/g, "$1");
}

/** Bytes to text: gunzipped inside the caller, then UTF-16 (BOM or many null bytes) or UTF-8 (BOM stripped). */
function decode(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString("utf16le");
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2));
    swapped.swap16();
    return swapped.toString("utf16le");
  }
  const sample = buf.subarray(0, 4096);
  let nulls = 0;
  for (const b of sample) if (b === 0) nulls += 1;
  if (sample.length >= 8 && nulls / sample.length > 0.3) return buf.toString("utf16le");
  const text = buf.toString("utf8");
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function loadPrivateBanks(privateDir) {
  const hashes = new Map();
  const items = [];
  if (!privateDir || !fs.existsSync(privateDir)) return { hashes, items, count: 0 };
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
        const prompt = typeof q.prompt === "string" ? normaliseText(q.prompt) : "";
        const choices = (q.choices || []).map((c) => normaliseText(typeof c === "string" ? c : c && c.text ? c.text : "")).filter((c) => c.length >= MIN_CHOICE);
        if (prompt.length >= MIN_PROMPT && new Set(choices).size >= 2) items.push({ prompt, choices: [...new Set(choices)], slug: entry.name, id: q.id });
      });
    } catch { /* an unreadable private file is not a public leak */ }
  });
  return { hashes, items, count };
}

function isBankObject(obj) {
  const values = Object.values(obj);
  const hasHash = values.some((v) => typeof v === "string" && HASH.test(v));
  if (!hasHash) return false;
  return ["lesson", "topic", "review"].some((k) => k in obj) || (typeof obj.id === "string" && /^x\d+$/i.test(obj.id));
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

  function scanText(name, base, text) {
    const found = [];
    const course = (/^courses\/([^/]+)\//.exec(name) || /^data\/courses\/([^/]+)\.json$/.exec(name) || [])[1] || "unknown course";
    const isHtml = /\.html?$/i.test(base);
    if (isHtml && (/\bid\s*=\s*["']?exam-(?:bank|key)\b/i.test(text) || /\bdata-exam-bank\b/i.test(text))) {
      found.push("EXAM BANK LEAK: " + name + " (course " + course + ") embeds the exam bank or answer key in the page (exam-bank / exam-key script)");
    }
    let structured = false;
    const jsonBodies = [];
    if (/\.json$/i.test(base)) {
      try { jsonBodies.push(JSON.parse(text)); structured = true; } catch { found.push(name + " is not valid JSON"); }
    } else if (isHtml) {
      jsonScripts(text).forEach((body) => { try { jsonBodies.push(JSON.parse(body)); } catch { /* not JSON */ } });
    }
    jsonBodies.forEach((json) => {
      const hits = [];
      findInJson(json, hits);
      if (hits.length) {
        found.push("EXAM BANK LEAK: " + name + " (course " + (json.slug || course) + ") has " + hits.length + " exam-bank-style items (answer hash with lesson/topic/review or an x-number id), first at " + hits[0]);
      }
      const fe = json && json.finalExam;
      if (fe && typeof fe === "object") {
        if (Array.isArray(fe.bank) && fe.bank.length) found.push("EXAM BANK LEAK: " + name + " (course " + (json.slug || course) + ") has finalExam.bank with " + fe.bank.length + " questions. Build with the default (no --with-bank) and set finalExam.serverGraded to true.");
        if (Array.isArray(fe.questions) && fe.questions.length) found.push("EXAM BANK LEAK: " + name + " (course " + (json.slug || course) + ") has finalExam.questions with " + fe.questions.length + " items");
        if (/"answerHash"/.test(JSON.stringify(fe))) found.push("EXAM BANK LEAK: " + name + " (course " + (json.slug || course) + ") has answerHash inside finalExam");
      }
    });
    const plain = unescapeJson(text);
    if (!structured && !found.some((e) => e.includes(name + " (course"))) {
      let m;
      HASH_TOKEN.lastIndex = 0;
      while ((m = HASH_TOKEN.exec(plain))) {
        const around = plain.slice(Math.max(0, m.index - 300), m.index + 300);
        if (WINDOW_MARKER.test(around)) {
          found.push("EXAM BANK LEAK: " + name + " (course " + course + ") has an answer hash next to exam-bank markers (lesson/topic/review or x-number id)");
          break;
        }
      }
    }
    if (priv.count && text.length < 8000000) {
      for (const t of new Set((plain.match(HASH_TOKEN) || []).map((x) => x.toLowerCase()))) {
        const owner = priv.hashes.get(t) || (t.length === 64 ? priv.hashes.get(t.slice(0, 24)) : undefined);
        if (owner) { found.push("EXAM BANK LEAK: " + name + " has a private exam answer hash for course " + owner); break; }
      }
      const flat = normaliseText(plain);
      for (const item of priv.items) {
        let at = flat.indexOf(item.prompt);
        let hit = 0;
        for (let n = 0; at !== -1 && n < 20 && !hit; n += 1) {
          // The choices of a dumped item sit right beside its prompt; the same words far away are just course text.
          const near = flat.slice(Math.max(0, at - NEAR), at + item.prompt.length + NEAR);
          const seen = item.choices.filter((c) => near.includes(c)).length;
          if (seen >= 2) hit = seen;
          at = flat.indexOf(item.prompt, at + 1);
        }
        if (hit) { found.push("EXAM BANK LEAK: " + name + " has private exam question " + item.id + " of " + item.slug + " with " + hit + " of its choices beside it"); break; }
      }
    }
    return found;
  }

  walk(root).forEach((file) => {
    const name = rel(file);
    if (skipSourceTools && name.startsWith("tools/")) return;
    const base = path.basename(file);
    if (PRIVATE_NAME.test(base)) {
      errors.push("EXAM BANK LEAK: " + name + " looks like a private exam file (" + base + ") and must not be public");
      return;
    }
    if (BINARY.has(path.extname(file).toLowerCase())) return;
    let buf;
    try { buf = fs.readFileSync(file); } catch { return; }
    let innerBase = base;
    if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
      try { buf = zlib.gunzipSync(buf); innerBase = base.replace(/\.gz$/i, ""); } catch { errors.push(name + " is a damaged .gz file"); return; }
    }
    errors.push(...scanText(name, innerBase, decode(buf)));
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
