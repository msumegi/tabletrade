#!/usr/bin/env node
import assert from "assert";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { createLearnHereServer } from "./server.mjs";
import { loadPrivateExamBanksAtStartup } from "./exam.mjs";
import { grantCouncilAdmin } from "./councils.mjs";

const tmpDb = path.join(os.tmpdir(), `learnhere-qa-test-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`);
const tmpBackupDir = path.join(os.tmpdir(), `learnhere-qa-bak-${Date.now()}`);
const webhookSecret = "whsec_test_local_secret_1234567890abcdef";
const sessionSecret = "a".repeat(64);
const certSecret = "b".repeat(64);

// B5: Refuse to start in non-dev mode without explicit non-placeholder secrets
assert.throws(
  () =>
    createLearnHereServer({
      dbPath: tmpDb + ".fail.sqlite",
      devMode: "0",
      sessionSecret: "",
      certSecret: "",
    }),
  /LEARNHERE_SESSION_SECRET|LEARNHERE_CERT_SECRET/i,
  "B5: Server MUST refuse to start in production without explicit secrets"
);
assert.throws(
  () =>
    createLearnHereServer({
      dbPath: tmpDb + ".fail2.sqlite",
      devMode: "0",
      sessionSecret: "REPLACE_WITH_SECRET_123456789012345678901234567890",
      certSecret: "b".repeat(64),
    }),
  /LEARNHERE_SESSION_SECRET/i,
  "B5: Server MUST reject placeholder secrets in production"
);

const { server, db, catalog, examBanks } = createLearnHereServer({
  dbPath: tmpDb,
  sessionSecret,
  certSecret,
  stripeWebhookSecret: webhookSecret,
  stripeSecretKey: "",
  devMode: "1",
  councilCutCents: 10000,
  bundleCouncilCutCents: 25000,
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

let jar = new Map();
function cookieHeader() {
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

async function api(method, urlPath, body = null, extraHeaders = {}) {
  const headers = { ...extraHeaders };
  const ck = cookieHeader();
  if (ck) headers.Cookie = ck;
  let payload;
  if (body !== null && typeof body === "object" && !extraHeaders["Content-Type"]) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  } else if (typeof body === "string") {
    payload = body;
  }
  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body: payload, redirect: "manual" });
  const setCookies = typeof res.headers.getSetCookie === "function"
    ? res.headers.getSetCookie()
    : (res.headers.get("set-cookie") ? [res.headers.get("set-cookie")] : []);
  for (const sc of setCookies) {
    const pair = sc.split(";")[0];
    const idx = pair.indexOf("=");
    if (idx === -1) continue;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (!v) jar.delete(k);
    else jar.set(k, v);
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-json
  }
  return { status: res.status, json, text, headers: res.headers };
}

function signStripe(payloadStr) {
  const nowSec = Math.floor(Date.now() / 1000);
  const sigHex = crypto
    .createHmac("sha256", webhookSecret)
    .update(`${nowSec}.${payloadStr}`, "utf8")
    .digest("hex");
  return `t=${nowSec},v1=${sigHex}`;
}

try {
  // 1. Health check (Minor 10: no private path leak, B6: only 1 active demo council)
  const health = await api("GET", "/api/health");
  assert.strictEqual(health.status, 200);
  assert.strictEqual(health.json.ok, true); assert.strictEqual(health.json.priceCents, 18900);
  assert.ok(!("privateExamsDir" in health.json), "Minor 10: /api/health must not expose private paths");
  assert.strictEqual(health.json.examBanksLoaded, 27, "Health must report 27 loaded flagship exam banks (Wave 1 + Wave 2 + Wave 3 + Wave 4 + Customer Service + Excel Level 2 + AI + Learner's Licence + Google Workspace + Health-Care Words + Alberta Renting + Alberta Health Care Basics + Adult Literacy + CAEC Preparation Support)");

  // NM3: Trailing-slash and dot-segment variants on blocked paths must all return 404
  for (const blocked of [
    "/README.md",
    "/README.md/",
    "/README.md//",
    "/README.md/.",
    "/README.md%2f",
    "/data/",
    "/tools/",
    "/admin/",
    "/.env",
  ]) {
    const r = await api("GET", blocked);
    assert.strictEqual(r.status, 404, `NM3: Blocked path ${blocked} must return 404, got ${r.status}`);
  }

  // NM2: /projects/, /study-plan/, /cheat-sheet/, and lesson-1-solved.xlsx must be gated (401 unauthenticated)
  for (const gated of [
    "/courses/excel-basics-canada/projects/",
    "/courses/word-basics-canada/projects/",
    "/courses/excel-basics-canada/study-plan/",
    "/courses/excel-basics-canada/cheat-sheet/",
    "/practice/excel-basics-canada/lesson-1-solved.xlsx",
  ]) {
    const r = await api("GET", gated);
    assert.strictEqual(r.status, 401, `NM2: Gated path ${gated} must return 401 unauthenticated, got ${r.status}`);
  }

  // 2. B6: Inactive example councils (mapleford/birchview/ashvale) are disabled (404); sample-calp preview is active (200)
  for (const inactive of ["mapleford", "birchview", "ashvale"]) {
    const res = await api("GET", `/c/${inactive}`);
    assert.strictEqual(res.status, 404, `B6: /c/${inactive} must be 404 until agreement is signed`);
  }
  const sampleCouncil = await api("GET", "/c/sample-calp");
  assert.strictEqual(sampleCouncil.status, 200);
  assert.ok(/Example Council Storefront|Preview/i.test(sampleCouncil.text), "B6: Example storefront must be clearly labelled");
  assert.ok(!new RegExp("ed" + "2go", "i").test(sampleCouncil.text), "M9: Must not contain a forbidden competitor name");
  assert.strictEqual(jar.get("lh_ref"), "sample-calp");

  // 3. B2: /data/, /tools/, /admin/, /README.md return 404 publicly
  for (const blocked of [
    "/data/courses/word-basics-canada.json",
    "/data/courses/excel-basics-canada.json",
    "/data/catalog.json",
    "/tools/check-demo.mjs",
    "/README.md",
  ]) {
    const r = await api("GET", blocked);
    assert.strictEqual(r.status, 404, `B2: ${blocked} must return 404 publicly`);
  }

  // 4. B3: Paywall — Lesson 1 is public preview (200), Lesson 2+, final, and paid practice files are gated (401 unauth)
  const l1Unauth = await api("GET", "/courses/word-basics-canada/lesson-1/");
  assert.strictEqual(l1Unauth.status, 200, "B3: Free preview Lesson 1 should be 200");
  const l2Unauth = await api("GET", "/courses/word-basics-canada/lesson-2/");
  assert.strictEqual(l2Unauth.status, 401, "B3: Unauthenticated Lesson 2 must return 401");
  const finalUnauth = await api("GET", "/courses/word-basics-canada/final/");
  assert.strictEqual(finalUnauth.status, 401, "B3: Unauthenticated final page must return 401");

  // 5. M1: Every flagship course has a version-pinned exam bank; free guides have none
  for (const slug of [
    "word-basics-canada",
    "excel-basics-canada",
    "excel-level-2-canada",
    "outlook-workplace-email",
    "everyday-computers-smartphones",
    "job-search-canada",
    "customer-service-teamwork-canada",
    // Wave 2 flagships (server-graded, private banks only)
    "bookkeeping-fundamentals-canada",
    "email-online-safety",
    "writing-simple-grant-application-canada",
    "workplace-writing-grammar-canada",
    // Wave 3 flagships (server-graded, private banks only)
    "everyday-math-numeracy",
    "project-management-basics",
    "sin-cra-getting-paid",
    "invoices-expenses-gst-canada",
    "everyday-work-english",
    // Wave 4 flagship (server-graded, private bank only)
    "powerpoint-basics-canada",
    // New courses 2026-12-07 (server-graded, private banks only)
    "ai-everyday-life-work",
    "learners-licence-reading-prep",
    "google-workspace-canada",
    "health-care-words-canada",
    "alberta-renting-tenant-rights",
    "alberta-health-care-basics",
    "adult-literacy-canada",
    "caec-prep-support",
    "alberta-workplace-rights",
    "money-basics-canada",
  ]) {
    const entry = examBanks.get(slug);
    assert.ok(entry && entry.bank.length >= 30, `M1: Flagship ${slug} must have a matching >=30 Q private exam bank`);
    const course = catalog.bySlug.get(slug);
    assert.strictEqual(entry.lessonCount, course.lessonCount, `M1: ${slug} exam bank lessonCount must match published course`);
  }
  assert.ok(!examBanks.has("scam-safe-online-canada"), "M1: Free guide must NOT have a paid exam bank");
  // Wave 3 + Wave 4 + Customer Service + Excel Level 2: every one of the 26 flagship courses ships server-graded with no public exam bank or answer key.
  const coursesDir = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "demos", "range-path", "data", "courses");
  let serverGradedCount = 0;
  for (const file of fs.readdirSync(coursesDir).filter((f) => f.endsWith(".json"))) {
    const pub = JSON.parse(fs.readFileSync(path.join(coursesDir, file), "utf8"));
    if (!examBanks.has(pub.slug)) continue;
    serverGradedCount++;
    assert.ok(pub.finalExam && pub.finalExam.serverGraded === true, `Wave 3: ${pub.slug} public JSON must be serverGraded`);
    assert.ok(!("bank" in pub.finalExam) && !("questions" in pub.finalExam), `Wave 3: ${pub.slug} public JSON must not carry an exam bank`);
    assert.ok(examBanks.get(pub.slug).bank.length >= 30, `Wave 3: ${pub.slug} private bank loaded`);
  }
  assert.strictEqual(serverGradedCount, 27, "Health-Care Words + Alberta Renting: all 27 flagship courses are server-graded with a private bank");

  // 6. Auth signup, weak password rejection, malformed JSON -> 400 (Minor 7)
  const badJson = await api("POST", "/api/auth/signup", "{broken json", { "Content-Type": "application/json" });
  assert.strictEqual(badJson.status, 400, "Minor 7: Malformed JSON must return 400");

  const weakPw = await api("POST", "/api/auth/signup", {
    fullName: "Jordan Patel",
    email: "jordan@example.ca",
    password: "password123",
  });
  assert.strictEqual(weakPw.status, 400, "Weak password should be rejected");

  const signup = await api("POST", "/api/auth/signup", {
    fullName: "Jordan Patel",
    email: "jordan@example.ca",
    password: "StrongPassword123!",
  });
  assert.strictEqual(signup.status, 201);
  const userId = signup.json.user.id;

  // B3: Authenticated but NOT enrolled -> Lesson 2 returns 403
  const l2Forbidden = await api("GET", "/courses/word-basics-canada/lesson-2/");
  assert.strictEqual(l2Forbidden.status, 403, "B3: Authenticated non-enrolled Lesson 2 must return 403");

  // 7. Single-course checkout + M3 Double-purchase prevention
  const cs = await api("POST", "/api/checkout/create-session", { courseSlug: "word-basics-canada" });
  assert.strictEqual(cs.status, 200);
  assert.ok(cs.json.sessionId);

  const comp = await api("POST", "/api/checkout/test-complete", { sessionId: cs.json.sessionId });
  assert.strictEqual(comp.status, 200);
  assert.strictEqual(comp.json.ok, true);

  // M3: Buying the same course again MUST be rejected (409)
  const dupPurchase = await api("POST", "/api/checkout/create-session", { courseSlug: "word-basics-canada" });
  assert.ok(dupPurchase.status === 400 || dupPurchase.status === 409, "M3: Double-purchase of enrolled course must be rejected");

  // B3: Now enrolled -> Lesson 2 returns 200!
  const l2Ok = await api("GET", "/courses/word-basics-canada/lesson-2/");
  assert.strictEqual(l2Ok.status, 200, "B3: Enrolled Lesson 2 must return 200");

  // 8. B7: Exam locked until ALL lessons are completed!
  const examLocked = await api("GET", "/api/courses/word-basics-canada/exam");
  assert.strictEqual(examLocked.status, 403, "B7: Exam must be locked before all lessons are complete");
  assert.strictEqual(examLocked.json.code, "LESSONS_INCOMPLETE");

  // NM5: Blind POST /api/me/progress without visiting lesson page MUST return 403 LESSON_NOT_VISITED
  const blindProg = await api("POST", "/api/me/progress", {
    courseSlug: "word-basics-canada",
    lessonNumber: 1,
    completed: true,
  });
  assert.strictEqual(blindProg.status, 403, "NM5: Unvisited lesson completion must return 403");
  assert.strictEqual(blindProg.json.code, "LESSON_NOT_VISITED");

  // Visit & complete all 14 lessons of word-basics-canada
  const wordCourse = catalog.bySlug.get("word-basics-canada");
  for (let i = 1; i <= wordCourse.lessonCount; i++) {
    const visit = await api("GET", `/courses/word-basics-canada/lesson-${i}/`);
    assert.strictEqual(visit.status, 200, `Lesson ${i} visit should return 200`);
    const p = await api("POST", "/api/me/progress", {
      courseSlug: "word-basics-canada",
      lessonNumber: i,
      completed: true,
    });
    assert.strictEqual(p.status, 200);
  }

  const progCheck = await api("GET", "/api/me/progress?course=word-basics-canada");
  assert.strictEqual(progCheck.status, 200);
  assert.strictEqual(progCheck.json.completedLessons.length, wordCourse.lessonCount, "GET /api/me/progress must return all completed lessons");

  // 9. B1: Server-side exam draw, NO partial-submit bypass, NO per-question oracle, attempt limit = 2
  const exam1 = await api("GET", "/api/courses/word-basics-canada/exam");
  assert.strictEqual(exam1.status, 200);
  assert.strictEqual(exam1.json.questions.length, 30);
  assert.strictEqual(exam1.json.attemptNumber, 1);
  assert.strictEqual(exam1.json.attemptLimit, 2);
  const examStr = JSON.stringify(exam1.json);
  assert.ok(!examStr.includes("answerHash") && !examStr.includes("correctAnswer"));

  const wordBank = examBanks.get("word-basics-canada").bank;
  const firstQ = exam1.json.questions[0];
  const firstRight = wordBank.find((q) => q.id === firstQ.id).correctAnswer;

  // Attempt 1: Partial submit (1 correct out of 30) MUST grade as 1/30 = 3% (FAIL!), NOT 1/1 = 100%!
  const partialFail = await api("POST", "/api/courses/word-basics-canada/exam/submit", {
    answers: { [firstQ.id]: firstRight },
  });
  assert.strictEqual(partialFail.status, 200);
  assert.strictEqual(partialFail.json.passed, false, "B1: Partial 1-question submit MUST NOT pass!");
  assert.strictEqual(partialFail.json.total, 30, "B1: Must grade against full 30-question draw");
  assert.strictEqual(partialFail.json.score, 1);
  assert.strictEqual(partialFail.json.attemptsRemaining, 1);
  assert.ok(!("details" in partialFail.json), "B1: Must NOT leak per-question right/wrong oracle");

  // NB1: Verify per-session choice shuffling on Word & Excel banks (Always-A must NOT reach 21/30 pass mark)
  let correctAtA = 0;
  for (const q of exam1.json.questions) {
    const trueAns = wordBank.find((b) => b.id === q.id).correctAnswer;
    if (q.choices[0] && q.choices[0].text === trueAns) correctAtA++;
  }
  assert.ok(correctAtA < 21, `NB1: Word shuffled choices must not put >=21/30 answers at position A (got ${correctAtA}/30)`);

  // Attempt 2: Full correct answers submitted by shuffled letter ID (A/B/C/D) -> PASS & issue certificate
  const exam2 = await api("GET", "/api/courses/word-basics-canada/exam");
  assert.strictEqual(exam2.status, 200);
  assert.strictEqual(exam2.json.attemptNumber, 2);
  const rightAnswers = {};
  for (const q of exam2.json.questions) {
    const trueAns = wordBank.find((b) => b.id === q.id).correctAnswer;
    const matchChoice = q.choices.find((c) => c.text === trueAns);
    assert.ok(matchChoice, `Question ${q.id} must include true answer among shuffled choices`);
    rightAnswers[q.id] = matchChoice.id;
  }
  const passRes = await api("POST", "/api/courses/word-basics-canada/exam/submit", { answers: rightAnswers });
  assert.strictEqual(passRes.status, 200);
  assert.strictEqual(passRes.json.passed, true);
  assert.strictEqual(passRes.json.score, 30);
  const certId = passRes.json.certificate.certId;

  // Attempt 3 after pass: returns alreadyPassed with existing cert (no new exam draw)
  const exam3 = await api("GET", "/api/courses/word-basics-canada/exam");
  assert.strictEqual(exam3.status, 200);
  assert.strictEqual(exam3.json.alreadyPassed, true);

  // Attempt limit (2) enforcement: enroll a second learner, complete every Outlook lesson, fail twice -> 3rd attempt MUST return 403 ATTEMPT_LIMIT_REACHED
  const savedJar = new Map(jar);
  jar = new Map();
  const s2 = await api("POST", "/api/auth/signup", {
    fullName: "Sam Tester",
    email: "sam@example.ca",
    password: "StrongPassword123!",
  });
  assert.strictEqual(s2.status, 201);
  const cs2 = await api("POST", "/api/checkout/create-session", { courseSlug: "outlook-workplace-email" });
  await api("POST", "/api/checkout/test-complete", { sessionId: cs2.json.sessionId });
  // Wave 2: Outlook is now the 14-lesson rebuild; use the published lesson count.
  const outlookLessons = catalog.bySlug.get("outlook-workplace-email").lessonCount;
  for (let i = 1; i <= outlookLessons; i++) {
    const v = await api("GET", `/courses/outlook-workplace-email/lesson-${i}/`);
    assert.strictEqual(v.status, 200);
    const pr = await api("POST", "/api/me/progress", { courseSlug: "outlook-workplace-email", lessonNumber: i, completed: true });
    assert.strictEqual(pr.status, 200);
  }
  const f1 = await api("GET", "/api/courses/outlook-workplace-email/exam");
  assert.strictEqual(f1.status, 200);
  // NB1: Clicking "A" on every single question MUST FAIL and NOT issue a certificate
  const alwaysA = {};
  for (const q of f1.json.questions) alwaysA[q.id] = "A";
  const s1 = await api("POST", "/api/courses/outlook-workplace-email/exam/submit", { answers: alwaysA });
  assert.strictEqual(s1.status, 200);
  assert.strictEqual(s1.json.passed, false, `NB1: Always-A submission MUST FAIL (got ${s1.json.score}/30)`);
  assert.ok(!s1.json.certificate, "NB1: Always-A submission must not issue a certificate");
  assert.strictEqual(s1.json.attemptsRemaining, 1);

  const f2 = await api("GET", "/api/courses/outlook-workplace-email/exam");
  assert.strictEqual(f2.status, 200);
  const s2sub = await api("POST", "/api/courses/outlook-workplace-email/exam/submit", { answers: {} });
  assert.strictEqual(s2sub.status, 200);
  assert.strictEqual(s2sub.json.passed, false);
  assert.strictEqual(s2sub.json.attemptsRemaining, 0);

  const f3 = await api("GET", "/api/courses/outlook-workplace-email/exam");
  assert.strictEqual(f3.status, 403, "B1: 3rd attempt after 2 failures MUST return 403 ATTEMPT_LIMIT_REACHED");
  assert.strictEqual(f3.json.code, "ATTEMPT_LIMIT_REACHED");

  // NB1: Explicit Always-A regression test on Word bank too (alongside Outlook & Excel)
  const csWord2 = await api("POST", "/api/checkout/create-session", { courseSlug: "word-basics-canada" });
  assert.strictEqual(csWord2.status, 200);
  // Test expired/already-owned dev checkout rejection too:
  const tcWord2 = await api("POST", "/api/checkout/test-complete", { sessionId: csWord2.json.sessionId });
  assert.strictEqual(tcWord2.status, 200);
  // Creating a fake pending dev session for an already-owned course must be rejected with 409 in test-complete
  db.prepare(
    "INSERT INTO checkout_sessions (session_id, user_id, course_slug, amount_cents, currency, mode, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).run("cs_test_already_owned_dev", s2.json.user.id, "word-basics-canada", 18900, "CAD", "dev_test", "pending", new Date().toISOString());
  const ownedDevRes = await api("POST", "/api/checkout/test-complete", { sessionId: "cs_test_already_owned_dev" });
  assert.strictEqual(ownedDevRes.status, 409, "Dev checkout simulator must reject already-owned course with 409");
  db.prepare("UPDATE checkout_sessions SET status = 'expired' WHERE session_id = ?").run("cs_test_already_owned_dev");
  const expiredDevRes = await api("POST", "/api/checkout/test-complete", { sessionId: "cs_test_already_owned_dev" });
  assert.strictEqual(expiredDevRes.status, 409, "Dev checkout simulator must reject expired session with 409");

  for (let i = 1; i <= wordCourse.lessonCount; i++) {
    const v = await api("GET", `/courses/word-basics-canada/lesson-${i}/`);
    assert.strictEqual(v.status, 200);
    const pr = await api("POST", "/api/me/progress", { courseSlug: "word-basics-canada", lessonNumber: i, completed: true });
    assert.strictEqual(pr.status, 200);
  }
  const wExam = await api("GET", "/api/courses/word-basics-canada/exam");
  assert.strictEqual(wExam.status, 200);
  const wordAlwaysA = {};
  for (const q of wExam.json.questions) wordAlwaysA[q.id] = "A";
  const wSub = await api("POST", "/api/courses/word-basics-canada/exam/submit", { answers: wordAlwaysA });
  assert.strictEqual(wSub.status, 200);
  assert.strictEqual(wSub.json.passed, false, `NB1: Word Always-A MUST FAIL (got ${wSub.json.score}/30)`);
  assert.ok(!wSub.json.certificate, "NB1: Word Always-A must not issue a certificate");
  jar = savedJar;

  // 10. M5: Password reset invalidates ALL prior reset tokens
  const r1 = await api("POST", "/api/auth/reset-request", { email: "jordan@example.ca" });
  const r2 = await api("POST", "/api/auth/reset-request", { email: "jordan@example.ca" });
  assert.ok(r1.json.devResetToken && r2.json.devResetToken);
  const rc2 = await api("POST", "/api/auth/reset-confirm", {
    token: r2.json.devResetToken,
    newPassword: "NewStrongPassword456!",
  });
  assert.strictEqual(rc2.status, 200);
  const rc1 = await api("POST", "/api/auth/reset-confirm", {
    token: r1.json.devResetToken,
    newPassword: "AnotherPassword789!",
  });
  assert.strictEqual(rc1.status, 400, "M5: Prior reset token must be invalidated after password reset");

  // Re-login with new password
  const relogin = await api("POST", "/api/auth/login", {
    email: "jordan@example.ca",
    password: "NewStrongPassword456!",
  });
  assert.strictEqual(relogin.status, 200);

  // 11. M10 & M12: Hardened Stripe webhook (reject bad JSON, bad currency, bad amount with 400; process refund clawback!)
  const badWhJson = "{bad-json";
  const wh1 = await api("POST", "/api/webhooks/stripe", badWhJson, {
    "Content-Type": "application/json",
    "stripe-signature": signStripe(badWhJson),
  });
  assert.strictEqual(wh1.status, 400, "M10: Malformed webhook JSON must return 400");

  // Create a bundle session first so checkout_sessions row exists
  const bCs = await api("POST", "/api/checkout/create-bundle-session", {
    courseSlugs: ["excel-basics-canada", "job-search-canada", "outlook-workplace-email"],
    councilSlug: "sample-calp",
  });
  assert.strictEqual(bCs.status, 200);

  // Wrong currency (usd instead of cad) -> 400
  const wrongCurrPayload = JSON.stringify({
    id: "evt_bad_currency",
    type: "checkout.session.completed",
    data: {
      object: {
        id: bCs.json.sessionId,
        payment_status: "paid",
        amount_total: 49900,
        currency: "usd",
        metadata: { user_id: String(userId), order_type: "bundle", course_slugs: "excel-basics-canada,job-search-canada,outlook-workplace-email", council_slug: "sample-calp" },
      },
    },
  });
  const whBadCurr = await api("POST", "/api/webhooks/stripe", wrongCurrPayload, {
    "Content-Type": "application/json",
    "stripe-signature": signStripe(wrongCurrPayload),
  });
  assert.strictEqual(whBadCurr.status, 400, "M10: Non-CAD webhook must return 400");

  // Wrong amount (100 cents instead of 49900) -> 400
  const wrongAmtPayload = JSON.stringify({
    id: "evt_bad_amt",
    type: "checkout.session.completed",
    data: {
      object: {
        id: bCs.json.sessionId,
        payment_status: "paid",
        amount_total: 100,
        currency: "cad",
        metadata: { user_id: String(userId), order_type: "bundle", course_slugs: "excel-basics-canada,job-search-canada,outlook-workplace-email", council_slug: "sample-calp" },
      },
    },
  });
  const whBadAmt = await api("POST", "/api/webhooks/stripe", wrongAmtPayload, {
    "Content-Type": "application/json",
    "stripe-signature": signStripe(wrongAmtPayload),
  });
  assert.strictEqual(whBadAmt.status, 400, "M10: Mismatched amount webhook must return 400");

  // NM1: Unpaid Stripe webhook (payment_status: "unpaid") must NOT enroll or credit council
  const unpaidPayload = JSON.stringify({
    id: "evt_unpaid_1",
    type: "checkout.session.completed",
    data: {
      object: {
        id: bCs.json.sessionId,
        payment_status: "unpaid",
        amount_total: 49900,
        currency: "cad",
        metadata: { user_id: String(userId), order_type: "bundle", course_slugs: "excel-basics-canada,job-search-canada,outlook-workplace-email", council_slug: "sample-calp" },
      },
    },
  });
  const whUnpaid = await api("POST", "/api/webhooks/stripe", unpaidPayload, {
    "Content-Type": "application/json",
    "stripe-signature": signStripe(unpaidPayload),
  });
  assert.strictEqual(whUnpaid.status, 200);
  assert.strictEqual(whUnpaid.json.ignored, "payment_not_paid", "NM1: Unpaid webhook must be ignored");
  const notEnrolledYet = await api("GET", "/courses/excel-basics-canada/projects/");
  assert.strictEqual(notEnrolledYet.status, 403, "NM1+NM2: Unpaid webhook must not grant access to /projects/");

  // Valid bundle webhook -> 200
  const goodBundlePayload = JSON.stringify({
    id: "evt_good_bundle",
    type: "checkout.session.completed",
    data: {
      object: {
        id: bCs.json.sessionId,
        payment_intent: "pi_bundle_refund_test_1",
        payment_status: "paid",
        amount_total: 49900,
        currency: "cad",
        metadata: { user_id: String(userId), order_type: "bundle", course_slugs: "excel-basics-canada,job-search-canada,outlook-workplace-email", council_slug: "sample-calp" },
      },
    },
  });
  const whGood = await api("POST", "/api/webhooks/stripe", goodBundlePayload, {
    "Content-Type": "application/json",
    "stripe-signature": signStripe(goodBundlePayload),
  });
  assert.strictEqual(whGood.status, 200);

  // NM4: Duplicate paid webhook for already-enrolled course (e.g. stale second Checkout tab) must NOT double-credit council
  db.prepare(
    "INSERT INTO checkout_sessions (session_id, user_id, course_slug, amount_cents, currency, mode, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).run("cs_test_stale_duplicate_999", userId, "word-basics-canada", 18900, "CAD", "stripe", "pending", new Date().toISOString());
  const dupPayload = JSON.stringify({
    id: "evt_dup_already_enrolled",
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_test_stale_duplicate_999",
        payment_intent: "pi_dup_999",
        payment_status: "paid",
        amount_total: 18900,
        currency: "cad",
        metadata: { user_id: String(userId), order_type: "single", course_slugs: "word-basics-canada", council_slug: "sample-calp" },
      },
    },
  });
  const whDup = await api("POST", "/api/webhooks/stripe", dupPayload, {
    "Content-Type": "application/json",
    "stripe-signature": signStripe(dupPayload),
  });
  assert.strictEqual(whDup.status, 200);
  assert.strictEqual(whDup.json.duplicateNeedsRefund, true, "NM4: Already-enrolled duplicate checkout must record duplicate_needs_refund");
  const dupOrderRow = db.prepare("SELECT status, council_cut_cents FROM orders WHERE stripe_session_id = ?").get("cs_test_stale_duplicate_999");
  assert.strictEqual(dupOrderRow.status, "duplicate_needs_refund", "NM4: Explicit duplicate_needs_refund order row must exist");
  assert.strictEqual(dupOrderRow.council_cut_cents, 0, "NM4: Duplicate order must have 0 council cut");

  // NM4: Starting a 3-course bundle when learner already owns ANY course must return 409
  const bundleOverlap = await api("POST", "/api/checkout/create-bundle-session", {
    courseSlugs: ["word-basics-canada", "everyday-computers-smartphones", "excel-basics-canada"],
  });
  assert.strictEqual(bundleOverlap.status, 409, "NM4: Bundle checkout with already-owned course must return 409");
  assert.ok(bundleOverlap.json.alreadyOwned.includes("word-basics-canada"));

  // NM4: Stale partial-overlap bundle webhook (owns word-basics-canada, not everyday-computers) must also record duplicate_needs_refund with 0 council cut
  db.prepare(
    "INSERT INTO checkout_sessions (session_id, user_id, course_slug, amount_cents, currency, mode, status, created_at, order_type, bundle_courses_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(
    "cs_test_partial_overlap_bundle",
    userId,
    "bundle-3",
    49900,
    "CAD",
    "stripe",
    "pending",
    new Date().toISOString(),
    "bundle",
    JSON.stringify(["word-basics-canada", "everyday-computers-smartphones", "job-search-canada"])
  );
  const partialOverlapPayload = JSON.stringify({
    id: "evt_partial_overlap_bundle",
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_test_partial_overlap_bundle",
        payment_intent: "pi_overlap_bundle_1",
        payment_status: "paid",
        amount_total: 49900,
        currency: "cad",
        metadata: {
          user_id: String(userId),
          order_type: "bundle",
          course_slugs: "word-basics-canada,everyday-computers-smartphones,job-search-canada",
          council_slug: "sample-calp",
        },
      },
    },
  });
  const whOverlap = await api("POST", "/api/webhooks/stripe", partialOverlapPayload, {
    "Content-Type": "application/json",
    "stripe-signature": signStripe(partialOverlapPayload),
  });
  assert.strictEqual(whOverlap.status, 200);
  assert.strictEqual(whOverlap.json.duplicateNeedsRefund, true, "NM4: Partial-overlap bundle webhook must record duplicate_needs_refund");

  // NB1: Always-A regression test on Excel bank too (learner owns excel-basics-canada from bundle)
  const excelCourse = catalog.bySlug.get("excel-basics-canada");
  for (let i = 1; i <= excelCourse.lessonCount; i++) {
    const v = await api("GET", `/courses/excel-basics-canada/lesson-${i}/`);
    assert.strictEqual(v.status, 200);
    const pr = await api("POST", "/api/me/progress", { courseSlug: "excel-basics-canada", lessonNumber: i, completed: true });
    assert.strictEqual(pr.status, 200);
  }
  const exExam = await api("GET", "/api/courses/excel-basics-canada/exam");
  assert.strictEqual(exExam.status, 200);
  const excelAlwaysA = {};
  for (const q of exExam.json.questions) excelAlwaysA[q.id] = "A";
  const exSub = await api("POST", "/api/courses/excel-basics-canada/exam/submit", { answers: excelAlwaysA });
  assert.strictEqual(exSub.status, 200);
  assert.strictEqual(exSub.json.passed, false, `NB1: Excel Always-A must FAIL (got ${exSub.json.score}/30)`);

  // NB2: Council Partner Portal (/api/council/my AND /api/council/me) + dashboard before refund
  grantCouncilAdmin(db, userId, "sample-calp", "readonly");
  const myCouncils = await api("GET", "/api/council/my");
  assert.strictEqual(myCouncils.status, 200, "NB2: /api/council/my must return 200 (not 404)");
  assert.ok(myCouncils.json.councils.some((c) => c.slug === "sample-calp"), "NB2: /api/council/my must list sample-calp");
  const meCouncils = await api("GET", "/api/council/me");
  assert.strictEqual(meCouncils.status, 200, "NB2: /api/council/me alias must also return 200");

  const dashBefore = await api("GET", "/api/council/sample-calp/dashboard");
  assert.strictEqual(dashBefore.status, 200);
  assert.strictEqual(dashBefore.json.summary.attributedOrders, 2, "NM4: Duplicate/overlap checkouts must not inflate order count");
  assert.strictEqual(dashBefore.json.summary.totalPayoutCents, 35000, "NM4: Duplicate/overlap checkouts must not double-credit council");
  assert.ok(
    dashBefore.json.enrollments.some((e) => e.courseTitle === "Microsoft Word Basics (Canada)"),
    "Minor 3: Council dashboard must include human courseTitle"
  );

  // Minor (Canadian local month grouping): Nov 30 evening MST (2026-12-01T02:00:00Z) must group into 2026-11
  db.prepare("UPDATE orders SET created_at = '2026-12-01T02:00:00.000Z' WHERE stripe_payment_intent = 'pi_bundle_refund_test_1'").run();
  const dashTz = await api("GET", "/api/council/sample-calp/dashboard");
  assert.ok(
    dashTz.json.monthlyLedger.some((m) => m.month === "2026-11"),
    `Council ledger must group 2026-12-01T02:00:00Z into 2026-11 (Alberta/Sask local), got ${JSON.stringify(dashTz.json.monthlyLedger)}`
  );

  // Minor (Cumulative partial refunds):
  // Partial 1: 50% (24950 of 49900) -> $250 cut becomes $125 (+ $100 Word = $225)
  const partialRefundPayload = JSON.stringify({
    id: "evt_bundle_partial_refund",
    type: "charge.refunded",
    data: { object: { payment_intent: "pi_bundle_refund_test_1", amount_refunded: 24950, refunded: false } },
  });
  const whPartial = await api("POST", "/api/webhooks/stripe", partialRefundPayload, {
    "Content-Type": "application/json",
    "stripe-signature": signStripe(partialRefundPayload),
  });
  assert.strictEqual(whPartial.status, 200);
  assert.strictEqual(whPartial.json.partial, true);
  const dashPartial = await api("GET", "/api/council/sample-calp/dashboard");
  assert.strictEqual(dashPartial.json.summary.totalPayoutCents, 22500, "Partial refund 1 (50%) must scale $250 cut to $125 (+ $100 Word = $225)");

  // Partial 2: 75% cumulative (37425 of 49900) -> $250 initial cut becomes $62.50 (+ $100 Word = $162.50), NOT compounded to $31.25!
  const partialRefundPayload2 = JSON.stringify({
    id: "evt_bundle_partial_refund_2",
    type: "charge.refunded",
    data: { object: { payment_intent: "pi_bundle_refund_test_1", amount_refunded: 37425, refunded: false } },
  });
  const whPartial2 = await api("POST", "/api/webhooks/stripe", partialRefundPayload2, {
    "Content-Type": "application/json",
    "stripe-signature": signStripe(partialRefundPayload2),
  });
  assert.strictEqual(whPartial2.status, 200);
  const dashPartial2 = await api("GET", "/api/council/sample-calp/dashboard");
  assert.strictEqual(dashPartial2.json.summary.totalPayoutCents, 16250, "Cumulative partial refund 2 (75%) must scale initial $250 to $62.50 (+ $100 Word = $162.50)");
  const excelStillActive = await api("GET", "/courses/excel-basics-canada/projects/");
  assert.strictEqual(excelStillActive.status, 200, "Partial refund must keep enrollment active");

  // M12: Full refund webhook claws back remaining council cut & revokes bundle enrollments
  const refundPayload = JSON.stringify({
    id: "evt_bundle_refunded",
    type: "charge.refunded",
    data: { object: { payment_intent: "pi_bundle_refund_test_1", amount_refunded: 49900, refunded: true } },
  });
  const whRefund = await api("POST", "/api/webhooks/stripe", refundPayload, {
    "Content-Type": "application/json",
    "stripe-signature": signStripe(refundPayload),
  });
  assert.strictEqual(whRefund.status, 200);
  const dashAfter = await api("GET", "/api/council/sample-calp/dashboard");
  assert.strictEqual(dashAfter.json.summary.attributedOrders, 1, "M12: Refunded order removed from paid order count");
  assert.strictEqual(dashAfter.json.summary.totalPayoutCents, 10000, "M12: Council payout clawed back to $100");
  const excelRevoked = await api("GET", "/courses/excel-basics-canada/projects/");
  assert.strictEqual(excelRevoked.status, 403, "M12: Full refund must revoke bundle enrollment");

  // 12. Public Certificate Verification (unauthenticated)
  jar.clear();
  const verify = await api("GET", `/api/certificates/${encodeURIComponent(certId)}`);
  assert.strictEqual(verify.status, 200);
  assert.strictEqual(verify.json.verified, true);

  // 13. Backup script (Minor 12: mode 0600)
  const bakOut = execFileSync(
    path.resolve("scripts/backup-sqlite.sh"),
    [],
    { env: { ...process.env, LEARNHERE_DB_PATH: tmpDb, BACKUP_DIR: tmpBackupDir }, encoding: "utf8" }
  );
  assert.ok(bakOut.includes("Backup verified and written:"), bakOut);
  const gzFiles = fs.readdirSync(tmpBackupDir).filter((f) => f.endsWith(".sqlite.gz"));
  assert.strictEqual(gzFiles.length, 1);
  const mode = fs.statSync(path.join(tmpBackupDir, gzFiles[0])).mode & 0o777;
  assert.strictEqual(mode, 0o600, `Minor 12: Backup file mode must be 0600, got ${mode.toString(8)}`);

  // Exam-bank leak guard: the clean site passes and every known leak variant fails (QA 2026-12-15).
  execFileSync(process.execPath, [path.join(path.dirname(new URL(import.meta.url).pathname), "..", "demos", "range-path", "tools", "bank-guard-test.mjs")], { stdio: "inherit" });

  console.log("ALL 13 QA-HARDENED END-TO-END TESTS PASSED (B1-B7, M1-M12, MINORS):", {
    certId,
    coursesLoaded: health.json.coursesLoaded,
    payoutAfterRefundCad: `$${(dashAfter.json.summary.totalPayoutCents / 100).toFixed(2)}`,
    backupMode: "0600",
  });
} finally {
  server.close();
  for (const suffix of ["", "-wal", "-shm"]) {
    if (fs.existsSync(tmpDb + suffix)) fs.unlinkSync(tmpDb + suffix);
    if (fs.existsSync(tmpDb + ".fail.sqlite" + suffix)) fs.unlinkSync(tmpDb + ".fail.sqlite" + suffix);
    if (fs.existsSync(tmpDb + ".fail2.sqlite" + suffix)) fs.unlinkSync(tmpDb + ".fail2.sqlite" + suffix);
  }
  fs.rmSync(tmpBackupDir, { recursive: true, force: true });
}
