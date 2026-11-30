#!/usr/bin/env node
import assert from "assert";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { createLearnHereServer } from "./server.mjs";
import { getFinalExamBank } from "./exam.mjs";
import { grantCouncilAdmin } from "./councils.mjs";

const tmpDb = path.join(os.tmpdir(), `learnhere-p2-test-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`);
const tmpBackupDir = path.join(os.tmpdir(), `learnhere-p2-bak-${Date.now()}`);
const webhookSecret = "whsec_test_local_secret_12345";
const sessionSecret = "session_test_secret_abcdef";

const { server, db, catalog } = createLearnHereServer({
  dbPath: tmpDb,
  sessionSecret,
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
  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body: payload });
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
  return { status: res.status, json, text };
}

try {
  // 1. Health & Councils
  const health = await api("GET", "/api/health");
  assert.strictEqual(health.status, 200);
  assert.strictEqual(health.json.service, "learnhere-phase2");
  assert.strictEqual(health.json.flagshipPriceCents, 18900);
  assert.strictEqual(health.json.bundlePriceCents, 49900);
  assert.strictEqual(health.json.defaultCouncilCutCents, 10000);
  assert.strictEqual(health.json.councilsLoaded, 3);

  // 2. Branded Council Storefronts (/c/paintearth, /c/stettler, /c/castor)
  for (const slug of ["paintearth", "stettler", "castor"]) {
    const page = await api("GET", `/c/${slug}`);
    assert.strictEqual(page.status, 200, `/c/${slug} should return 200`);
    assert.ok(!/ed2go/i.test(page.text), `/c/${slug} must not mention Ed2Go`);
    assert.ok(page.text.includes("compared with American course providers"));
  }
  // Visit Paintearth last so lh_ref=paintearth cookie is active
  const pe = await api("GET", "/c/paintearth");
  assert.strictEqual(pe.status, 200);
  assert.strictEqual(jar.get("lh_ref"), "paintearth");

  // 3. Learner Signup & Paintearth-attributed Single Course Purchase (CA$189 -> CA$100 council cut)
  const signup = await api("POST", "/api/auth/signup", {
    fullName: "Jordan Patel",
    email: "jordan@example.ca",
    password: "StrongPassword123",
  });
  assert.strictEqual(signup.status, 201);
  const userId = signup.json.user.id;

  const cs = await api("POST", "/api/checkout/create-session", { courseSlug: "word-basics-canada" });
  assert.strictEqual(cs.status, 200);
  assert.strictEqual(cs.json.councilSlug, "paintearth");

  const comp = await api("POST", "/api/checkout/test-complete", { sessionId: cs.json.sessionId });
  assert.strictEqual(comp.status, 200);
  assert.strictEqual(comp.json.councilSlug, "paintearth");
  assert.strictEqual(comp.json.councilCutCents, 10000);

  // 4. Server-side Exam Pass & Real Verifiable Certificate (attributed to Paintearth!)
  const exam = await api("GET", "/api/courses/word-basics-canada/exam");
  assert.strictEqual(exam.status, 200);
  const examStr = JSON.stringify(exam.json);
  assert.ok(!examStr.includes("answerHash") && !examStr.includes("correctAnswer"));

  const { bank, source } = getFinalExamBank(catalog.bySlug.get("word-basics-canada"), "/workspace/handoffs/learnhere-private");
  assert.strictEqual(source, "private_questions_md");
  const rightAnswers = {};
  for (const q of exam.json.questions) {
    rightAnswers[q.id] = bank.find((b) => b.id === q.id).correctAnswer;
  }
  const passRes = await api("POST", "/api/courses/word-basics-canada/exam/submit", { answers: rightAnswers });
  assert.strictEqual(passRes.status, 200);
  assert.strictEqual(passRes.json.passed, true);
  const certId = passRes.json.certificate.certId;

  // 5. 3-Course Bundle Checkout (CA$499 CAD) via Local Test Mode (attributed to Paintearth)
  const badBundle = await api("POST", "/api/checkout/create-bundle-session", {
    courseSlugs: ["excel-basics-canada", "job-search-canada"],
  });
  assert.strictEqual(badBundle.status, 400);

  const bundleCs = await api("POST", "/api/checkout/create-bundle-session", {
    courseSlugs: ["excel-basics-canada", "job-search-canada", "outlook-workplace-email"],
    councilSlug: "paintearth",
  });
  assert.strictEqual(bundleCs.status, 200);
  assert.strictEqual(bundleCs.json.orderType, "bundle");

  const bundleComp = await api("POST", "/api/checkout/test-complete", { sessionId: bundleCs.json.sessionId });
  assert.strictEqual(bundleComp.status, 200);
  assert.strictEqual(bundleComp.json.enrolledCourses.length, 3);
  assert.strictEqual(bundleComp.json.councilCutCents, 25000);

  // 6. Stripe Webhook HMAC-SHA256 for 3-Course Bundle attributed to Stettler
  const bundleWebhookPayload = JSON.stringify({
    id: "evt_bundle_stettler_1",
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_stripe_bundle_stettler_1",
        payment_status: "paid",
        amount_total: 49900,
        currency: "cad",
        metadata: {
          user_id: String(userId),
          order_type: "bundle",
          course_slugs: "everyday-computers-smartphones,excel-basics-canada,word-basics-canada",
          council_slug: "stettler",
        },
      },
    },
  });
  const nowSec = Math.floor(Date.now() / 1000);
  const sigHex = crypto
    .createHmac("sha256", webhookSecret)
    .update(`${nowSec}.${bundleWebhookPayload}`, "utf8")
    .digest("hex");
  const wh = await api("POST", "/api/webhooks/stripe", bundleWebhookPayload, {
    "Content-Type": "application/json",
    "stripe-signature": `t=${nowSec},v1=${sigHex}`,
  });
  assert.strictEqual(wh.status, 200);

  // 7. Council Partner Portal Authorization & Ledger Reporting
  // Before grant -> 403
  const forbiddenDash = await api("GET", "/api/council/paintearth/dashboard");
  assert.strictEqual(forbiddenDash.status, 403);

  // Grant read-only partner access to Paintearth
  grantCouncilAdmin(db, userId, "paintearth", "readonly");
  const dash = await api("GET", "/api/council/paintearth/dashboard");
  assert.strictEqual(dash.status, 200);
  assert.strictEqual(dash.json.council.slug, "paintearth");
  assert.strictEqual(dash.json.summary.attributedOrders, 2); // 1 single + 1 bundle
  assert.strictEqual(dash.json.summary.attributedEnrollments, 4); // word + 3 bundle courses
  assert.strictEqual(dash.json.summary.completions, 1); // word cert
  assert.strictEqual(dash.json.summary.grossCents, 18900 + 49900);
  assert.strictEqual(dash.json.summary.totalPayoutCents, 10000 + 25000);
  assert.strictEqual(dash.json.monthlyLedger.length, 1);
  assert.strictEqual(dash.json.monthlyLedger[0].payoutCents, 35000);

  // Still forbidden for Stettler (isolated per council!)
  const stillForbidden = await api("GET", "/api/council/stettler/dashboard");
  assert.strictEqual(stillForbidden.status, 403);

  // Downloadable Monthly Ledger CSV
  const csvRes = await api("GET", "/api/council/paintearth/ledger.csv");
  assert.strictEqual(csvRes.status, 200);
  assert.ok(csvRes.text.includes("month,council_slug,orders,single_orders,bundle_orders,gross_cad,council_payout_cad,status"));
  assert.ok(csvRes.text.includes("paintearth,2,1,1,688.00,350.00,accrued"));

  // 8. Public Certificate Verification (unauthenticated)
  jar.clear();
  const verify = await api("GET", `/api/certificates/${encodeURIComponent(certId)}`);
  assert.strictEqual(verify.status, 200);
  assert.strictEqual(verify.json.verified, true);

  // 9. Test Configurable CA$90/sale cut on a second ephemeral server instance
  const tmpDb90 = tmpDb + ".90.sqlite";
  const srv90 = createLearnHereServer({
    dbPath: tmpDb90,
    sessionSecret,
    stripeSecretKey: "",
    devMode: "1",
    councilCutCents: 9000,
  });
  await new Promise((resolve) => srv90.server.listen(0, "127.0.0.1", resolve));
  const p90 = srv90.server.address().port;
  const h90 = await (await fetch(`http://127.0.0.1:${p90}/api/health`)).json();
  assert.strictEqual(h90.defaultCouncilCutCents, 9000);
  srv90.server.close();
  for (const suffix of ["", "-wal", "-shm"]) {
    if (fs.existsSync(tmpDb90 + suffix)) fs.unlinkSync(tmpDb90 + suffix);
  }

  // 10. Test scripts/backup-sqlite.sh on the live SQLite DB
  const bakOut = execFileSync(
    path.resolve("scripts/backup-sqlite.sh"),
    [],
    { env: { ...process.env, LEARNHERE_DB_PATH: tmpDb, BACKUP_DIR: tmpBackupDir }, encoding: "utf8" }
  );
  assert.ok(bakOut.includes("Backup verified and written:"), bakOut);
  const gzFiles = fs.readdirSync(tmpBackupDir).filter((f) => f.endsWith(".sqlite.gz"));
  assert.strictEqual(gzFiles.length, 1);

  console.log("ALL 10 PHASE 1 + PHASE 2 END-TO-END TESTS PASSED:", {
    certId,
    paintearthOrders: dash.json.summary.attributedOrders,
    paintearthPayoutCad: `$${(dash.json.summary.totalPayoutCents / 100).toFixed(2)}`,
    backupFile: gzFiles[0],
  });
} finally {
  server.close();
  for (const suffix of ["", "-wal", "-shm"]) {
    if (fs.existsSync(tmpDb + suffix)) fs.unlinkSync(tmpDb + suffix);
  }
  fs.rmSync(tmpBackupDir, { recursive: true, force: true });
}
