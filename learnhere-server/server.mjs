#!/usr/bin/env node
import http from "http";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { openDatabase, getOrCreateMetaSecret } from "./db.mjs";
import {
  isWeakPassword,
  hashPassword,
  verifyPassword,
  dummyPasswordWork,
  createSession,
  getSessionUser,
  deleteSession,
  makeSessionCookie,
  clearSessionCookie,
  createResetToken,
  consumeResetToken,
  sendPasswordResetEmail,
  createRateLimiter,
} from "./auth.mjs";
import {
  loadCourseCatalog,
  loadPrivateExamBanksAtStartup,
  getOrCreateExamSession,
  gradeExamAndIssueCertificate,
  verifyCertificateById,
} from "./exam.mjs";
import {
  verifyStripeSignature,
  createStripeCheckoutSession,
  recordPaidOrderAndEnrollment,
  recordOrderRefund,
  expireStripeCheckoutSession,
  createStripeRefund,
  recordDuplicateOrderNeedsRefund,
} from "./stripe.mjs";
import {
  seedCouncils,
  getCouncilBySlug,
  listActiveCouncils,
  effectiveCouncilCut,
  parseRefCookie,
  makeRefCookie,
  grantCouncilAdmin,
  getUserCouncils,
  userHasCouncilAccess,
  getCouncilDashboard,
  renderCouncilLedgerCsv,
  renderCouncilStorefrontHtml,
} from "./councils.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pdf": "application/pdf",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
};

function isPlaceholderSecret(val) {
  const s = String(val || "").trim();
  if (s.length < 32) return true;
  return /change[-_]?me|replace[-_]?with|example|placeholder|your[-_]?secret/i.test(s);
}

function readRawBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function readJsonBody(req) {
  const raw = await readRawBody(req);
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      const err = new Error("Request body must be a JSON object.");
      err.status = 400;
      throw err;
    }
    return parsed;
  } catch (e) {
    if (e.status === 400) throw e;
    const err = new Error("Malformed JSON request body.");
    err.status = 400;
    throw err;
  }
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  res.end(body);
}

function validateEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim());
}

function escHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderPaywallHtml({ course, signedIn, targetPath }) {
  const title = course ? course.title : "Paid course content";
  const slug = course ? course.slug : "";
  const enrolUrl = slug ? `/courses/${encodeURIComponent(slug)}/` : "/courses/";
  const loginUrl = `/account/?next=${encodeURIComponent(targetPath || enrolUrl)}`;
  return `<!DOCTYPE html>
<html lang="en-CA">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Enrolment required · ${escHtml(title)} · LearnHere</title>
  <link rel="stylesheet" href="/assets/site.css?v=24">
  <link rel="stylesheet" href="/assets/phase1.css?v=2">
</head>
<body>
  <main id="main" style="max-width:44rem;margin:3rem auto;padding:0 1.25rem;">
    <section class="p1-panel">
      <p class="p1-badge">Enrolment required</p>
      <h1>${escHtml(title)}</h1>
      <p>${
        signedIn
          ? "Your account is not enrolled in this course yet. Lesson 1 is free to preview; enrol in the full course (CA$189 CAD) or a 3-course bundle (CA$499 CAD) to unlock all lessons, practice workbooks, and the server-graded final exam."
          : "Sign in to your enrolled LearnHere account, or preview Lesson 1 free and enrol (CA$189 CAD) to unlock all lessons, practice workbooks, and the server-graded final exam."
      }</p>
      <p class="p1-btn-row">
        <a class="btn" href="${escHtml(enrolUrl)}">View course &amp; enrol</a>
        ${signedIn ? "" : `<a class="btn btn-secondary" href="${escHtml(loginUrl)}">Sign in</a>`}
        ${slug ? `<a class="btn btn-secondary" href="/courses/${escHtml(slug)}/lesson-1/">Preview Lesson 1 free</a>` : ""}
      </p>
    </section>
  </main>
</body>
</html>`;
}

export function createLearnHereServer(overrides = {}) {
  const demoRoot = overrides.demoRoot || path.join(REPO_ROOT, "demos", "range-path");
  const dbPath = overrides.dbPath || process.env.LEARNHERE_DB_PATH || "/tmp/learnhere-phase2.sqlite";
  const privateDir =
    overrides.privateDir ||
    process.env.LEARNHERE_PRIVATE_DIR ||
    "/workspace/handoffs/learnhere-private";
  const devMode = String(overrides.devMode ?? process.env.LEARNHERE_DEV_MODE ?? "0") === "1";

  const priceCents = Number(overrides.priceCents ?? process.env.LEARNHERE_PRICE_CENTS ?? 18900);
  const bundlePriceCents = Number(
    overrides.bundlePriceCents ?? process.env.LEARNHERE_BUNDLE_PRICE_CENTS ?? 49900
  );
  const defaultCouncilCutCents = Number(
    overrides.councilCutCents ?? process.env.LEARNHERE_COUNCIL_CUT_CENTS ?? 10000
  );
  const defaultBundleCouncilCutCents = Number(
    overrides.bundleCouncilCutCents ?? process.env.LEARNHERE_BUNDLE_COUNCIL_CUT_CENTS ?? 25000
  );
  const stripeSecretKey = overrides.stripeSecretKey ?? process.env.STRIPE_SECRET_KEY ?? "";
  const stripeWebhookSecret = overrides.stripeWebhookSecret ?? process.env.STRIPE_WEBHOOK_SECRET ?? "";
  const resendApiKey = overrides.resendApiKey ?? process.env.LEARNHERE_RESEND_API_KEY ?? "";
  const emailFrom = overrides.emailFrom ?? process.env.LEARNHERE_EMAIL_FROM ?? "";
  const baseUrlEnv = overrides.baseUrl ?? process.env.LEARNHERE_BASE_URL ?? "";

  const db = openDatabase(dbPath);
  seedCouncils(db, overrides.councilsFile);

  // B5: Enforce persistent secrets outside dev mode; persist stable dev secrets in SQLite in dev mode
  const rawSessionSecret = overrides.sessionSecret ?? process.env.LEARNHERE_SESSION_SECRET ?? "";
  const rawCertSecret = overrides.certSecret ?? process.env.LEARNHERE_CERT_SECRET ?? rawSessionSecret;

  let sessionSecret;
  let certSecret;
  if (!devMode) {
    if (isPlaceholderSecret(rawSessionSecret)) {
      db.close();
      throw new Error(
        "LEARNHERE_SESSION_SECRET must be set to a non-placeholder secret of at least 32 characters when LEARNHERE_DEV_MODE is off."
      );
    }
    if (isPlaceholderSecret(rawCertSecret)) {
      db.close();
      throw new Error(
        "LEARNHERE_CERT_SECRET must be set to a non-placeholder secret of at least 32 characters when LEARNHERE_DEV_MODE is off."
      );
    }
    sessionSecret = rawSessionSecret;
    certSecret = rawCertSecret;
  } else {
    sessionSecret = !isPlaceholderSecret(rawSessionSecret)
      ? rawSessionSecret
      : getOrCreateMetaSecret(db, "dev_session_secret");
    certSecret = !isPlaceholderSecret(rawCertSecret)
      ? rawCertSecret
      : getOrCreateMetaSecret(db, "dev_cert_secret");
  }

  const catalog = loadCourseCatalog(path.join(demoRoot, "data", "courses"));
  // M1: Load version-pinned private exam banks ONCE at startup (no mtime hot reload)
  const examBanks = loadPrivateExamBanksAtStartup(catalog, privateDir);
  const loginLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxAttempts: 10 });

  function requestBaseUrl(req) {
    if (baseUrlEnv) return baseUrlEnv.replace(/\/+$/, "");
    const proto =
      req.headers["x-forwarded-proto"] === "https" || (req.socket && req.socket.encrypted)
        ? "https"
        : "http";
    const host = req.headers.host || "127.0.0.1:4173";
    return `${proto}://${host}`;
  }

  function isHttpsRequest(req) {
    return requestBaseUrl(req).startsWith("https://");
  }

  function isOriginAllowed(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    try {
      const o = new URL(origin);
      const expected = new URL(requestBaseUrl(req));
      return o.origin === expected.origin;
    } catch {
      return false;
    }
  }

  function isUserEnrolled(userId, courseSlug) {
    const row = db
      .prepare("SELECT id FROM enrollments WHERE user_id = ? AND course_slug = ?")
      .get(userId, courseSlug);
    return Boolean(row);
  }

  async function expireSupersedingSessions(userId, enrolledSlugs, winningSessionId = "") {
    const slugSet = new Set(enrolledSlugs || []);
    const openRows = db
      .prepare("SELECT session_id, course_slug, order_type, bundle_courses_json FROM checkout_sessions WHERE user_id = ? AND status = 'pending'")
      .all(userId);
    for (const row of openRows) {
      if (winningSessionId && row.session_id === winningSessionId) continue;
      let overlaps = false;
      if (row.order_type === "bundle" && row.bundle_courses_json) {
        try {
          const arr = JSON.parse(row.bundle_courses_json);
          if (Array.isArray(arr) && arr.some((s) => slugSet.has(s))) overlaps = true;
        } catch {}
      } else if (slugSet.has(row.course_slug)) {
        overlaps = true;
      }
      if (!overlaps) continue;
      db.prepare("UPDATE checkout_sessions SET status = 'expired' WHERE session_id = ?").run(row.session_id);
      if (stripeSecretKey) {
        await expireStripeCheckoutSession(stripeSecretKey, row.session_id);
      }
    }
  }

  function resolveCouncilForRequest(req, bodyCouncilSlug) {
    const candidate = bodyCouncilSlug || parseRefCookie(req);
    if (!candidate) return null;
    return getCouncilBySlug(db, candidate);
  }

  function serveStatic(req, res, pathname) {
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      res.writeHead(400);
      res.end("Bad request");
      return;
    }

    if (decoded.includes("\0") || decoded.includes("..")) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    // NM3: Normalize path (posix normalize, strip trailing slashes, lowercase) BEFORE blocklist checks
    const normPath = path.posix.normalize(decoded.replace(/\\/g, "/"));
    const trimmedLower = normPath.replace(/\/+$/, "").toLowerCase() || "/";

    // B2 + NM3: Block static access to internal data, tools, README, admin, and dotfiles (including trailing-slash variants)
    if (
      /^\/(data|tools|admin)(\/|$)/.test(trimmedLower) ||
      /^\/readme\.md(\/|$)/.test(trimmedLower) ||
      /(^|\/)\./.test(trimmedLower)
    ) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    // Minor 9: Hide /checkout/test/ when dev mode is off
    if (!devMode && /^\/checkout\/test(\/|$)/.test(trimmedLower)) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    // B3 + NM2: Paywall gate for paid flagship lessons (2+), projects, study-plan, cheat-sheet, final, and paid practice/solved files
    const lessonMatch = trimmedLower.match(/^\/courses\/([a-z0-9-]+)\/(lesson-(\d+)|projects|project-[^/]+|final|study-plan|cheat-sheet)(\/|$)/i);
    if (lessonMatch) {
      const slug = lessonMatch[1].toLowerCase();
      const segment = lessonMatch[2].toLowerCase();
      const lessonNum = lessonMatch[3] ? Number(lessonMatch[3]) : null;
      const course = catalog.bySlug.get(slug);
      const isPaidProtected =
        course &&
        course.isFlagship &&
        (segment === "final" ||
          segment === "projects" ||
          segment.startsWith("project-") ||
          segment === "study-plan" ||
          segment === "cheat-sheet" ||
          (lessonNum !== null && lessonNum >= 2));

      const sessionUser = getSessionUser(db, req);
      if (isPaidProtected) {
        if (!sessionUser) {
          res.writeHead(401, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
          });
          res.end(renderPaywallHtml({ course, signedIn: false, targetPath: normPath }));
          return;
        }
        if (!isUserEnrolled(sessionUser.id, slug)) {
          res.writeHead(403, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
          });
          res.end(renderPaywallHtml({ course, signedIn: true, targetPath: normPath }));
          return;
        }
      }

      // NM5: Record real server-side lesson visit when an authenticated learner loads a lesson page
      if (course && lessonNum !== null && sessionUser && (!isPaidProtected || isUserEnrolled(sessionUser.id, slug))) {
        try {
          db.prepare(
            `INSERT INTO lesson_visits (user_id, course_slug, lesson_number, visited_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(user_id, course_slug, lesson_number) DO NOTHING`
          ).run(sessionUser.id, slug, lessonNum, new Date().toISOString());
        } catch {
          // non-fatal
        }
      }
    }

    const practiceMatch = trimmedLower.match(/^\/(?:practice|media\/practice)\/([a-z0-9-]+)\/(.+)$/i);
    if (practiceMatch) {
      const slug = practiceMatch[1].toLowerCase();
      const relFile = practiceMatch[2].toLowerCase();
      const course = catalog.bySlug.get(slug);
      // Allow ONLY lesson-1 starter file (NOT answer or solved files) as free preview
      const isLesson1Starter =
        /^lesson-0?1[-_].*\.(xlsx|docx|pdf|csv|txt)$/i.test(relFile) &&
        !/(answer|solved|solution|key)/i.test(relFile);
      if (course && course.isFlagship && !isLesson1Starter) {
        const user = getSessionUser(db, req);
        if (!user) {
          sendJson(res, 401, { error: "Sign in and enrol in this course to download practice workbooks and answer keys." });
          return;
        }
        if (!isUserEnrolled(user.id, slug)) {
          sendJson(res, 403, { error: "Enrol in this course to download practice workbooks and answer keys." });
          return;
        }
      }
    }

    let filePath = path.resolve(demoRoot, "." + decoded);
    if (!filePath.startsWith(path.resolve(demoRoot))) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, "index.html");
    }

    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
    });
    fs.createReadStream(filePath).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || "/", requestBaseUrl(req));
      const pathname = urlObj.pathname;
      const method = (req.method || "GET").toUpperCase();

      // Backend flag (see demos/range-path/assets/backend-config.js). The server
      // answers this file with window.LH_BACKEND = "server" so sign-in, enrolment,
      // My Courses, Verify and the server-graded exam all switch on.
      // LEARNHERE_BACKEND_FLAG=static forces the static (coming soon) state.
      if ((method === "GET" || method === "HEAD") && pathname === "/assets/backend-config.js") {
        const flag = String(process.env.LEARNHERE_BACKEND_FLAG || "server").toLowerCase() === "static" ? "static" : "server";
        const body = `window.LH_BACKEND = "${flag}";\n`
          + fs.readFileSync(path.join(demoRoot, "assets", "backend-config.js"), "utf8");
        res.writeHead(200, {
          "Content-Type": "text/javascript; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(method === "HEAD" ? undefined : body);
        return;
      }

      // Minor 8: Same-origin Origin check for mutating API calls (except Stripe webhook)
      if (
        method === "POST" &&
        pathname.startsWith("/api/") &&
        pathname !== "/api/webhooks/stripe" &&
        !isOriginAllowed(req)
      ) {
        sendJson(res, 403, { error: "Cross-origin POST not permitted." });
        return;
      }

      // Health check (Minor 10: do NOT leak internal private exam dir info publicly)
      if (method === "GET" && pathname === "/api/health") {
        sendJson(res, 200, {
          ok: true,
          service: "learnhere",
          currency: "CAD",
          priceCents,
          bundlePriceCents,
          devMode,
          stripeConfigured: Boolean(stripeSecretKey),
          coursesLoaded: catalog.courses.length,
          examBanksLoaded: examBanks.size,
        });
        return;
      }

      // Council storefront (/c/<slug>)
      const councilMatch = pathname.match(/^\/c\/([a-zA-Z0-9-]+)\/?$/);
      if (method === "GET" && councilMatch) {
        const slug = councilMatch[1].toLowerCase();
        const council = getCouncilBySlug(db, slug);
        if (!council) {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Council storefront not found.");
          return;
        }
        const html = renderCouncilStorefrontHtml(council, catalog, priceCents, bundlePriceCents);
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Set-Cookie": makeRefCookie(council.slug, isHttpsRequest(req)),
          "X-Content-Type-Options": "nosniff",
        });
        res.end(html);
        return;
      }

      // Public list of active councils
      if (method === "GET" && pathname === "/api/councils") {
        sendJson(res, 200, { councils: listActiveCouncils(db) });
        return;
      }

      // Public catalog summary (no exam keys)
      if (method === "GET" && pathname === "/api/courses") {
        sendJson(res, 200, {
          currency: "CAD",
          priceCents,
          bundlePriceCents,
          courses: catalog.courses.map((c) => ({
            slug: c.slug,
            title: c.title,
            summary: c.summary,
            hoursLabel: c.hoursLabel,
            lessonCount: c.lessonCount,
            isFlagship: c.isFlagship,
            priceCents: c.isFlagship ? priceCents : 0,
          })),
        });
        return;
      }

      // Auth: current user
      if (method === "GET" && pathname === "/api/auth/me") {
        const user = getSessionUser(db, req);
        const councils = user ? getUserCouncils(db, user.id) : [];
        sendJson(res, 200, { user, councils, devMode });
        return;
      }

      // Auth: signup
      if (method === "POST" && pathname === "/api/auth/signup") {
        const body = await readJsonBody(req);
        const fullName = String(body.fullName || "").trim();
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");

        if (fullName.length < 2 || fullName.length > 120) {
          sendJson(res, 400, { error: "Please enter your full name (2–120 characters)." });
          return;
        }
        if (!validateEmail(email)) {
          sendJson(res, 400, { error: "Please enter a valid email address." });
          return;
        }
        const weakErr = isWeakPassword(password);
        if (weakErr) {
          sendJson(res, 400, { error: weakErr });
          return;
        }

        const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
        if (existing) {
          sendJson(res, 409, { error: "An account with that email already exists. Please sign in." });
          return;
        }

        const { salt, hash } = hashPassword(password);
        const now = new Date().toISOString();
        const info = db
          .prepare("INSERT INTO users (email, full_name, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?)")
          .run(email, fullName, hash, salt, now);
        const userId = Number(info.lastInsertRowid);
        const token = createSession(db, userId);
        sendJson(
          res,
          201,
          { user: { id: userId, email, fullName, createdAt: now } },
          { "Set-Cookie": makeSessionCookie(token, isHttpsRequest(req)) }
        );
        return;
      }

      // Auth: login (rate-limited + constant-time dummy work)
      if (method === "POST" && pathname === "/api/auth/login") {
        const body = await readJsonBody(req);
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "local").split(",")[0].trim();
        const rateKey = `${ip}|${email}`;
        if (!loginLimiter.check(rateKey)) {
          sendJson(res, 429, { error: "Too many sign-in attempts. Please wait 15 minutes and try again." });
          return;
        }

        const row = db
          .prepare("SELECT id, email, full_name, password_hash, password_salt, created_at FROM users WHERE email = ?")
          .get(email);
        if (!row) {
          dummyPasswordWork(password);
          sendJson(res, 401, { error: "Invalid email or password." });
          return;
        }
        if (!verifyPassword(password, row.password_salt, row.password_hash)) {
          sendJson(res, 401, { error: "Invalid email or password." });
          return;
        }
        loginLimiter.reset(rateKey);
        const token = createSession(db, row.id);
        sendJson(
          res,
          200,
          {
            user: {
              id: row.id,
              email: row.email,
              fullName: row.full_name,
              createdAt: row.created_at,
            },
          },
          { "Set-Cookie": makeSessionCookie(token, isHttpsRequest(req)) }
        );
        return;
      }

      // Auth: logout
      if (method === "POST" && pathname === "/api/auth/logout") {
        deleteSession(db, req);
        sendJson(res, 200, { ok: true }, { "Set-Cookie": clearSessionCookie() });
        return;
      }

      // Auth: password reset request (M4: honest email delivery or help@learnhere.ca)
      if (method === "POST" && pathname === "/api/auth/reset-request") {
        const body = await readJsonBody(req);
        const email = String(body.email || "").trim().toLowerCase();
        if (!validateEmail(email)) {
          sendJson(res, 400, { error: "Please enter a valid email address." });
          return;
        }

        const emailConfigured = Boolean(resendApiKey && emailFrom);
        if (!devMode && !emailConfigured) {
          sendJson(res, 503, {
            error: "Automated password reset email is not configured on this server yet. Please email help@learnhere.ca from your account address for assistance.",
          });
          return;
        }

        const row = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
        let devResetToken = null;
        if (row) {
          const rawToken = createResetToken(db, row.id);
          const resetUrl = `${requestBaseUrl(req)}/account/?reset=${encodeURIComponent(rawToken)}`;
          if (emailConfigured) {
            await sendPasswordResetEmail({ to: email, resetUrl, resendApiKey, emailFrom });
          }
          if (devMode) {
            devResetToken = rawToken;
          }
        }
        sendJson(res, 200, {
          ok: true,
          message: devMode
            ? "Local dev mode: if that email exists, a reset token was generated below (no real email sent)."
            : "If an account exists for that email, a password reset link has been sent.",
          ...(devResetToken ? { devResetToken } : {}),
        });
        return;
      }

      // Auth: password reset confirm (M5: invalidates ALL older tokens)
      if (method === "POST" && pathname === "/api/auth/reset-confirm") {
        const body = await readJsonBody(req);
        const token = String(body.token || "").trim();
        const newPassword = String(body.newPassword || "");
        const weakErr = isWeakPassword(newPassword);
        if (weakErr) {
          sendJson(res, 400, { error: weakErr });
          return;
        }
        const ok = consumeResetToken(db, token, newPassword);
        if (!ok) {
          sendJson(res, 400, { error: "That reset link is invalid or has expired." });
          return;
        }
        sendJson(res, 200, { ok: true, message: "Password updated. Please sign in with your new password." });
        return;
      }

      // Learner dashboard (/api/me/courses)
      if (method === "GET" && pathname === "/api/me/courses") {
        const user = getSessionUser(db, req);
        if (!user) {
          sendJson(res, 401, { error: "Please sign in to view your courses." });
          return;
        }
        const enrollments = db
          .prepare("SELECT course_slug, enrolled_at, council_slug FROM enrollments WHERE user_id = ? ORDER BY enrolled_at DESC")
          .all(user.id)
          .map((e) => {
            const meta = catalog.bySlug.get(e.course_slug);
            const prog = db
              .prepare("SELECT COUNT(*) AS cnt FROM lesson_progress WHERE user_id = ? AND course_slug = ? AND completed = 1")
              .get(user.id, e.course_slug);
            const cert = db
              .prepare("SELECT cert_id, score_percent, issued_at FROM certificates WHERE user_id = ? AND course_slug = ? AND revoked = 0")
              .get(user.id, e.course_slug);
            const attempts = db
              .prepare("SELECT COUNT(*) AS cnt FROM exam_attempts WHERE user_id = ? AND course_slug = ?")
              .get(user.id, e.course_slug);
            const completedLessons = Number((prog && prog.cnt) || 0);
            const lessonCount = meta ? meta.lessonCount : 0;
            return {
              courseSlug: e.course_slug,
              title: meta ? meta.title : e.course_slug,
              hoursLabel: meta ? meta.hoursLabel : "",
              lessonCount,
              completedLessons,
              percentComplete: lessonCount > 0 ? Math.round((completedLessons / lessonCount) * 100) : 0,
              enrolledAt: e.enrolled_at,
              councilSlug: e.council_slug || null,
              attemptsUsed: Number((attempts && attempts.cnt) || 0),
              attemptLimit: meta ? meta.attemptLimit : 2,
              certificate: cert
                ? { certId: cert.cert_id, scorePercent: cert.score_percent, issuedAt: cert.issued_at }
                : null,
            };
          });

        const orders = db
          .prepare(
            `SELECT receipt_number, course_slug, course_title, amount_cents, currency, status, payment_mode, created_at, order_type
             FROM orders WHERE user_id = ? ORDER BY created_at DESC`
          )
          .all(user.id)
          .map((o) => ({
            receiptNumber: o.receipt_number,
            courseSlug: o.course_slug,
            courseTitle: o.course_title,
            amountCents: o.amount_cents,
            currency: o.currency,
            status: o.status,
            paymentMode: o.payment_mode,
            orderType: o.order_type,
            createdAt: o.created_at,
          }));

        sendJson(res, 200, { user, enrollments, orders });
        return;
      }

      // Learner lesson progress
      if (method === "GET" && pathname === "/api/me/progress") {
        const user = getSessionUser(db, req);
        if (!user) {
          sendJson(res, 401, { error: "Please sign in first." });
          return;
        }
        const filterCourse = String(urlObj.searchParams.get("course") || "").trim();
        const rows = filterCourse
          ? db
              .prepare("SELECT course_slug, lesson_number FROM lesson_progress WHERE user_id = ? AND course_slug = ? AND completed = 1 ORDER BY lesson_number ASC")
              .all(user.id, filterCourse)
          : db
              .prepare("SELECT course_slug, lesson_number FROM lesson_progress WHERE user_id = ? AND completed = 1 ORDER BY course_slug ASC, lesson_number ASC")
              .all(user.id);
        const progress = {};
        for (const r of rows) {
          if (!progress[r.course_slug]) progress[r.course_slug] = [];
          progress[r.course_slug].push(Number(r.lesson_number));
        }
        sendJson(res, 200, {
          progress,
          completedLessons: filterCourse ? progress[filterCourse] || [] : undefined,
        });
        return;
      }

            if (method === "POST" && pathname === "/api/me/progress") {
        const user = getSessionUser(db, req);
        if (!user) {
          sendJson(res, 401, { error: "Please sign in first." });
          return;
        }
        const body = await readJsonBody(req);
        const courseSlug = String(body.courseSlug || "").trim();
        const lessonNumber = Number(body.lessonNumber);
        const completed = body.completed !== false ? 1 : 0;
        const course = catalog.bySlug.get(courseSlug);
        if (!course || !Number.isInteger(lessonNumber) || lessonNumber < 1 || lessonNumber > course.lessonCount) {
          sendJson(res, 400, { error: "Invalid course or lesson number." });
          return;
        }
        if (course.isFlagship && lessonNumber >= 2 && !isUserEnrolled(user.id, courseSlug)) {
          sendJson(res, 403, { error: "Enrol in this course to track progress past Lesson 1." });
          return;
        }
        if (completed === 1 && course.isFlagship) {
          const visit = db
            .prepare("SELECT visited_at FROM lesson_visits WHERE user_id = ? AND course_slug = ? AND lesson_number = ?")
            .get(user.id, courseSlug, lessonNumber);
          if (!visit) {
            sendJson(res, 403, {
              error: `Please open and read Lesson ${lessonNumber} before marking it complete.`,
              code: "LESSON_NOT_VISITED",
            });
            return;
          }
        }
        db.prepare(
          `INSERT INTO lesson_progress (user_id, course_slug, lesson_number, completed, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(user_id, course_slug, lesson_number) DO UPDATE SET completed = excluded.completed, updated_at = excluded.updated_at`
        ).run(user.id, courseSlug, lessonNumber, completed, new Date().toISOString());
        sendJson(res, 200, { ok: true, courseSlug, lessonNumber, completed: Boolean(completed) });
        return;
      }

      // Single-course checkout (M3: block double-purchase + supersede pending)
      if (method === "POST" && pathname === "/api/checkout/create-session") {
        const user = getSessionUser(db, req);
        if (!user) {
          sendJson(res, 401, { error: "Please sign in or create an account before enrolling." });
          return;
        }
        const body = await readJsonBody(req);
        const courseSlug = String(body.courseSlug || "").trim();
        const course = catalog.bySlug.get(courseSlug);
        if (!course || !course.isFlagship) {
          sendJson(res, 400, { error: "Selected course is not available for paid enrolment." });
          return;
        }
        if (isUserEnrolled(user.id, courseSlug)) {
          sendJson(res, 400, { error: "You are already enrolled in this course. Open it from My Courses." });
          return;
        }
        const council = resolveCouncilForRequest(req, body.councilSlug);
        const councilSlug = council ? council.slug : null;

        // Mark any older pending checkout session for this user+course as superseded
        db.prepare(
          "UPDATE checkout_sessions SET status = 'superseded' WHERE user_id = ? AND course_slug = ? AND status = 'pending'"
        ).run(user.id, courseSlug);

        if (stripeSecretKey) {
          const created = await createStripeCheckoutSession({
            stripeSecretKey,
            baseUrl: requestBaseUrl(req),
            user,
            orderType: "single",
            course,
            amountCents: priceCents,
            currency: "cad",
            councilSlug: councilSlug || "",
          });
          db.prepare(
            `INSERT INTO checkout_sessions (session_id, user_id, course_slug, amount_cents, currency, mode, status, created_at, order_type, council_slug)
             VALUES (?, ?, ?, ?, 'CAD', 'stripe', 'pending', ?, 'single', ?)`
          ).run(created.sessionId, user.id, courseSlug, priceCents, new Date().toISOString(), councilSlug);
          sendJson(res, 200, { sessionId: created.sessionId, url: created.url, mode: "stripe" });
          return;
        }

        if (!devMode) {
          sendJson(res, 503, {
            error: "Online payment checkout is not enabled on this server yet. Please contact help@learnhere.ca.",
          });
          return;
        }

        const sessionId = `cs_test_${crypto.randomBytes(12).toString("hex")}`;
        db.prepare(
          `INSERT INTO checkout_sessions (session_id, user_id, course_slug, amount_cents, currency, mode, status, created_at, order_type, council_slug)
           VALUES (?, ?, ?, ?, 'CAD', 'dev_test', 'pending', ?, 'single', ?)`
        ).run(sessionId, user.id, courseSlug, priceCents, new Date().toISOString(), councilSlug);
        sendJson(res, 200, {
          sessionId,
          url: `/checkout/test/?session=${encodeURIComponent(sessionId)}`,
          mode: "dev_test",
        });
        return;
      }

      // 3-course bundle checkout (M3: block if already enrolled in ANY selected course)
      if (method === "POST" && pathname === "/api/checkout/create-bundle-session") {
        const user = getSessionUser(db, req);
        if (!user) {
          sendJson(res, 401, { error: "Please sign in or create an account before enrolling." });
          return;
        }
        const body = await readJsonBody(req);
        const slugs = Array.isArray(body.courseSlugs)
          ? Array.from(new Set(body.courseSlugs.map((s) => String(s || "").trim()).filter(Boolean)))
          : [];
        if (slugs.length !== 3) {
          sendJson(res, 400, { error: "Please choose exactly 3 distinct flagship courses for the bundle." });
          return;
        }
        const courses = [];
        const ownedCourses = [];
        for (const s of slugs) {
          const c = catalog.bySlug.get(s);
          if (!c || !c.isFlagship) {
            sendJson(res, 400, { error: `Course '${s}' is not eligible for the 3-course bundle.` });
            return;
          }
          if (isUserEnrolled(user.id, s)) {
            ownedCourses.push(c);
          }
          courses.push(c);
        }
        if (ownedCourses.length > 0) {
          const names = ownedCourses.map((c) => c.title).join(", ");
          sendJson(res, 409, {
            error: `You are already enrolled in ${names}. Use single-course checkout for the remaining course(s) instead of a 3-course bundle.`,
            alreadyOwned: ownedCourses.map((c) => c.slug),
          });
          return;
        }

        const council = resolveCouncilForRequest(req, body.councilSlug);
        const councilSlug = council ? council.slug : null;
        const bundleJson = JSON.stringify(slugs);

        db.prepare(
          "UPDATE checkout_sessions SET status = 'superseded' WHERE user_id = ? AND order_type = 'bundle' AND status = 'pending'"
        ).run(user.id);

        if (stripeSecretKey) {
          const created = await createStripeCheckoutSession({
            stripeSecretKey,
            baseUrl: requestBaseUrl(req),
            user,
            orderType: "bundle",
            bundleCourses: courses,
            amountCents: bundlePriceCents,
            currency: "cad",
            councilSlug: councilSlug || "",
          });
          db.prepare(
            `INSERT INTO checkout_sessions (session_id, user_id, course_slug, amount_cents, currency, mode, status, created_at, order_type, bundle_courses_json, council_slug)
             VALUES (?, ?, 'bundle-3', ?, 'CAD', 'stripe', 'pending', ?, 'bundle', ?, ?)`
          ).run(created.sessionId, user.id, bundlePriceCents, new Date().toISOString(), bundleJson, councilSlug);
          sendJson(res, 200, { sessionId: created.sessionId, url: created.url, mode: "stripe" });
          return;
        }

        if (!devMode) {
          sendJson(res, 503, {
            error: "Online payment checkout is not enabled on this server yet. Please contact help@learnhere.ca.",
          });
          return;
        }

        const sessionId = `cs_test_bundle_${crypto.randomBytes(10).toString("hex")}`;
        db.prepare(
          `INSERT INTO checkout_sessions (session_id, user_id, course_slug, amount_cents, currency, mode, status, created_at, order_type, bundle_courses_json, council_slug)
           VALUES (?, ?, 'bundle-3', ?, 'CAD', 'dev_test', 'pending', ?, 'bundle', ?, ?)`
        ).run(sessionId, user.id, bundlePriceCents, new Date().toISOString(), bundleJson, councilSlug);
        sendJson(res, 200, {
          sessionId,
          url: `/checkout/test/?session=${encodeURIComponent(sessionId)}`,
          mode: "dev_test",
        });
        return;
      }

      // Dev-mode test checkout inspect & complete
      if (method === "GET" && pathname === "/api/checkout/test-session") {
        if (!devMode) {
          sendJson(res, 404, { error: "Not found" });
          return;
        }
        const user = getSessionUser(db, req);
        if (!user) {
          sendJson(res, 401, { error: "Please sign in first." });
          return;
        }
        const sessionId = String(urlObj.searchParams.get("session") || "").trim();
        const row = db
          .prepare("SELECT * FROM checkout_sessions WHERE session_id = ? AND user_id = ?")
          .get(sessionId, user.id);
        if (!row) {
          sendJson(res, 404, { error: "Checkout session not found." });
          return;
        }
        const bundleSlugs = row.bundle_courses_json ? JSON.parse(row.bundle_courses_json) : [];
        const course = catalog.bySlug.get(row.course_slug);
        sendJson(res, 200, {
          sessionId: row.session_id,
          orderType: row.order_type || "single",
          courseSlug: row.course_slug,
          courseTitle:
            row.order_type === "bundle"
              ? `3-Course Bundle: ${bundleSlugs.map((s) => (catalog.bySlug.get(s) ? catalog.bySlug.get(s).title : s)).join(", ")}`
              : course
              ? course.title
              : row.course_slug,
          amountCents: row.amount_cents,
          currency: row.currency,
          status: row.status,
          councilSlug: row.council_slug || null,
        });
        return;
      }

      if (method === "POST" && pathname === "/api/checkout/test-complete") {
        if (!devMode) {
          sendJson(res, 404, { error: "Not found" });
          return;
        }
        const user = getSessionUser(db, req);
        if (!user) {
          sendJson(res, 401, { error: "Please sign in first." });
          return;
        }
        const body = await readJsonBody(req);
        const sessionId = String(body.sessionId || "").trim();
        const row = db
          .prepare("SELECT * FROM checkout_sessions WHERE session_id = ? AND user_id = ?")
          .get(sessionId, user.id);
        if (!row || row.mode !== "dev_test") {
          sendJson(res, 404, { error: "Test checkout session not found." });
          return;
        }
        if (row.status === "superseded" || row.status === "expired") {
          sendJson(res, 409, { error: "This checkout session has expired or was superseded by a newer one." });
          return;
        }
        const orderType = row.order_type === "bundle" ? "bundle" : "single";
        const slugs = orderType === "bundle" ? JSON.parse(row.bundle_courses_json || "[]") : [row.course_slug];
        if (row.status !== "completed" && slugs.some((s) => isUserEnrolled(user.id, s))) {
          sendJson(res, 409, { error: "You are already enrolled in one or more of these courses." });
          return;
        }
        const courseTitle =
          orderType === "bundle"
            ? `3-Course Bundle: ${slugs.map((s) => (catalog.bySlug.get(s) ? catalog.bySlug.get(s).title : s)).join(", ")}`
            : (catalog.bySlug.get(row.course_slug) || {}).title || row.course_slug;
        const council = row.council_slug ? getCouncilBySlug(db, row.council_slug) : null;
        const cutCents = effectiveCouncilCut(
          council,
          orderType,
          defaultCouncilCutCents,
          defaultBundleCouncilCutCents
        );

        const rec = recordPaidOrderAndEnrollment(db, {
          userId: user.id,
          orderType,
          courseSlug: row.course_slug,
          courseTitle,
          courseSlugs: slugs,
          amountCents: row.amount_cents,
          currency: row.currency,
          stripeSessionId: row.session_id,
          paymentMode: "dev_test",
          councilSlug: council ? council.slug : null,
          councilCutCents: cutCents,
        });
        db.prepare("UPDATE checkout_sessions SET status = 'completed', completed_at = ? WHERE session_id = ?").run(
          new Date().toISOString(),
          row.session_id
        );
        sendJson(res, 200, { ok: true, ...rec });
        return;
      }

      // Stripe webhook (M10 + M12: strict amount/currency/session verification + refund clawback)
      if (method === "POST" && pathname === "/api/webhooks/stripe") {
        const rawBody = await readRawBody(req);
        const sig = req.headers["stripe-signature"];
        if (!verifyStripeSignature(rawBody, sig, stripeWebhookSecret)) {
          sendJson(res, 400, { error: "Invalid Stripe signature." });
          return;
        }
        let event;
        try {
          event = JSON.parse(rawBody);
        } catch {
          sendJson(res, 400, { error: "Malformed webhook JSON." });
          return;
        }
        if (!event || typeof event !== "object" || !event.type || !event.data || !event.data.object) {
          sendJson(res, 400, { error: "Invalid Stripe event payload." });
          return;
        }

        if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
          const sess = event.data.object;
          if (event.type === "checkout.session.completed" && sess.payment_status !== "paid") {
            sendJson(res, 200, { received: true, ignored: "payment_not_paid" });
            return;
          }
          const sessionId = String(sess.id || "").trim();
          const currency = String(sess.currency || "").trim().toLowerCase();
          const amountTotal = Number(sess.amount_total);
          const meta = sess.metadata || {};

          if (!sessionId || currency !== "cad") {
            sendJson(res, 400, { error: "Checkout session must be in CAD with a valid session id." });
            return;
          }

          // Match our own checkout_sessions row when present, or strictly validate metadata
          const tracked = db.prepare("SELECT * FROM checkout_sessions WHERE session_id = ?").get(sessionId);
          let userId;
          let orderType;
          let slugs;
          let expectedAmount;
          let councilSlug;

          if (tracked) {
            userId = tracked.user_id;
            orderType = tracked.order_type === "bundle" ? "bundle" : "single";
            slugs = orderType === "bundle" ? JSON.parse(tracked.bundle_courses_json || "[]") : [tracked.course_slug];
            expectedAmount = tracked.amount_cents;
            councilSlug = tracked.council_slug || null;
          } else {
            userId = Number(meta.user_id);
            orderType = meta.order_type === "bundle" ? "bundle" : "single";
            slugs =
              orderType === "bundle"
                ? String(meta.course_slugs || "")
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean)
                : [String(meta.course_slug || "").trim()].filter(Boolean);
            expectedAmount = orderType === "bundle" ? bundlePriceCents : priceCents;
            councilSlug = meta.council_slug ? String(meta.council_slug).trim().toLowerCase() : null;
          }

          // Verify user exists
          const userRow = Number.isInteger(userId) ? db.prepare("SELECT id FROM users WHERE id = ?").get(userId) : null;
          if (!userRow) {
            sendJson(res, 400, { error: "Unknown user_id in checkout session." });
            return;
          }

          // Verify expected amount
          if (!Number.isFinite(amountTotal) || amountTotal !== expectedAmount) {
            sendJson(res, 400, {
              error: `Amount mismatch: expected ${expectedAmount} CAD cents, got ${amountTotal}.`,
            });
            return;
          }

          // Verify all courses are valid flagships (and bundle has 3 distinct)
          const uniqueSlugs = Array.from(new Set(slugs));
          if (orderType === "bundle" && uniqueSlugs.length !== 3) {
            sendJson(res, 400, { error: "Bundle webhook must reference 3 distinct flagship courses." });
            return;
          }
          if (orderType === "single" && uniqueSlugs.length !== 1) {
            sendJson(res, 400, { error: "Single-course webhook must reference 1 flagship course." });
            return;
          }
          for (const s of uniqueSlugs) {
            const c = catalog.bySlug.get(s);
            if (!c || !c.isFlagship) {
              sendJson(res, 400, { error: `Invalid or non-flagship course slug: ${s}` });
              return;
            }
          }

          const council = councilSlug ? getCouncilBySlug(db, councilSlug) : null;
          const courseTitle =
            orderType === "bundle"
              ? `3-Course Bundle: ${uniqueSlugs.map((s) => catalog.bySlug.get(s).title).join(", ")}`
              : catalog.bySlug.get(uniqueSlugs[0]).title;
          const paymentIntentStr = sess.payment_intent ? String(sess.payment_intent) : null;

          // NM4: If learner is ALREADY enrolled in ANY course on a stale/duplicate Checkout session
          // (including partial bundle overlap), record an explicit duplicate_needs_refund order row
          // with council_cut_cents = 0, attempt an automatic Stripe refund when live key is configured,
          // and NEVER silently swallow a charged card or double-credit a council.
          const existingOrderForSession = db
            .prepare("SELECT id, status FROM orders WHERE stripe_session_id = ?")
            .get(sessionId);
          const alreadyOwnedSlugs = uniqueSlugs.filter((s) => isUserEnrolled(userRow.id, s));
          if (!existingOrderForSession && alreadyOwnedSlugs.length > 0) {
            const dupOrder = recordDuplicateOrderNeedsRefund(db, {
              userId: userRow.id,
              orderType,
              courseSlug: uniqueSlugs[0],
              courseTitle,
              courseSlugs: uniqueSlugs,
              amountCents: amountTotal,
              currency: "CAD",
              stripeSessionId: sessionId,
              stripePaymentIntent: paymentIntentStr,
              councilSlug: council ? council.slug : null,
            });
            let autoRefund = { skipped: true };
            if (stripeSecretKey && paymentIntentStr) {
              autoRefund = await createStripeRefund(stripeSecretKey, paymentIntentStr, "duplicate");
              if (autoRefund.ok) {
                db.prepare(
                  "UPDATE orders SET status = 'refunded', amount_refunded_cents = ?, refunded_at = ? WHERE id = ?"
                ).run(amountTotal, new Date().toISOString(), dupOrder.orderId);
              }
            }
            if (tracked) {
              db.prepare("UPDATE checkout_sessions SET status = 'duplicate_needs_refund', completed_at = ? WHERE session_id = ?").run(
                new Date().toISOString(),
                sessionId
              );
            }
            sendJson(res, 200, {
              received: true,
              duplicateAlreadyEnrolled: true,
              duplicateNeedsRefund: true,
              alreadyOwned: alreadyOwnedSlugs,
              orderId: dupOrder.orderId,
              receiptNumber: dupOrder.receiptNumber,
              autoRefunded: Boolean(autoRefund.ok),
            });
            return;
          }

          const cutCents = effectiveCouncilCut(
            council,
            orderType,
            defaultCouncilCutCents,
            defaultBundleCouncilCutCents
          );

          recordPaidOrderAndEnrollment(db, {
            userId: userRow.id,
            orderType,
            courseSlug: uniqueSlugs[0],
            courseTitle,
            courseSlugs: uniqueSlugs,
            amountCents: amountTotal,
            currency: "CAD",
            stripeSessionId: sessionId,
            stripePaymentIntent: paymentIntentStr,
            paymentMode: "stripe",
            councilSlug: council ? council.slug : null,
            councilCutCents: cutCents,
          });
          await expireSupersedingSessions(userRow.id, uniqueSlugs, sessionId);
          if (tracked) {
            db.prepare("UPDATE checkout_sessions SET status = 'completed', completed_at = ? WHERE session_id = ?").run(
              new Date().toISOString(),
              sessionId
            );
          }
          sendJson(res, 200, { received: true });
          return;
        }

        if (event.type === "charge.refunded") {
          const obj = event.data.object;
          const result = recordOrderRefund(
            db,
            obj.payment_intent ? String(obj.payment_intent) : null,
            {
              amountRefundedCents: Number(obj.amount_refunded || 0),
              fullRefund: obj.refunded === true,
            }
          );
          sendJson(res, 200, { received: true, ...result });
          return;
        }

        sendJson(res, 200, { received: true, ignored: event.type });
        return;
      }

      // Exam GET (B1 + B7 + M1: enrolled + all lessons complete + fixed server draw + attemptLimit)
      const examGetMatch = pathname.match(/^\/api\/courses\/([a-z0-9-]+)\/exam$/);
      if (method === "GET" && examGetMatch) {
        const user = getSessionUser(db, req);
        if (!user) {
          sendJson(res, 401, { error: "Please sign in to take the final exam." });
          return;
        }
        const slug = examGetMatch[1];
        const course = catalog.bySlug.get(slug);
        if (!course || !course.isFlagship) {
          sendJson(res, 404, { error: "Final exam not found for this course." });
          return;
        }
        if (!isUserEnrolled(user.id, slug)) {
          sendJson(res, 403, { error: "You must enrol in this course before opening the final exam." });
          return;
        }
        const payload = getOrCreateExamSession(db, user.id, course, examBanks);
        if (payload.errorStatus) {
          sendJson(res, payload.errorStatus, payload);
          return;
        }
        sendJson(res, 200, {
          courseSlug: course.slug,
          courseTitle: course.title,
          ...payload,
        });
        return;
      }

      // Exam SUBMIT (B1 + B7: grades FULL issued draw, blocks double-click, no answer oracle)
      const examSubMatch = pathname.match(/^\/api\/courses\/([a-z0-9-]+)\/exam\/submit$/);
      if (method === "POST" && examSubMatch) {
        const user = getSessionUser(db, req);
        if (!user) {
          sendJson(res, 401, { error: "Please sign in first." });
          return;
        }
        const slug = examSubMatch[1];
        const course = catalog.bySlug.get(slug);
        if (!course || !course.isFlagship) {
          sendJson(res, 404, { error: "Final exam not found for this course." });
          return;
        }
        if (!isUserEnrolled(user.id, slug)) {
          sendJson(res, 403, { error: "You must enrol in this course before submitting the final exam." });
          return;
        }
        const body = await readJsonBody(req);
        const result = gradeExamAndIssueCertificate({
          db,
          user,
          courseItem: course,
          examBanks,
          answers: body.answers,
          certSecret,
        });
        if (result.errorStatus) {
          sendJson(res, result.errorStatus, result);
          return;
        }
        sendJson(res, 200, result);
        return;
      }

      // Certificate verification (public, never leaks email)
      const verifyMatch = pathname.match(/^\/api\/certificates\/(?:verify\/)?([A-Za-z0-9-]+)$/);
      if (method === "GET" && verifyMatch) {
        const cert = verifyCertificateById(db, verifyMatch[1], certSecret);
        if (!cert) {
          sendJson(res, 404, { valid: false, error: "No matching certificate was found." });
          return;
        }
        sendJson(res, 200, { ...cert, verified: Boolean(cert.valid) });
        return;
      }

      // Council Partner Portal APIs (authenticated, read-only, strictly scoped)
      if (method === "GET" && (pathname === "/api/council/my" || pathname === "/api/council/me")) {
        const user = getSessionUser(db, req);
        if (!user) {
          sendJson(res, 401, { error: "Please sign in to open the Council Partner Portal." });
          return;
        }
        sendJson(res, 200, { user, devMode, councils: getUserCouncils(db, user.id) });
        return;
      }

      if (method === "POST" && pathname === "/api/council/dev-grant") {
        if (!devMode) {
          sendJson(res, 404, { error: "Not found" });
          return;
        }
        const user = getSessionUser(db, req);
        if (!user) {
          sendJson(res, 401, { error: "Please sign in first." });
          return;
        }
        const body = await readJsonBody(req);
        const council = getCouncilBySlug(db, body.councilSlug);
        if (!council) {
          sendJson(res, 404, { error: "Active council not found." });
          return;
        }
        grantCouncilAdmin(db, user.id, council.slug, "readonly");
        sendJson(res, 200, { ok: true, councilSlug: council.slug });
        return;
      }

      const councilDashMatch = pathname.match(/^\/api\/council\/([a-z0-9-]+)\/dashboard$/);
      if (method === "GET" && councilDashMatch) {
        const user = getSessionUser(db, req);
        if (!user) {
          sendJson(res, 401, { error: "Please sign in first." });
          return;
        }
        const slug = councilDashMatch[1];
        const council = getCouncilBySlug(db, slug);
        if (!council) {
          sendJson(res, 404, { error: "Council not found." });
          return;
        }
        if (!userHasCouncilAccess(db, user.id, slug)) {
          sendJson(res, 403, { error: "You do not have access to this council portal." });
          return;
        }
        const dashboard = getCouncilDashboard(
          db,
          council,
          catalog,
          defaultCouncilCutCents,
          defaultBundleCouncilCutCents
        );
        sendJson(res, 200, dashboard);
        return;
      }

      const councilCsvMatch = pathname.match(/^\/api\/council\/([a-z0-9-]+)\/ledger\.csv$/);
      if (method === "GET" && councilCsvMatch) {
        const user = getSessionUser(db, req);
        if (!user) {
          sendJson(res, 401, { error: "Please sign in first." });
          return;
        }
        const slug = councilCsvMatch[1];
        const council = getCouncilBySlug(db, slug);
        if (!council) {
          sendJson(res, 404, { error: "Council not found." });
          return;
        }
        if (!userHasCouncilAccess(db, user.id, slug)) {
          sendJson(res, 403, { error: "You do not have access to this council ledger." });
          return;
        }
        const dashboard = getCouncilDashboard(
          db,
          council,
          catalog,
          defaultCouncilCutCents,
          defaultBundleCouncilCutCents
        );
        const csv = renderCouncilLedgerCsv(dashboard);
        res.writeHead(200, {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="learnhere-${slug}-ledger.csv"`,
          "Cache-Control": "no-store",
        });
        res.end(csv);
        return;
      }

      // Unknown API route -> 404 JSON
      if (pathname.startsWith("/api/")) {
        sendJson(res, 404, { error: "API route not found." });
        return;
      }

      // Static site
      serveStatic(req, res, pathname);
    } catch (err) {
      const status = err && err.status ? err.status : 500;
      sendJson(res, status, {
        error: status === 400 ? err.message : "An internal server error occurred.",
      });
    }
  });

  return { server, db, catalog, examBanks, sessionSecret, certSecret };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const port = Number(process.env.PORT || 4173);
  const host = process.env.HOST || "127.0.0.1";
  let srv;
  try {
    srv = createLearnHereServer().server;
  } catch (err) {
    console.error("LearnHere startup failed:", err && err.message ? err.message : String(err));
    process.exit(1);
  }
  const server = srv;
  server.listen(port, host, () => {
    console.log(`LearnHere server listening on http://${host}:${port}`);
  });
}
