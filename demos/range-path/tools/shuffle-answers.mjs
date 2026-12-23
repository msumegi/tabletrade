#!/usr/bin/env node
/* Spread correct answers across A–D. Stable for a given question. */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LETTERS = ["A", "B", "C", "D", "E", "F"];
const SLUGS = fs.readdirSync(path.join(root, "data", "courses")).filter((name) => name.endsWith(".json")).map((name) => name.replace(/\.json$/, ""));

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(list, seed) {
  const out = list.slice();
  const rand = rng(seed);
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const swap = out[i];
    out[i] = out[j];
    out[j] = swap;
  }
  return out;
}

function place(question, target, seed) {
  const choices = question.choices || [];
  if (choices.length < 2 || !/^[A-F]$/.test(question.answer || "")) return;
  const correct = choices.find((choice) => choice.id === question.answer) || choices[0];
  const rest = shuffle(choices.filter((choice) => choice !== correct), seed);
  const next = [];
  let r = 0;
  for (let i = 0; i < choices.length; i += 1) {
    next.push(i === target ? correct : rest[r++]);
  }
  question.choices = next.map((choice, index) => Object.assign({}, choice, { id: LETTERS[index] }));
  question.answer = LETTERS[target];
}

function shuffleBinary(question, seed) {
  if (!/^[TF]$/.test(question.answer || "")) return;
  const choices = question.choices || [];
  if (choices.length !== 2) return;
  question.choices = rng(seed)() < 0.5 ? choices.slice() : choices.slice().reverse();
}

// Polish 2026-12-23: each question's option order comes from its own seeded shuffle
// (seedKey + question id/prompt), so correct letters no longer walk A-D in a repeating
// rotation. A deterministic top-up then keeps the letters roughly balanced: every letter
// is correct at least once in the group when the group has 4+ questions, and the
// most-used and least-used letters differ by at most 2. The correct option itself never
// changes; only positions move, and choices are re-lettered A, B, C...
function spread(questions, seedKey) {
  const placed = [];
  questions.forEach((question, index) => {
    const width = Math.min(4, (question.choices || []).length);
    if (width < 2 || !/^[A-F]$/.test(question.answer || "")) return;
    const seed = hash(seedKey + ":" + (question.id || index) + ":" + (question.prompt || ""));
    const target = Math.floor(rng(seed)() * width);
    place(question, target, seed);
    placed.push({ question, width, key: String(question.id || index) });
  });
  const four = placed.filter((p) => p.width === 4);
  if (four.length < 4) return;
  const letterOf = (p) => LETTERS.indexOf(p.question.answer);
  const counts = () => {
    const c = [0, 0, 0, 0];
    four.forEach((p) => { c[letterOf(p)] += 1; });
    return c;
  };
  const move = (p, to) => {
    const choices = p.question.choices;
    const from = letterOf(p);
    const swap = choices[from];
    choices[from] = choices[to];
    choices[to] = swap;
    p.question.choices = choices.map((choice, i) => Object.assign({}, choice, { id: LETTERS[i] }));
    p.question.answer = LETTERS[to];
  };
  const rank = (p, tag) => hash(seedKey + ":" + p.key + ":" + tag);
  for (let letter = 0; letter < 4; letter += 1) {
    const c = counts();
    if (c[letter] > 0) continue;
    const from = c.indexOf(Math.max(...c));
    const pick = four.filter((p) => letterOf(p) === from).sort((a, b) => rank(a, "fill") - rank(b, "fill"))[0];
    if (pick) move(pick, letter);
  }
  for (let guard = 0; guard < 200; guard += 1) {
    const c = counts();
    const hi = c.indexOf(Math.max(...c));
    const lo = c.indexOf(Math.min(...c));
    if (c[hi] - c[lo] <= 2) break;
    const pick = four.filter((p) => letterOf(p) === hi && c[hi] >= 2).sort((a, b) => rank(a, "balance") - rank(b, "balance"))[0];
    if (!pick) break;
    move(pick, lo);
  }
}

for (const slug of SLUGS) {
  const file = path.join(root, "data", "courses", slug + ".json");
  const course = JSON.parse(fs.readFileSync(file, "utf8"));
  if (course.finalExam && course.finalExam.questions) spread(course.finalExam.questions, slug + ":final");
  if (course.finalQuiz && course.finalQuiz.questions) {
    course.finalQuiz.questions.forEach((question, index) => shuffleBinary(question, hash(slug + ":final-quiz:" + index)));
    spread(course.finalQuiz.questions, slug + ":final-quiz");
  }
  (course.lessons || []).forEach((lesson) => {
    (lesson.quiz || []).forEach((question, index) => shuffleBinary(question, hash(slug + ":lesson:" + lesson.number + ":" + index)));
    if (lesson.quiz) spread(lesson.quiz, slug + ":lesson:" + lesson.number);
  });
  fs.writeFileSync(file, JSON.stringify(course, null, 2) + "\n");
}
