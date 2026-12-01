import crypto from "crypto";
import fs from "fs";
import path from "path";

const DEFAULT_PRIVATE_DIR = "/workspace/handoffs/learnhere-private";

export function loadCourseCatalog(coursesDir) {
  const files = fs.readdirSync(coursesDir).filter((f) => f.endsWith(".json")).sort();
  const courses = [];
  const bySlug = new Map();
  for (const file of files) {
    const raw = JSON.parse(fs.readFileSync(path.join(coursesDir, file), "utf8"));
    const slug = raw.slug || file.replace(/\.json$/, "");
    const lessons = Array.isArray(raw.lessons) ? raw.lessons : [];
    const isFlagship = lessons.length >= 8;
    const rawH = String((raw.player && raw.player.hoursLabel) || raw.hours || "");
    const m = rawH.match(/about\s+[\d.]+\s+hours?/i);
    const hoursLabel = m ? m[0].replace(/^a/, "A") : rawH.length <= 45 && rawH ? rawH : `${lessons.length} lessons`;
    const fe = (raw.player && raw.player.finalExam) || raw.finalExam || {};
    const item = {
      slug,
      title: raw.title || slug,
      summary: raw.summary || raw.tagline || "",
      hoursLabel,
      lessonCount: lessons.length,
      isFlagship,
      passMark: typeof fe.passMark === "number" ? fe.passMark : 0.7,
      attemptLimit: typeof fe.attemptLimit === "number" ? fe.attemptLimit : 2,
      requireAllLessons: true,
      drawCount: typeof fe.drawCount === "number" ? fe.drawCount : 30,
    };
    courses.push(item);
    bySlug.set(slug, item);
  }
  return { courses, bySlug };
}

export function parsePrivateQuestionsMarkdown(raw, slug) {
  const lines = raw.split(/\r?\n/);
  const questions = [];
  let inExam = false;
  let maxLesson = 0;
  let current = null;
  let qIndex = 0;

  function flush() {
    if (current && current.prompt && current.choices.length >= 2 && current.correctAnswer) {
      qIndex += 1;
      questions.push({
        id: `priv-${slug}-q${qIndex}`,
        prompt: current.prompt,
        choices: current.choices,
        correctAnswer: current.correctAnswer,
      });
    }
    current = null;
  }

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("<!--")) continue;

    const hMatch = line.match(/^##\s+Lesson\s+(\d+)\s+(exam|quiz)\b/i);
    if (hMatch) {
      flush();
      const lessonNum = parseInt(hMatch[1], 10);
      if (lessonNum > maxLesson) maxLesson = lessonNum;
      inExam = hMatch[2].toLowerCase() === "exam";
      continue;
    }

    if (!inExam) continue;

    const qMatch = line.match(/^Q:\s*(.+)$/);
    if (qMatch) {
      flush();
      current = {
        prompt: qMatch[1].trim(),
        choices: [],
        correctAnswer: null,
      };
      continue;
    }

    const cMatch = line.match(/^([A-D])\)\s+(.*)$/);
    if (cMatch && current) {
      let text = cMatch[2].trim();
      const isCorrect = /\s+\*$/.test(text);
      if (isCorrect) {
        text = text.replace(/\s+\*$/, "").trim();
        current.correctAnswer = text;
      }
      current.choices.push(text);
    }
  }
  flush();
  return { questions, maxLesson };
}

/**
 * M1: Load version-pinned private exam banks ONCE at startup (no hot reload).
 * Only flagship courses receive exams, and a private bank is accepted ONLY when
 * its lesson count matches the currently published course's lessonCount.
 */
export function loadPrivateExamBanksAtStartup(catalog, privateDir = process.env.LEARNHERE_PRIVATE_DIR || DEFAULT_PRIVATE_DIR) {
  const banks = new Map();
  if (!privateDir || !fs.existsSync(privateDir)) return banks;

  for (const course of catalog.courses) {
    if (!course.isFlagship) continue;
    const slug = course.slug;
    if (!/^[a-z0-9-]+$/.test(slug)) continue;
    const slugDir = path.join(privateDir, slug);
    if (!fs.existsSync(slugDir)) continue;

    // 1. Prefer questions.md ONLY if its max lesson number matches published lessonCount
    const mdPath = path.join(slugDir, "questions.md");
    if (fs.existsSync(mdPath)) {
      try {
        const parsed = parsePrivateQuestionsMarkdown(fs.readFileSync(mdPath, "utf8"), slug);
        if (parsed.questions.length >= 10 && parsed.maxLesson === course.lessonCount) {
          banks.set(slug, {
            source: "private_questions_md",
            lessonCount: parsed.maxLesson,
            drawCount: Math.min(course.drawCount || 30, parsed.questions.length),
            bank: parsed.questions,
          });
          continue;
        }
      } catch {
        // fall through to published-exam.json
      }
    }

    // 2. Fallback to version-pinned published-exam.json when lessonCount matches
    const jsonPath = path.join(slugDir, "published-exam.json");
    if (fs.existsSync(jsonPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
        if (raw && Number(raw.lessonCount) === course.lessonCount && Array.isArray(raw.questions) && raw.questions.length >= 10) {
          const normalized = raw.questions
            .map((q, idx) => {
              const rawChoices = Array.isArray(q.choices) ? q.choices : [];
              const choiceTexts = rawChoices.map((c) => (typeof c === "string" ? c : c && c.text ? String(c.text) : "")).filter(Boolean);
              let correct = q.correctAnswer || null;
              if (!correct && q.answer) {
                const hit = rawChoices.find((c) => typeof c === "object" && c && String(c.id).toUpperCase() === String(q.answer).toUpperCase());
                if (hit && hit.text) correct = String(hit.text);
              }
              return {
                id: q.id || `pub-${slug}-q${idx + 1}`,
                prompt: String(q.prompt || ""),
                choices: choiceTexts,
                correctAnswer: correct,
              };
            })
            .filter((q) => q.prompt && q.choices.length >= 2 && q.correctAnswer);
          if (normalized.length >= 10) {
            banks.set(slug, {
              source: "private_published_exam_json",
              lessonCount: Number(raw.lessonCount),
              drawCount: Math.min(course.drawCount || 30, normalized.length),
              bank: normalized,
            });
          }
        }
      } catch {
        // ignore invalid bank
      }
    }
  }

  return banks;
}

export function getCompletedLessonCount(db, userId, courseSlug) {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM lesson_progress WHERE user_id = ? AND course_slug = ? AND completed = 1"
    )
    .get(userId, courseSlug);
  return Number((row && row.cnt) || 0);
}

export function getExamAttemptCount(db, userId, courseSlug) {
  const row = db
    .prepare("SELECT COUNT(*) AS cnt FROM exam_attempts WHERE user_id = ? AND course_slug = ?")
    .get(userId, courseSlug);
  return Number((row && row.cnt) || 0);
}

function shuffleArray(items) {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * B1 + B7: Enforce all lessons completed and attemptLimit before issuing a fixed
 * server-side exam draw stored in exam_sessions. Never leaks answers.
 */
export function getOrCreateExamSession(db, userId, courseItem, examBanks) {
  if (!courseItem || !courseItem.isFlagship) {
    return { errorStatus: 404, error: "This short guide does not have a paid final exam." };
  }
  const entry = examBanks.get(courseItem.slug);
  if (!entry || !entry.bank.length) {
    return { errorStatus: 503, error: "Exam bank is not yet published for this course version." };
  }

  const completedLessons = getCompletedLessonCount(db, userId, courseItem.slug);
  if (courseItem.requireAllLessons && completedLessons < courseItem.lessonCount) {
    return {
      errorStatus: 403,
      error: `Complete all ${courseItem.lessonCount} lessons before opening the final exam (${completedLessons} of ${courseItem.lessonCount} completed).`,
      code: "LESSONS_INCOMPLETE",
      completedLessons,
      requiredLessons: courseItem.lessonCount,
    };
  }

  const existingCert = db
    .prepare("SELECT cert_id, score_percent, issued_at FROM certificates WHERE user_id = ? AND course_slug = ? AND revoked = 0")
    .get(userId, courseItem.slug);
  if (existingCert) {
    return {
      alreadyPassed: true,
      certificate: {
        certId: existingCert.cert_id,
        scorePercent: existingCert.score_percent,
        issuedAt: existingCert.issued_at,
      },
      questions: [],
    };
  }

  const attemptsUsed = getExamAttemptCount(db, userId, courseItem.slug);
  const attemptLimit = courseItem.attemptLimit || 2;

  let openSession = db
    .prepare(
      "SELECT id, attempt_number, question_ids_json, choice_orders_json FROM exam_sessions WHERE user_id = ? AND course_slug = ? AND status = 'open' ORDER BY id DESC LIMIT 1"
    )
    .get(userId, courseItem.slug);

  if (!openSession) {
    if (attemptsUsed >= attemptLimit && !existingCert) {
      return {
        errorStatus: 403,
        error: `You have used all ${attemptLimit} final exam attempts for this course. Contact help@learnhere.ca if you need assistance.`,
        code: "ATTEMPT_LIMIT_REACHED",
        attemptsUsed,
        attemptLimit,
      };
    }
    const drawCount = Math.min(entry.drawCount || 30, entry.bank.length);
    const drawn = shuffleArray(entry.bank).slice(0, drawCount);
    const ids = drawn.map((q) => q.id);
    const choiceOrders = {};
    for (const q of drawn) {
      const texts = q.choices.map((c) => (typeof c === "string" ? c : c.text));
      choiceOrders[q.id] = shuffleArray(texts);
    }
    const now = new Date().toISOString();
    const res = db
      .prepare(
        "INSERT INTO exam_sessions (user_id, course_slug, attempt_number, question_ids_json, choice_orders_json, status, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?)"
      )
      .run(userId, courseItem.slug, attemptsUsed + 1, JSON.stringify(ids), JSON.stringify(choiceOrders), now);
    openSession = {
      id: Number(res.lastInsertRowid),
      attempt_number: attemptsUsed + 1,
      question_ids_json: JSON.stringify(ids),
      choice_orders_json: JSON.stringify(choiceOrders),
    };
  }

  const issuedIds = JSON.parse(openSession.question_ids_json);
  const byId = new Map(entry.bank.map((q) => [q.id, q]));
  let storedOrders = {};
  try {
    storedOrders = openSession.choice_orders_json ? JSON.parse(openSession.choice_orders_json) : {};
  } catch {
    storedOrders = {};
  }
  const publicQuestions = issuedIds
    .map((id) => byId.get(id))
    .filter(Boolean)
    .map((q) => {
      const baseTexts = q.choices.map((c) => (typeof c === "string" ? c : c.text));
      const ordered = Array.isArray(storedOrders[q.id]) && storedOrders[q.id].length === baseTexts.length
        ? storedOrders[q.id]
        : baseTexts;
      return {
        id: q.id,
        prompt: q.prompt,
        choices: ordered.map((text, idx) => ({
          id: String.fromCharCode(65 + idx),
          text,
        })),
      };
    });

  return {
    sessionId: openSession.id,
    attemptNumber: openSession.attempt_number,
    attemptsUsed,
    attemptLimit,
    attemptsRemaining: Math.max(0, attemptLimit - attemptsUsed),
    passMarkPercent: Math.round((courseItem.passMark || 0.7) * 100),
    totalQuestions: publicQuestions.length,
    questions: publicQuestions,
    existingCertificate: existingCert
      ? { certId: existingCert.cert_id, scorePercent: existingCert.score_percent, issuedAt: existingCert.issued_at }
      : null,
  };
}

export function signCertificatePayload(certId, userId, courseSlug, issuedAt, certSecret) {
  return crypto
    .createHmac("sha256", certSecret)
    .update(`${certId}|${userId}|${courseSlug}|${issuedAt}`)
    .digest("hex");
}

function generateCertId() {
  const year = new Date().getUTCFullYear();
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  let code = "";
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i += 1) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return `LH-${year}-${code}`;
}

/**
 * B1 + B7: Grade against ALL issued question IDs from the active exam_sessions row
 * (unanswered = wrong), atomically close the session (blocks double-click),
 * enforce attemptLimit + all lessons completed, and NEVER return per-question keys.
 */
export function gradeExamAndIssueCertificate({
  db,
  user,
  courseItem,
  examBanks,
  answers,
  certSecret,
}) {
  if (!courseItem || !courseItem.isFlagship) {
    return { errorStatus: 404, error: "This short guide does not have a paid final exam." };
  }
  const entry = examBanks.get(courseItem.slug);
  if (!entry || !entry.bank.length) {
    return { errorStatus: 503, error: "Exam bank is not available for this course." };
  }

  // B7: Enforce all lessons completed on submit too
  const completedLessons = getCompletedLessonCount(db, user.id, courseItem.slug);
  if (courseItem.requireAllLessons && completedLessons < courseItem.lessonCount) {
    return {
      errorStatus: 403,
      error: `Complete all ${courseItem.lessonCount} lessons before submitting the final exam (${completedLessons} of ${courseItem.lessonCount} completed).`,
      code: "LESSONS_INCOMPLETE",
    };
  }

  const attemptsUsedBefore = getExamAttemptCount(db, user.id, courseItem.slug);
  const attemptLimit = courseItem.attemptLimit || 2;
  if (attemptsUsedBefore >= attemptLimit) {
    return {
      errorStatus: 403,
      error: `You have already used all ${attemptLimit} final exam attempts for this course.`,
      code: "ATTEMPT_LIMIT_REACHED",
    };
  }

  // Must have an open server-issued exam session
  const openSession = db
    .prepare(
      "SELECT id, question_ids_json, choice_orders_json FROM exam_sessions WHERE user_id = ? AND course_slug = ? AND status = 'open' ORDER BY id DESC LIMIT 1"
    )
    .get(user.id, courseItem.slug);
  if (!openSession) {
    return {
      errorStatus: 400,
      error: "No active exam session found. Please open the final exam first.",
      code: "NO_ACTIVE_SESSION",
    };
  }

  const now = new Date().toISOString();
  // Atomically claim & close this exam session to block double-click duplicate attempts
  const claim = db
    .prepare("UPDATE exam_sessions SET status = 'submitted', submitted_at = ? WHERE id = ? AND status = 'open'")
    .run(now, openSession.id);
  if (Number(claim.changes) !== 1) {
    return {
      errorStatus: 409,
      error: "This exam attempt was already submitted.",
      code: "ALREADY_SUBMITTED",
    };
  }

  const issuedIds = JSON.parse(openSession.question_ids_json);
  const byId = new Map(entry.bank.map((q) => [q.id, q]));
  const submitted = answers && typeof answers === "object" ? answers : {};

  let storedOrders = {};
  try {
    storedOrders = openSession.choice_orders_json ? JSON.parse(openSession.choice_orders_json) : {};
  } catch {
    storedOrders = {};
  }
  let correct = 0;
  let unanswered = 0;
  const total = issuedIds.length;
  for (const qid of issuedIds) {
    const q = byId.get(qid);
    const chosen = Object.prototype.hasOwnProperty.call(submitted, qid) ? submitted[qid] : undefined;
    if (chosen === undefined || chosen === null || String(chosen).trim() === "") {
      unanswered += 1;
      continue;
    }
    if (!q) continue;
    const baseTexts = q.choices.map((c) => (typeof c === "string" ? c : c.text));
    const ordered = Array.isArray(storedOrders[qid]) && storedOrders[qid].length === baseTexts.length
      ? storedOrders[qid]
      : baseTexts;
    const val = String(chosen).trim();
    let chosenText = val;
    if (/^[A-Z]$/i.test(val)) {
      const idx = val.toUpperCase().charCodeAt(0) - 65;
      chosenText = ordered[idx] || "";
    }
    if (chosenText === String(q.correctAnswer)) {
      correct += 1;
    }
  }

  const percent = total > 0 ? Math.round((correct / total) * 1000) / 10 : 0;
  const passMarkPercent = Math.round((courseItem.passMark || 0.7) * 100);
  const passed = percent >= passMarkPercent;

  db.prepare(
    `INSERT INTO exam_attempts (user_id, course_slug, score, total, percent, passed, submitted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(user.id, courseItem.slug, correct, total, percent, passed ? 1 : 0, now);

  const attemptsUsed = attemptsUsedBefore + 1;
  const attemptsRemaining = Math.max(0, attemptLimit - attemptsUsed);

  let certificate = null;
  if (passed) {
    const existing = db
      .prepare("SELECT * FROM certificates WHERE user_id = ? AND course_slug = ?")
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
      const signature = signCertificatePayload(certId, user.id, courseItem.slug, now, certSecret);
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
        courseItem.hoursLabel,
        percent,
        now,
        signature
      );
      certificate = {
        certId,
        learnerName: user.fullName,
        courseSlug: courseItem.slug,
        courseTitle: courseItem.title,
        hoursLabel: courseItem.hoursLabel,
        scorePercent: percent,
        issuedAt: now,
      };
    }
  }

  // B1: NEVER return per-question right/wrong breakdown!
  return {
    score: correct,
    total,
    unanswered,
    percent,
    passMarkPercent,
    passed,
    attemptsUsed,
    attemptLimit,
    attemptsRemaining,
    certificate,
  };
}

export function verifyCertificateById(db, certId, certSecret) {
  const clean = String(certId || "").trim().toUpperCase();
  if (!clean) return null;
  const row = db
    .prepare(
      `SELECT cert_id, user_id, learner_name, course_slug, course_title, hours_label, score_percent, issued_at, signature, revoked
       FROM certificates WHERE UPPER(cert_id) = ?`
    )
    .get(clean);
  if (!row || row.revoked) return null;
  const expected = signCertificatePayload(
    row.cert_id,
    row.user_id,
    row.course_slug,
    row.issued_at,
    certSecret
  );
  const a = Buffer.from(row.signature, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return {
    valid: true,
    certId: row.cert_id,
    learnerName: row.learner_name,
    courseSlug: row.course_slug,
    courseTitle: row.course_title,
    hoursLabel: row.hours_label,
    scorePercent: row.score_percent,
    issuedAt: row.issued_at,
    issuer: "LearnHere (operated by Range Road Technologies)",
    credentialNote: "Non-credit completion certificate (not accredited).",
  };
}
