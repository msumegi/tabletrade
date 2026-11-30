#!/usr/bin/env node
import assert from "assert";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { createLearnHereServer } from "./server.mjs";
import { getFinalExamBank } from "./exam.mjs";

const tmpDb = path.join(os.tmpdir(), `learnhere-test-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`);
const webhookSecret = "whsec_test_local_secret_12345";
const sessionSecret = "session_test_secret_abcdef";

const { server, catalog } = createLearnHereServer({
  dbPath: tmpDb,
  sessionSecret,
  stripeWebhookSecret: webhookSecret,
  stripeSecretKey: "",
  devMode: "1",
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

let cookie = "";

async function api(method, urlPath, body = null, extraHeaders = {}) {
  const headers = { ...extraHeaders };
  if (cookie) headers.Cookie = cookie;
  let payload;
  if (body !== null && typeof body === "object" && !extraHeaders["Content-Type"]) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  } else if (typeof body === "string") {
    payload = body;
  }
  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body: payload });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) {
    const pair = setCookie.split(";")[0];
    if (pair.endsWith("=")) cookie = "";
    else cookie = pair;
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-json
  }
  return { status: res.status, json, text };
}

try {
  // 1. Health & Catalog
  const health = await api("GET", "/api/health");
  assert.strictEqual(health.status, 200);
  assert.strictEqual(health.json.ok, true);
  assert.strictEqual(health.json.currency, "CAD");
  assert.strictEqual(health.json.flagshipPriceCents, 18900);
  assert.strictEqual(health.json.checkoutMode, "local_test");

  const cat = await api("GET", "/api/catalog");
  assert.strictEqual(cat.status, 200);
  const excel = cat.json.courses.find((c) => c.slug === "excel-basics-canada");
  assert.ok(excel && excel.isFlagship && excel.priceCents === 18900 && excel.priceFormatted === "CA$189");

  // 2. Auth: Signup, Me, Logout, Login, Password Reset
  const signup = await api("POST", "/api/auth/signup", {
    fullName: "Jordan Patel",
    email: "jordan@example.ca",
    password: "StrongPassword123",
  });
  assert.strictEqual(signup.status, 201);
  assert.strictEqual(signup.json.user.email, "jordan@example.ca");

  const me1 = await api("GET", "/api/auth/me");
  assert.strictEqual(me1.status, 200);
  assert.strictEqual(me1.json.user.fullName, "Jordan Patel");

  // Access before enrollment: locked for flagship
  const accBefore = await api("GET", "/api/courses/excel-basics-canada/access");
  assert.strictEqual(accBefore.json.enrolled, false);

  const examBefore = await api("GET", "/api/courses/excel-basics-canada/exam");
  assert.strictEqual(examBefore.status, 403);

  // Logout & Password Reset
  const logout = await api("POST", "/api/auth/logout");
  assert.strictEqual(logout.status, 200);
  const meOut = await api("GET", "/api/auth/me");
  assert.strictEqual(meOut.json.user, null);

  const resetReq = await api("POST", "/api/auth/reset-request", { email: "jordan@example.ca" });
  assert.strictEqual(resetReq.status, 200);
  assert.ok(resetReq.json.devResetToken, "devResetToken should be returned in devMode");

  const resetDone = await api("POST", "/api/auth/reset-confirm", {
    token: resetReq.json.devResetToken,
    newPassword: "NewStrongPassword456",
  });
  assert.strictEqual(resetDone.status, 200);

  const badLogin = await api("POST", "/api/auth/login", {
    email: "jordan@example.ca",
    password: "StrongPassword123",
  });
  assert.strictEqual(badLogin.status, 401);

  const goodLogin = await api("POST", "/api/auth/login", {
    email: "jordan@example.ca",
    password: "NewStrongPassword456",
  });
  assert.strictEqual(goodLogin.status, 200);
  const userId = goodLogin.json.user.id;

  // 3. Local Test Checkout -> Enrollment & Receipt
  const cs = await api("POST", "/api/checkout/create-session", { courseSlug: "excel-basics-canada" });
  assert.strictEqual(cs.status, 200);
  assert.strictEqual(cs.json.mode, "local_test");
  assert.ok(cs.json.sessionId.startsWith("cs_test_local_"));

  const ts = await api("GET", `/api/checkout/test-session?session=${encodeURIComponent(cs.json.sessionId)}`);
  assert.strictEqual(ts.status, 200);
  assert.strictEqual(ts.json.amountCents, 18900);

  const comp = await api("POST", "/api/checkout/test-complete", { sessionId: cs.json.sessionId });
  assert.strictEqual(comp.status, 200);
  assert.ok(comp.json.receiptNumber.startsWith("LH-REC-"));

  // 4. Stripe Webhook HMAC-SHA256 verification (positive & negative) for Word Basics
  const stripeEvent = JSON.stringify({
    id: "evt_test_word_1",
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_stripe_test_word_1",
        payment_status: "paid",
        amount_total: 18900,
        currency: "cad",
        metadata: { user_id: String(userId), course_slug: "word-basics-canada" },
      },
    },
  });
  const badWebhook = await api("POST", "/api/webhooks/stripe", stripeEvent, {
    "Content-Type": "application/json",
    "stripe-signature": "t=12345,v1=deadbeef",
  });
  assert.strictEqual(badWebhook.status, 400);

  const nowSec = Math.floor(Date.now() / 1000);
  const sigHex = crypto
    .createHmac("sha256", webhookSecret)
    .update(`${nowSec}.${stripeEvent}`, "utf8")
    .digest("hex");
  const goodWebhook = await api("POST", "/api/webhooks/stripe", stripeEvent, {
    "Content-Type": "application/json",
    "stripe-signature": `t=${nowSec},v1=${sigHex}`,
  });
  assert.strictEqual(goodWebhook.status, 200);

  // Verify both courses now enrolled
  const myCourses = await api("GET", "/api/me/courses");
  assert.strictEqual(myCourses.status, 200);
  assert.strictEqual(myCourses.json.courses.length, 2);

  // 5. Lesson progress sync
  const prog = await api("POST", "/api/me/progress", {
    courseSlug: "word-basics-canada",
    lessonNumber: 2,
    completed: true,
  });
  assert.strictEqual(prog.status, 200);

  // 6. Server-side Exam: ZERO answer key / hash leakage
  const exam = await api("GET", "/api/courses/word-basics-canada/exam");
  assert.strictEqual(exam.status, 200);
  assert.ok(exam.json.questions.length > 0);
  const examStr = JSON.stringify(exam.json);
  assert.ok(!examStr.includes("answerHash"), "exam payload must NEVER contain answerHash");
  assert.ok(!examStr.includes("correctAnswer"), "exam payload must NEVER contain correctAnswer");
  assert.ok(!examStr.includes('"answer"'), "exam payload must NEVER contain answer");

  // 7. Exam fail attempt -> no certificate
  const wrongAnswers = {};
  const bank = getFinalExamBank(catalog.bySlug.get("word-basics-canada"));
  for (const q of exam.json.questions) {
    const fullQ = bank.find((b) => b.id === q.id);
    const wrong = q.choices.find((c) => c.id !== fullQ.correctAnswer);
    wrongAnswers[q.id] = wrong ? wrong.id : "Z";
  }
  const failRes = await api("POST", "/api/courses/word-basics-canada/exam/submit", { answers: wrongAnswers });
  assert.strictEqual(failRes.status, 200);
  assert.strictEqual(failRes.json.passed, false);
  assert.strictEqual(failRes.json.certificate, null);

  // 8. Exam pass attempt -> real verifiable certificate issued
  const rightAnswers = {};
  for (const q of exam.json.questions) {
    const fullQ = bank.find((b) => b.id === q.id);
    rightAnswers[q.id] = fullQ.correctAnswer;
  }
  const passRes = await api("POST", "/api/courses/word-basics-canada/exam/submit", { answers: rightAnswers });
  assert.strictEqual(passRes.status, 200);
  assert.strictEqual(passRes.json.passed, true);
  assert.strictEqual(passRes.json.percent, 100);
  assert.ok(passRes.json.certificate && passRes.json.certificate.certId.startsWith("LH-"));

  // 9. Public Certificate Verification (unauthenticated!)
  cookie = "";
  const certId = passRes.json.certificate.certId;
  const verify = await api("GET", `/api/certificates/${encodeURIComponent(certId)}`);
  assert.strictEqual(verify.status, 200);
  assert.strictEqual(verify.json.verified, true);
  assert.strictEqual(verify.json.learnerName, "Jordan Patel");
  assert.strictEqual(verify.json.courseSlug, "word-basics-canada");
  assert.strictEqual(verify.json.accredited, false);

  const badVerify = await api("GET", "/api/certificates/LH-2026-FAKE99");
  assert.strictEqual(badVerify.status, 404);
  assert.strictEqual(badVerify.json.verified, false);

  console.log("ALL 9 END-TO-END PHASE 1 SERVER TESTS PASSED:", {
    certId,
    receipt: comp.json.receiptNumber,
    wordExamQuestions: exam.json.questions.length,
  });
} finally {
  server.close();
  for (const suffix of ["", "-wal", "-shm"]) {
    if (fs.existsSync(tmpDb + suffix)) fs.unlinkSync(tmpDb + suffix);
  }
}
