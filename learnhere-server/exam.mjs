import fs from "fs";
import path from "path";
import crypto from "crypto";

export function loadCatalog(demoRoot, defaultPriceCents = 18900) {
  const registryPath = path.join(demoRoot, "data", "registry.json");
  const registry = JSON.parse(fs.readFileSync(registryPath, "utf8"));
  const passMark = typeof registry.passMark === "number" ? registry.passMark : 0.7;

  const courses = [];
  const bySlug = new Map();

  for (const entry of registry.courses || []) {
    const coursePath = path.join(demoRoot, "data", "courses", `${entry.slug}.json`);
    if (!fs.existsSync(coursePath)) continue;
    const raw = JSON.parse(fs.readFileSync(coursePath, "utf8"));
    const isFlagship = Boolean(entry.featured) && !entry.shortGuide && !entry.extra;
    const priceCents = isFlagship ? defaultPriceCents : 0;
    const item = {
      slug: entry.slug,
      title: raw.title || entry.shortTitle || entry.slug,
      shortTitle: entry.shortTitle || raw.title || entry.slug,
      summary: raw.summary || raw.subtitle || "",
      hoursLabel: (() => { const rawH = String((raw.player && raw.player.hoursLabel) || raw.hours || ""); const m = rawH.match(/about\s+[\d.]+\s+hours?/i); return m ? m[0].replace(/^a/, "A") : rawH.length <= 45 ? rawH : "Self-paced"; })(),
      estimatedMinutes: (raw.player && raw.player.estimatedMinutes) || null,
      lessonCount: (raw.lessons || []).length,
      featured: Boolean(entry.featured),
      shortGuide: Boolean(entry.shortGuide),
      extra: Boolean(entry.extra),
      isFlagship,
      priceCents,
      priceFormatted: priceCents > 0 ? `CA$${(priceCents / 100).toFixed(0)}` : "Free preview",
      currency: "CAD",
      passMark,
      raw,
    };
    courses.push(item);
    bySlug.set(entry.slug, item);
  }

  return { passMark, courses, bySlug };
}

function resolveAnswerServerSide(slug, question) {
  if (question.answer) return String(question.answer).toUpperCase();
  if (question.answerHash && Array.isArray(question.choices)) {
    for (const choice of question.choices) {
      const candidate = crypto
        .createHash("sha256")
        .update(`${slug}|${question.id}|${String(choice.id).toUpperCase()}`)
        .digest("hex")
        .slice(0, 24);
      if (candidate === question.answerHash) {
        return String(choice.id).toUpperCase();
      }
    }
  }
  return null;
}

/**
 * Dynamically list all course slugs that have a private questions.md under privateDir.
 * Zero hardcoded course lists: any Wave 1 / Wave 2 course dropped into privateDir is picked up automatically.
 */
export function listPrivateExamSlugs(privateDir) {
  if (!privateDir || !fs.existsSync(privateDir)) return [];
  const slugs = [];
  for (const entry of fs.readdirSync(privateDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const qPath = path.join(privateDir, entry.name, "questions.md");
    if (fs.existsSync(qPath)) slugs.push(entry.name);
  }
  return slugs.sort();
}

export function hasPrivateSource(privateDir, slug) {
  if (!privateDir || !slug) return false;
  return fs.existsSync(path.join(privateDir, slug, "questions.md"));
}

/**
 * Parse all `## ... exam` sections from `<privateDir>/<slug>/questions.md` on the server.
 * Strips the trailing ` *` answer marker from choice text so it is never sent to browsers.
 */
export function parsePrivateQuestionsMd(slug, mdText) {
  const lines = String(mdText || "").split(/\r?\n/);
  let inExamSection = false;
  let lessonNum = 0;
  let current = null;
  const examQuestions = [];

  function flush() {
    if (!current) return;
    if (current.prompt && current.choices.length >= 2 && current.correctAnswer) {
      examQuestions.push(current);
    }
    current = null;
  }

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("<!--")) continue;

    const headingMatch = line.match(/^##\s+(.+)$/);
    if (headingMatch) {
      flush();
      const heading = headingMatch[1].trim();
      inExamSection = /\bexam\b/i.test(heading);
      const numMatch = heading.match(/lesson\s+(\d+)/i);
      lessonNum = numMatch ? Number(numMatch[1]) : 0;
      continue;
    }

    if (!inExamSection) continue;

    const qMatch = line.match(/^Q:\s*(.+)$/);
    if (qMatch) {
      flush();
      const idx = examQuestions.length + 1;
      current = {
        id: `priv-${slug}-L${lessonNum || 0}-q${idx}`,
        prompt: qMatch[1].trim(),
        choices: [],
        correctAnswer: null,
        explain: "",
      };
      continue;
    }

    if (!current) continue;

    const choiceMatch = line.match(/^([A-H])[.)]\s+(.+)$/i);
    if (choiceMatch) {
      const id = choiceMatch[1].toUpperCase();
      let text = choiceMatch[2].trim();
      if (/\s+\*$/.test(text)) {
        text = text.replace(/\s+\*$/, "").trim();
        current.correctAnswer = id;
      }
      current.choices.push({ id, text });
      continue;
    }

    const expMatch = line.match(/^Explain:\s*(.+)$/i);
    if (expMatch) {
      current.explain = expMatch[1].trim();
    }
  }
  flush();
  return examQuestions;
}

const privateBankCache = new Map();

export function loadPrivateExamBank(privateDir, slug) {
  if (!privateDir || !slug) return null;
  const qPath = path.join(privateDir, slug, "questions.md");
  if (!fs.existsSync(qPath)) return null;
  const stat = fs.statSync(qPath);
  const cached = privateBankCache.get(qPath);
  if (cached && cached.mtimeMs === stat.mtimeMs) return cached.bank;
  const mdText = fs.readFileSync(qPath, "utf8");
  const bank = parsePrivateQuestionsMd(slug, mdText);
  if (!bank.length) return null;
  privateBankCache.set(qPath, { mtimeMs: stat.mtimeMs, bank });
  return bank;
}

/**
 * Dynamic exam bank loader:
 * 1. Prefers `<privateDir>/<slug>/questions.md` (hot-reloaded by mtime, zero hardcoded slugs).
 * 2. Falls back to `data/courses/<slug>.json` for legacy courses without a private questions.md.
 */
export function getFinalExamBank(courseItem, privateDir = "") {
  const priv = loadPrivateExamBank(privateDir, courseItem.slug);
  if (priv && priv.length) {
    return { source: "private_questions_md", bank: priv };
  }

  const raw = courseItem.raw;
  const rawBank =
    (raw.finalExam && Array.isArray(raw.finalExam.bank) && raw.finalExam.bank) ||
    (raw.finalExam && Array.isArray(raw.finalExam.questions) && raw.finalExam.questions) ||
    (raw.finalQuiz && Array.isArray(raw.finalQuiz.questions) && raw.finalQuiz.questions) ||
    [];
  const bank = rawBank.map((q, idx) => ({
    id: q.id || `final-q-${idx + 1}`,
    prompt: q.prompt || q.question || "",
    choices: (q.choices || []).map((c) => ({
      id: String(c.id).toUpperCase(),
      text: c.text || c.label || "",
    })),
    correctAnswer: resolveAnswerServerSide(courseItem.slug, q),
    explain: q.explain || q.explanation || "",
  }));
  return { source: "course_json", bank };
}

/**
 * Strip all answer keys & explanations before sending exam questions to the browser.
 */
export function getPublicExamPayload(courseItem, privateDir = "", maxQuestions = 20) {
  const { source, bank } = getFinalExamBank(courseItem, privateDir);
  const selected = bank.slice(0, Math.min(bank.length, maxQuestions));
  return {
    slug: courseItem.slug,
    title: courseItem.title,
    passMark: courseItem.passMark,
    examKeySource: source,
    totalBankSize: bank.length,
    questionCount: selected.length,
    questions: selected.map((q) => ({
      id: q.id,
      prompt: q.prompt,
      choices: q.choices,
    })),
  };
}

export function signCertificate(secret, payload) {
  const canonical = [
    payload.certId,
    payload.learnerName,
    payload.courseSlug,
    payload.issuedAt,
  ].join("|");
  return crypto.createHmac("sha256", secret).update(canonical).digest("hex");
}

export function generateCertId() {
  const year = new Date().getUTCFullYear();
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(6);
  let code = "";
  for (let i = 0; i < 6; i += 1) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return `LH-${year}-${code}`;
}

export function gradeExamAndIssueCertificate(
  db,
  secret,
  user,
  courseItem,
  submittedAnswers,
  privateDir = ""
) {
  const { source, bank } = getFinalExamBank(courseItem, privateDir);
  const byId = new Map(bank.map((q) => [q.id, q]));

  const submittedIds = Object.keys(submittedAnswers || {}).filter((id) => byId.has(id));
  const targetQuestions = submittedIds.length
    ? submittedIds.map((id) => byId.get(id))
    : bank.slice(0, Math.min(bank.length, 20));

  let correct = 0;
  const feedback = targetQuestions.map((q) => {
    const given = String((submittedAnswers && submittedAnswers[q.id]) || "").trim().toUpperCase();
    const isCorrect = Boolean(q.correctAnswer && given === q.correctAnswer);
    if (isCorrect) correct += 1;
    return {
      id: q.id,
      given: given || null,
      correct: isCorrect,
      explain: q.explain,
    };
  });

  const total = targetQuestions.length || 1;
  const percent = Math.round((correct / total) * 1000) / 10;
  const passed = correct / total >= courseItem.passMark;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO exam_attempts (user_id, course_slug, score, total, percent, passed, submitted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(user.id, courseItem.slug, correct, total, percent, passed ? 1 : 0, now);

  let certificate = null;
  if (passed) {
    const existing = db
      .prepare(
        `SELECT cert_id, learner_name, course_slug, course_title, hours_label, score_percent, issued_at
         FROM certificates WHERE user_id = ? AND course_slug = ? AND revoked = 0`
      )
      .get(user.id, courseItem.slug);

    if (existing) {
      certificate = {
        certId: existing.cert_id,
        learnerName: existing.learner_name,
        courseSlug: existing.course_slug,
        courseTitle: existing.course_title,
        hoursLabel: existing.hours_label,
        scorePercent: existing.score_percent,
        issuedAt: existing.issued_at,
      };
    } else {
      const certId = generateCertId();
      const sig = signCertificate(secret, {
        certId,
        learnerName: user.fullName,
        courseSlug: courseItem.slug,
        issuedAt: now,
      });
      db.prepare(
        `INSERT INTO certificates
          (cert_id, user_id, learner_name, course_slug, course_title, hours_label, score_percent, issued_at, signature, revoked)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
      ).run(
        certId,
        user.id,
        user.fullName,
        courseItem.slug,
        courseItem.title,
        courseItem.hoursLabel || "",
        percent,
        now,
        sig
      );
      certificate = {
        certId,
        learnerName: user.fullName,
        courseSlug: courseItem.slug,
        courseTitle: courseItem.title,
        hoursLabel: courseItem.hoursLabel || "",
        scorePercent: percent,
        issuedAt: now,
      };
    }
  }

  return {
    examKeySource: source,
    score: correct,
    total,
    percent,
    passMarkPercent: Math.round(courseItem.passMark * 100),
    passed,
    submittedAt: now,
    feedback,
    certificate,
  };
}

export function verifyCertificateRecord(db, secret, certId) {
  const cleanId = String(certId || "").trim().toUpperCase();
  if (!cleanId) return null;
  const row = db
    .prepare(
      `SELECT cert_id, learner_name, course_slug, course_title, hours_label, score_percent, issued_at, signature, revoked
       FROM certificates WHERE cert_id = ?`
    )
    .get(cleanId);
  if (!row || row.revoked) return null;
  const expectedSig = signCertificate(secret, {
    certId: row.cert_id,
    learnerName: row.learner_name,
    courseSlug: row.course_slug,
    issuedAt: row.issued_at,
  });
  const a = Buffer.from(row.signature, "hex");
  const b = Buffer.from(expectedSig, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return {
    verified: true,
    certId: row.cert_id,
    learnerName: row.learner_name,
    courseSlug: row.course_slug,
    courseTitle: row.course_title,
    hoursLabel: row.hours_label,
    scorePercent: row.score_percent,
    issuedAt: row.issued_at,
    accredited: false,
    issuer: "LearnHere (operated by Range Road Technologies)",
  };
}
