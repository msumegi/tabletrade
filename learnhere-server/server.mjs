#!/usr/bin/env node
import http from "http";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { openDatabase } from "./db.mjs";
import {
  hashPassword,
  verifyPassword,
  createSession,
  getSessionUser,
  deleteSession,
  makeSessionCookie,
  clearSessionCookie,
  createResetToken,
  consumeResetToken,
} from "./auth.mjs";
import {
  loadCatalog,
  listPrivateExamSlugs,
  hasPrivateSource,
  getPublicExamPayload,
  gradeExamAndIssueCertificate,
  verifyCertificateRecord,
} from "./exam.mjs";
import {
  verifyStripeSignature,
  createStripeCheckoutSession,
  recordPaidOrderAndEnrollment,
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
  isCouncilAdmin,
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

export function createLearnHereServer(overrides = {}) {
  const demoRoot = overrides.demoRoot || path.join(REPO_ROOT, "demos", "range-path");
  const dbPath = overrides.dbPath || process.env.LEARNHERE_DB_PATH || "/tmp/learnhere-phase2.sqlite";
  const privateDir =
    overrides.privateDir ||
    process.env.LEARNHERE_PRIVATE_DIR ||
    "/workspace/handoffs/learnhere-private";
  const sessionSecret =
    overrides.sessionSecret ||
    process.env.LEARNHERE_SESSION_SECRET ||
    crypto.randomBytes(32).toString("hex");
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
  const currency = String(overrides.currency || process.env.LEARNHERE_CURRENCY || "cad").toLowerCase();
  const stripeSecretKey = String(overrides.stripeSecretKey ?? process.env.STRIPE_SECRET_KEY ?? "").trim();
  const stripeWebhookSecret = String(
    overrides.stripeWebhookSecret ?? process.env.STRIPE_WEBHOOK_SECRET ?? ""
  ).trim();
  const devMode =
    !stripeSecretKey &&
    String(overrides.devMode ?? process.env.LEARNHERE_DEV_MODE ?? "0") === "1";
  const baseUrlOverride = overrides.baseUrl || process.env.LEARNHERE_BASE_URL || "";

  const db = openDatabase(dbPath);
  seedCouncils(db, overrides.councilsFile);
  const catalog = loadCatalog(demoRoot, priceCents);

  function getBaseUrl(req) {
    if (baseUrlOverride) return baseUrlOverride.replace(/\/$/, "");
    const host = req.headers.host || "127.0.0.1:4173";
    const proto = req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
    return `${proto}://${host}`;
  }

  function isHttpsReq(req) {
    return (
      req.headers["x-forwarded-proto"] === "https" ||
      String(baseUrlOverride).startsWith("https://")
    );
  }

  function isEnrolled(userId, slug) {
    const course = catalog.bySlug.get(slug);
    if (!course) return false;
    if (!course.isFlagship || course.priceCents === 0) return true;
    const row = db
      .prepare("SELECT id FROM enrollments WHERE user_id = ? AND course_slug = ?")
      .get(userId, slug);
    return Boolean(row);
  }

  function resolveCouncilFromRequest(req, bodyCouncilSlug) {
    const candidate = String(bodyCouncilSlug || parseRefCookie(req) || "").trim().toLowerCase();
    if (!candidate) return null;
    return getCouncilBySlug(db, candidate);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
      const pathname = decodeURIComponent(urlObj.pathname);
      const method = (req.method || "GET").toUpperCase();

      // --- BRANDED COUNCIL STOREFRONTS: /c/:slug ---
      const councilPageMatch = pathname.match(/^\/c\/([a-z0-9-]+)\/?$/i);
      if (councilPageMatch && method === "GET") {
        const council = getCouncilBySlug(db, councilPageMatch[1]);
        if (!council) {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          return res.end("Council storefront not found.");
        }
        const html = renderCouncilStorefrontHtml(council, catalog, priceCents, bundlePriceCents);
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Set-Cookie": makeRefCookie(council.slug, isHttpsReq(req)),
          "X-Content-Type-Options": "nosniff",
        });
        return res.end(html);
      }

      // --- API ROUTES ---
      if (pathname === "/api/health" && method === "GET") {
        return sendJson(res, 200, {
          ok: true,
          service: "learnhere-phase2",
          checkoutMode: stripeSecretKey ? "stripe" : devMode ? "local_test" : "unconfigured",
          currency: currency.toUpperCase(),
          flagshipPriceCents: priceCents,
          bundlePriceCents,
          defaultCouncilCutCents,
          defaultBundleCouncilCutCents,
          coursesLoaded: catalog.courses.length,
          councilsLoaded: listActiveCouncils(db).length,
          privateDirPresent: fs.existsSync(privateDir),
          privateExamSources: listPrivateExamSlugs(privateDir),
        });
      }

      if (pathname === "/api/councils" && method === "GET") {
        return sendJson(res, 200, {
          defaultSingleCutCents: defaultCouncilCutCents,
          defaultBundleCutCents: defaultBundleCouncilCutCents,
          councils: listActiveCouncils(db).map((c) => ({
            slug: c.slug,
            name: c.name,
            shortName: c.shortName,
            region: c.region,
            storefrontPath: `/c/${c.slug}`,
          })),
        });
      }

      if (pathname === "/api/catalog" && method === "GET") {
        const user = getSessionUser(db, req);
        const enrolledSet = new Set();
        if (user) {
          const rows = db
            .prepare("SELECT course_slug FROM enrollments WHERE user_id = ?")
            .all(user.id);
          for (const r of rows) enrolledSet.add(r.course_slug);
        }
        const refCouncil = resolveCouncilFromRequest(req, "");
        return sendJson(res, 200, {
          currency: currency.toUpperCase(),
          flagshipPriceCents: priceCents,
          bundlePriceCents,
          checkoutMode: stripeSecretKey ? "stripe" : devMode ? "local_test" : "unconfigured",
          referredCouncil: refCouncil ? { slug: refCouncil.slug, name: refCouncil.name } : null,
          courses: catalog.courses.map((c) => ({
            slug: c.slug,
            title: c.title,
            shortTitle: c.shortTitle,
            summary: c.summary,
            hoursLabel: c.hoursLabel,
            lessonCount: c.lessonCount,
            featured: c.featured,
            shortGuide: c.shortGuide,
            isFlagship: c.isFlagship,
            priceCents: c.priceCents,
            priceFormatted: c.priceFormatted,
            currency: c.currency,
            enrolled: user ? (!c.isFlagship || enrolledSet.has(c.slug)) : false,
          })),
        });
      }

      // Auth: Sign up
      if (pathname === "/api/auth/signup" && method === "POST") {
        const raw = await readRawBody(req);
        const body = JSON.parse(raw || "{}");
        const email = String(body.email || "").trim().toLowerCase();
        const fullName = String(body.fullName || "").trim();
        const password = String(body.password || "");

        if (!fullName || fullName.length < 2) {
          return sendJson(res, 400, { error: "Enter your full name (at least 2 characters)." });
        }
        if (!validateEmail(email)) {
          return sendJson(res, 400, { error: "Enter a valid email address." });
        }
        if (password.length < 8) {
          return sendJson(res, 400, { error: "Password must be at least 8 characters." });
        }

        const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
        if (existing) {
          return sendJson(res, 409, { error: "An account with that email already exists. Try signing in." });
        }

        const { salt, hash } = hashPassword(password);
        const now = new Date().toISOString();
        const info = db
          .prepare(
            "INSERT INTO users (email, full_name, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?)"
          )
          .run(email, fullName, hash, salt, now);
        const userId = Number(info.lastInsertRowid);
        const token = createSession(db, userId);

        return sendJson(
          res,
          201,
          { user: { id: userId, email, fullName, createdAt: now } },
          { "Set-Cookie": makeSessionCookie(token, isHttpsReq(req)) }
        );
      }

      // Auth: Sign in
      if (pathname === "/api/auth/login" && method === "POST") {
        const raw = await readRawBody(req);
        const body = JSON.parse(raw || "{}");
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");

        const row = db
          .prepare("SELECT id, email, full_name, password_hash, password_salt, created_at FROM users WHERE email = ?")
          .get(email);
        if (!row || !verifyPassword(password, row.password_salt, row.password_hash)) {
          return sendJson(res, 401, { error: "Email or password did not match." });
        }

        const token = createSession(db, row.id);
        return sendJson(
          res,
          200,
          { user: { id: row.id, email: row.email, fullName: row.full_name, createdAt: row.created_at } },
          { "Set-Cookie": makeSessionCookie(token, isHttpsReq(req)) }
        );
      }

      // Auth: Sign out
      if (pathname === "/api/auth/logout" && method === "POST") {
        deleteSession(db, req);
        return sendJson(res, 200, { ok: true }, { "Set-Cookie": clearSessionCookie() });
      }

      // Auth: Current session
      if (pathname === "/api/auth/me" && method === "GET") {
        const user = getSessionUser(db, req);
        const councils = user ? getUserCouncils(db, user.id) : [];
        return sendJson(res, 200, { user, councils });
      }

      // Auth: Password reset request
      if (pathname === "/api/auth/reset-request" && method === "POST") {
        const raw = await readRawBody(req);
        const body = JSON.parse(raw || "{}");
        const email = String(body.email || "").trim().toLowerCase();
        const row = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
        let devResetToken = null;
        if (row) {
          const token = createResetToken(db, row.id);
          if (devMode) devResetToken = token;
        }
        return sendJson(res, 200, {
          ok: true,
          message: "If an account exists for that email, a password reset link has been prepared.",
          ...(devResetToken ? { devResetToken } : {}),
        });
      }

      // Auth: Password reset confirm
      if (pathname === "/api/auth/reset-confirm" && method === "POST") {
        const raw = await readRawBody(req);
        const body = JSON.parse(raw || "{}");
        const token = String(body.token || "").trim();
        const newPassword = String(body.newPassword || "");
        if (!token || newPassword.length < 8) {
          return sendJson(res, 400, { error: "Provide a valid reset token and a password of at least 8 characters." });
        }
        const ok = consumeResetToken(db, token, newPassword);
        if (!ok) {
          return sendJson(res, 400, { error: "That reset token is invalid or expired." });
        }
        return sendJson(res, 200, { ok: true, message: "Password updated. You can sign in now." });
      }

      // Checkout: Single Course
      if (pathname === "/api/checkout/create-session" && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) {
          return sendJson(res, 401, { error: "Sign in or create an account before enrolling." });
        }
        const raw = await readRawBody(req);
        const body = JSON.parse(raw || "{}");
        const slug = String(body.courseSlug || "").trim();
        const course = catalog.bySlug.get(slug);
        if (!course) {
          return sendJson(res, 404, { error: "Course not found." });
        }
        if (!course.isFlagship || course.priceCents === 0) {
          return sendJson(res, 200, {
            alreadyEnrolled: true,
            redirectUrl: `/courses/${course.slug}/`,
          });
        }
        if (isEnrolled(user.id, slug)) {
          return sendJson(res, 200, {
            alreadyEnrolled: true,
            redirectUrl: "/my-courses/",
          });
        }

        const council = resolveCouncilFromRequest(req, body.councilSlug);
        const councilSlug = council ? council.slug : null;
        const baseUrl = getBaseUrl(req);
        const now = new Date().toISOString();

        if (stripeSecretKey) {
          const session = await createStripeCheckoutSession({
            stripeSecretKey,
            baseUrl,
            user,
            orderType: "single",
            course,
            amountCents: course.priceCents,
            currency,
            councilSlug: councilSlug || "",
          });
          db.prepare(
            `INSERT INTO checkout_sessions
              (session_id, user_id, course_slug, amount_cents, currency, mode, status, created_at, order_type, council_slug)
             VALUES (?, ?, ?, ?, ?, 'stripe', 'pending', ?, 'single', ?)`
          ).run(session.sessionId, user.id, course.slug, course.priceCents, currency.toUpperCase(), now, councilSlug);
          return sendJson(res, 200, {
            mode: "stripe",
            sessionId: session.sessionId,
            councilSlug,
            url: session.url,
          });
        }

        if (devMode) {
          const sessionId = `cs_test_local_${crypto.randomBytes(8).toString("hex")}`;
          db.prepare(
            `INSERT INTO checkout_sessions
              (session_id, user_id, course_slug, amount_cents, currency, mode, status, created_at, order_type, council_slug)
             VALUES (?, ?, ?, ?, ?, 'local_test', 'pending', ?, 'single', ?)`
          ).run(sessionId, user.id, course.slug, course.priceCents, currency.toUpperCase(), now, councilSlug);
          return sendJson(res, 200, {
            mode: "local_test",
            sessionId,
            councilSlug,
            url: `/checkout/test/?session=${encodeURIComponent(sessionId)}`,
          });
        }

        return sendJson(res, 503, {
          error: "Online checkout is not configured yet. Please contact help@learnhere.ca.",
        });
      }

      // Checkout: 3-Course Bundle (CA$499 CAD)
      if (pathname === "/api/checkout/create-bundle-session" && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) {
          return sendJson(res, 401, { error: "Sign in or create an account before enrolling." });
        }
        const raw = await readRawBody(req);
        const body = JSON.parse(raw || "{}");
        const uniqueSlugs = Array.from(
          new Set((Array.isArray(body.courseSlugs) ? body.courseSlugs : []).map((s) => String(s).trim()))
        );
        if (uniqueSlugs.length !== 3) {
          return sendJson(res, 400, { error: "Select exactly 3 distinct flagship courses for the bundle." });
        }
        const courses = uniqueSlugs.map((s) => catalog.bySlug.get(s)).filter((c) => c && c.isFlagship);
        if (courses.length !== 3) {
          return sendJson(res, 400, { error: "Every course in a 3-course bundle must be a flagship course." });
        }

        const council = resolveCouncilFromRequest(req, body.councilSlug);
        const councilSlug = council ? council.slug : null;
        const baseUrl = getBaseUrl(req);
        const now = new Date().toISOString();
        const bundleJson = JSON.stringify(uniqueSlugs);

        if (stripeSecretKey) {
          const session = await createStripeCheckoutSession({
            stripeSecretKey,
            baseUrl,
            user,
            orderType: "bundle",
            bundleCourses: courses,
            amountCents: bundlePriceCents,
            currency,
            councilSlug: councilSlug || "",
          });
          db.prepare(
            `INSERT INTO checkout_sessions
              (session_id, user_id, course_slug, amount_cents, currency, mode, status, created_at, order_type, bundle_courses_json, council_slug)
             VALUES (?, ?, 'bundle-3', ?, ?, 'stripe', 'pending', ?, 'bundle', ?, ?)`
          ).run(session.sessionId, user.id, bundlePriceCents, currency.toUpperCase(), now, bundleJson, councilSlug);
          return sendJson(res, 200, {
            mode: "stripe",
            orderType: "bundle",
            sessionId: session.sessionId,
            councilSlug,
            url: session.url,
          });
        }

        if (devMode) {
          const sessionId = `cs_test_bundle_${crypto.randomBytes(8).toString("hex")}`;
          db.prepare(
            `INSERT INTO checkout_sessions
              (session_id, user_id, course_slug, amount_cents, currency, mode, status, created_at, order_type, bundle_courses_json, council_slug)
             VALUES (?, ?, 'bundle-3', ?, ?, 'local_test', 'pending', ?, 'bundle', ?, ?)`
          ).run(sessionId, user.id, bundlePriceCents, currency.toUpperCase(), now, bundleJson, councilSlug);
          return sendJson(res, 200, {
            mode: "local_test",
            orderType: "bundle",
            sessionId,
            councilSlug,
            url: `/checkout/test/?session=${encodeURIComponent(sessionId)}`,
          });
        }

        return sendJson(res, 503, {
          error: "Online checkout is not configured yet. Please contact help@learnhere.ca.",
        });
      }

      // Checkout: Local test session details (devMode only)
      if (pathname === "/api/checkout/test-session" && method === "GET") {
        if (!devMode) return sendJson(res, 404, { error: "Not available." });
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Sign in required." });
        const sessionId = String(urlObj.searchParams.get("session") || "").trim();
        const row = db
          .prepare(
            `SELECT session_id, user_id, course_slug, amount_cents, currency, status, order_type, bundle_courses_json, council_slug
             FROM checkout_sessions WHERE session_id = ? AND mode = 'local_test'`
          )
          .get(sessionId);
        if (!row || row.user_id !== user.id) {
          return sendJson(res, 404, { error: "Test checkout session not found." });
        }
        let title = row.course_slug;
        let bundleTitles = [];
        if (row.order_type === "bundle" && row.bundle_courses_json) {
          const slugs = JSON.parse(row.bundle_courses_json);
          bundleTitles = slugs.map((s) => (catalog.bySlug.get(s) ? catalog.bySlug.get(s).title : s));
          title = `3-Course Job-Ready Bundle (${bundleTitles.join(", ")})`;
        } else {
          const c = catalog.bySlug.get(row.course_slug);
          if (c) title = c.title;
        }
        const council = row.council_slug ? getCouncilBySlug(db, row.council_slug) : null;
        return sendJson(res, 200, {
          sessionId: row.session_id,
          orderType: row.order_type || "single",
          courseSlug: row.course_slug,
          courseTitle: title,
          bundleTitles,
          amountCents: row.amount_cents,
          currency: row.currency,
          status: row.status,
          learnerEmail: user.email,
          councilName: council ? council.name : null,
        });
      }

      // Checkout: Local test complete (devMode only)
      if (pathname === "/api/checkout/test-complete" && method === "POST") {
        if (!devMode) return sendJson(res, 404, { error: "Not available." });
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Sign in required." });
        const raw = await readRawBody(req);
        const body = JSON.parse(raw || "{}");
        const sessionId = String(body.sessionId || "").trim();
        const row = db
          .prepare(
            `SELECT session_id, user_id, course_slug, amount_cents, currency, status, order_type, bundle_courses_json, council_slug
             FROM checkout_sessions WHERE session_id = ? AND mode = 'local_test'`
          )
          .get(sessionId);
        if (!row || row.user_id !== user.id) {
          return sendJson(res, 404, { error: "Test checkout session not found." });
        }

        const orderType = row.order_type || "single";
        const council = row.council_slug ? getCouncilBySlug(db, row.council_slug) : null;
        const cutCents = effectiveCouncilCut(
          council,
          orderType,
          defaultCouncilCutCents,
          defaultBundleCouncilCutCents
        );

        let courseTitle = row.course_slug;
        let courseSlugs = [row.course_slug];
        if (orderType === "bundle" && row.bundle_courses_json) {
          courseSlugs = JSON.parse(row.bundle_courses_json);
          const titles = courseSlugs.map((s) => (catalog.bySlug.get(s) ? catalog.bySlug.get(s).shortTitle : s));
          courseTitle = `3-Course Bundle: ${titles.join(", ")}`;
        } else {
          const c = catalog.bySlug.get(row.course_slug);
          if (c) courseTitle = c.title;
        }

        const result = recordPaidOrderAndEnrollment(db, {
          userId: user.id,
          orderType,
          courseSlug: row.course_slug,
          courseTitle,
          courseSlugs,
          amountCents: row.amount_cents,
          currency: row.currency,
          stripeSessionId: row.session_id,
          paymentMode: "local_test",
          councilSlug: council ? council.slug : null,
          councilCutCents: cutCents,
        });
        return sendJson(res, 200, {
          ok: true,
          receiptNumber: result.receiptNumber,
          enrolledCourses: result.enrolledCourses,
          councilSlug: council ? council.slug : null,
          councilCutCents: cutCents,
          redirectUrl: `/my-courses/?checkout=success`,
        });
      }

      // Stripe Webhook (verified HMAC-SHA256) — handles single & 3-course bundle + council attribution
      if (pathname === "/api/webhooks/stripe" && method === "POST") {
        const raw = await readRawBody(req);
        const sig = req.headers["stripe-signature"];
        if (!stripeWebhookSecret || !verifyStripeSignature(raw, sig, stripeWebhookSecret)) {
          return sendJson(res, 400, { error: "Invalid Stripe signature." });
        }
        const event = JSON.parse(raw || "{}");
        if (event.type === "checkout.session.completed") {
          const obj = event.data && event.data.object;
          if (obj && obj.payment_status === "paid" && obj.metadata) {
            const userId = Number(obj.metadata.user_id);
            const orderType = obj.metadata.order_type === "bundle" ? "bundle" : "single";
            const council = obj.metadata.council_slug
              ? getCouncilBySlug(db, obj.metadata.council_slug)
              : null;
            const cutCents = effectiveCouncilCut(
              council,
              orderType,
              defaultCouncilCutCents,
              defaultBundleCouncilCutCents
            );

            if (orderType === "bundle") {
              const slugs = String(obj.metadata.course_slugs || "")
                .split(",")
                .map((s) => s.trim())
                .filter((s) => catalog.bySlug.has(s));
              if (userId && slugs.length) {
                const titles = slugs.map((s) => catalog.bySlug.get(s).shortTitle);
                recordPaidOrderAndEnrollment(db, {
                  userId,
                  orderType: "bundle",
                  courseSlug: "bundle-3",
                  courseTitle: `3-Course Bundle: ${titles.join(", ")}`,
                  courseSlugs: slugs,
                  amountCents: Number(obj.amount_total ?? bundlePriceCents),
                  currency: String(obj.currency || currency).toUpperCase(),
                  stripeSessionId: String(obj.id),
                  paymentMode: "stripe",
                  councilSlug: council ? council.slug : null,
                  councilCutCents: cutCents,
                });
              }
            } else {
              const courseSlug = String(obj.metadata.course_slug || "");
              const course = catalog.bySlug.get(courseSlug);
              if (userId && course) {
                recordPaidOrderAndEnrollment(db, {
                  userId,
                  orderType: "single",
                  courseSlug: course.slug,
                  courseTitle: course.title,
                  courseSlugs: [course.slug],
                  amountCents: Number(obj.amount_total ?? course.priceCents),
                  currency: String(obj.currency || currency).toUpperCase(),
                  stripeSessionId: String(obj.id),
                  paymentMode: "stripe",
                  councilSlug: council ? council.slug : null,
                  councilCutCents: cutCents,
                });
              }
            }
          }
        }
        return sendJson(res, 200, { received: true });
      }

      // --- COUNCIL PARTNER PORTAL APIS (authenticated read-only) ---
      if (pathname === "/api/council/my" && method === "GET") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Sign in required." });
        return sendJson(res, 200, {
          user: { id: user.id, email: user.email, fullName: user.fullName },
          councils: getUserCouncils(db, user.id),
          devMode,
        });
      }

      if (pathname === "/api/council/dev-grant" && method === "POST") {
        if (!devMode) return sendJson(res, 404, { error: "Not available." });
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Sign in required." });
        const raw = await readRawBody(req);
        const body = JSON.parse(raw || "{}");
        const council = getCouncilBySlug(db, body.councilSlug);
        if (!council) return sendJson(res, 404, { error: "Council not found." });
        grantCouncilAdmin(db, user.id, council.slug, "readonly");
        return sendJson(res, 200, { ok: true, councilSlug: council.slug, role: "readonly" });
      }

      const councilDashMatch = pathname.match(/^\/api\/council\/([a-z0-9-]+)\/dashboard$/);
      if (councilDashMatch && method === "GET") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Sign in required." });
        const council = getCouncilBySlug(db, councilDashMatch[1]);
        if (!council) return sendJson(res, 404, { error: "Council not found." });
        if (!isCouncilAdmin(db, user.id, council.slug)) {
          return sendJson(res, 403, { error: "Your account does not have partner access to this council." });
        }
        const dashboard = getCouncilDashboard(
          db,
          council,
          defaultCouncilCutCents,
          defaultBundleCouncilCutCents
        );
        return sendJson(res, 200, dashboard);
      }

      const councilCsvMatch = pathname.match(/^\/api\/council\/([a-z0-9-]+)\/ledger\.csv$/);
      if (councilCsvMatch && method === "GET") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Sign in required." });
        const council = getCouncilBySlug(db, councilCsvMatch[1]);
        if (!council) return sendJson(res, 404, { error: "Council not found." });
        if (!isCouncilAdmin(db, user.id, council.slug)) {
          return sendJson(res, 403, { error: "Your account does not have partner access to this council." });
        }
        const dashboard = getCouncilDashboard(
          db,
          council,
          defaultCouncilCutCents,
          defaultBundleCouncilCutCents
        );
        const csv = renderCouncilLedgerCsv(dashboard);
        res.writeHead(200, {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="learnhere-${council.slug}-ledger.csv"`,
          "Cache-Control": "no-store",
        });
        return res.end(csv);
      }

      // My Courses portal data
      if (pathname === "/api/me/courses" && method === "GET") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Sign in required." });

        const enrollments = db
          .prepare(
            `SELECT e.course_slug, e.enrolled_at, e.council_slug, o.receipt_number, o.amount_cents, o.currency, o.payment_mode
             FROM enrollments e LEFT JOIN orders o ON e.order_id = o.id
             WHERE e.user_id = ? ORDER BY e.enrolled_at DESC`
          )
          .all(user.id);

        const progressRows = db
          .prepare("SELECT course_slug, lesson_number FROM lesson_progress WHERE user_id = ? AND completed = 1")
          .all(user.id);
        const progressBySlug = new Map();
        for (const r of progressRows) {
          if (!progressBySlug.has(r.course_slug)) progressBySlug.set(r.course_slug, []);
          progressBySlug.get(r.course_slug).push(r.lesson_number);
        }

        const certRows = db
          .prepare(
            "SELECT cert_id, course_slug, course_title, score_percent, issued_at FROM certificates WHERE user_id = ? AND revoked = 0"
          )
          .all(user.id);
        const certBySlug = new Map(certRows.map((c) => [c.course_slug, c]));

        const attemptRows = db
          .prepare(
            "SELECT course_slug, MAX(percent) AS best_percent, MAX(passed) AS ever_passed, COUNT(*) AS attempts FROM exam_attempts WHERE user_id = ? GROUP BY course_slug"
          )
          .all(user.id);
        const attemptsBySlug = new Map(attemptRows.map((a) => [a.course_slug, a]));

        const items = enrollments.map((e) => {
          const course = catalog.bySlug.get(e.course_slug);
          const doneLessons = (progressBySlug.get(e.course_slug) || []).sort((a, b) => a - b);
          const cert = certBySlug.get(e.course_slug);
          const att = attemptsBySlug.get(e.course_slug);
          return {
            slug: e.course_slug,
            title: course ? course.title : e.course_slug,
            hoursLabel: course ? course.hoursLabel : "",
            lessonCount: course ? course.lessonCount : 0,
            completedLessons: doneLessons,
            enrolledAt: e.enrolled_at,
            councilSlug: e.council_slug || null,
            receiptNumber: e.receipt_number || null,
            amountCents: e.amount_cents ?? null,
            currency: e.currency || "CAD",
            paymentMode: e.payment_mode || null,
            examBestPercent: att ? att.best_percent : null,
            examAttempts: att ? att.attempts : 0,
            examPassed: Boolean(att && att.ever_passed),
            certificate: cert
              ? {
                  certId: cert.cert_id,
                  scorePercent: cert.score_percent,
                  issuedAt: cert.issued_at,
                  certificateUrl: `/certificate/?id=${encodeURIComponent(cert.cert_id)}`,
                  verifyUrl: `/verify/?id=${encodeURIComponent(cert.cert_id)}`,
                }
              : null,
          };
        });

        const orders = db
          .prepare(
            "SELECT receipt_number, order_type, course_slug, course_title, amount_cents, currency, payment_mode, council_slug, status, created_at FROM orders WHERE user_id = ? ORDER BY created_at DESC"
          )
          .all(user.id);

        return sendJson(res, 200, { user, courses: items, orders });
      }

      // Save lesson progress
      if (pathname === "/api/me/progress" && method === "POST") {
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Sign in required." });
        const raw = await readRawBody(req);
        const body = JSON.parse(raw || "{}");
        const slug = String(body.courseSlug || "").trim();
        const lessonNumber = Number(body.lessonNumber);
        const completed = body.completed === false ? 0 : 1;
        const course = catalog.bySlug.get(slug);
        if (!course || !Number.isInteger(lessonNumber) || lessonNumber < 1 || lessonNumber > course.lessonCount) {
          return sendJson(res, 400, { error: "Invalid course or lesson number." });
        }
        if (!isEnrolled(user.id, slug) && lessonNumber > 1) {
          return sendJson(res, 403, { error: "Enrol in this course to save progress past Lesson 1." });
        }
        db.prepare(
          `INSERT INTO lesson_progress (user_id, course_slug, lesson_number, completed, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(user_id, course_slug, lesson_number)
           DO UPDATE SET completed = excluded.completed, updated_at = excluded.updated_at`
        ).run(user.id, slug, lessonNumber, completed, new Date().toISOString());
        return sendJson(res, 200, { ok: true, courseSlug: slug, lessonNumber, completed: Boolean(completed) });
      }

      // Course access check
      const accessMatch = pathname.match(/^\/api\/courses\/([a-z0-9-]+)\/access$/);
      if (accessMatch && method === "GET") {
        const slug = accessMatch[1];
        const course = catalog.bySlug.get(slug);
        if (!course) return sendJson(res, 404, { error: "Course not found." });
        const user = getSessionUser(db, req);
        const enrolled = user ? isEnrolled(user.id, slug) : false;
        return sendJson(res, 200, {
          slug,
          isFlagship: course.isFlagship,
          priceCents: course.priceCents,
          priceFormatted: course.priceFormatted,
          signedIn: Boolean(user),
          enrolled,
          freePreviewLesson: 1,
        });
      }

      // Server-side Exam: Get questions (NO answers, NO hashes)
      const examGetMatch = pathname.match(/^\/api\/courses\/([a-z0-9-]+)\/exam$/);
      if (examGetMatch && method === "GET") {
        const slug = examGetMatch[1];
        const course = catalog.bySlug.get(slug);
        if (!course) return sendJson(res, 404, { error: "Course not found." });
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Sign in to take the final exam." });
        if (!isEnrolled(user.id, slug)) {
          return sendJson(res, 403, { error: "Enrol in this course to unlock the final exam." });
        }
        const payload = getPublicExamPayload(course, privateDir);
        return sendJson(res, 200, {
          ...payload,
          serverGraded: true,
          privateSourceVerified: hasPrivateSource(privateDir, slug),
        });
      }

      // Server-side Exam: Submit & grade
      const examPostMatch = pathname.match(/^\/api\/courses\/([a-z0-9-]+)\/exam\/submit$/);
      if (examPostMatch && method === "POST") {
        const slug = examPostMatch[1];
        const course = catalog.bySlug.get(slug);
        if (!course) return sendJson(res, 404, { error: "Course not found." });
        const user = getSessionUser(db, req);
        if (!user) return sendJson(res, 401, { error: "Sign in to submit the final exam." });
        if (!isEnrolled(user.id, slug)) {
          return sendJson(res, 403, { error: "Enrol in this course before submitting the final exam." });
        }
        const raw = await readRawBody(req);
        const body = JSON.parse(raw || "{}");
        const result = gradeExamAndIssueCertificate(db, sessionSecret, user, course, body.answers || {}, privateDir);
        return sendJson(res, 200, result);
      }

      // Public Certificate Verification API
      const certMatch = pathname.match(/^\/api\/certificates\/([A-Za-z0-9-]+)$/);
      if (certMatch && method === "GET") {
        const record = verifyCertificateRecord(db, sessionSecret, certMatch[1]);
        if (!record) {
          return sendJson(res, 404, { verified: false, error: "No matching certificate was found." });
        }
        return sendJson(res, 200, record);
      }

      if (pathname.startsWith("/api/")) {
        return sendJson(res, 404, { error: "API route not found." });
      }

      // --- STATIC FILE SERVING FROM demos/range-path/ ---
      let relPath = pathname.replace(/^\/+/, "");
      if (!relPath || relPath.endsWith("/")) relPath += "index.html";
      const candidate = path.normalize(path.join(demoRoot, relPath));
      if (!candidate.startsWith(demoRoot)) {
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end("Forbidden");
      }
      let filePath = candidate;
      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, "index.html");
      }
      if (!fs.existsSync(filePath)) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end("Not found");
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
      });
      fs.createReadStream(filePath).pipe(res);
    } catch (err) {
      sendJson(res, 500, { error: err && err.message ? err.message : "Server error" });
    }
  });

  server.on("close", () => {
    try {
      db.close();
    } catch {
      // ignore
    }
  });

  return { server, db, catalog };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const port = Number(process.env.PORT || 4173);
  const host = process.env.HOST || "127.0.0.1";
  const { server } = createLearnHereServer();
  server.listen(port, host, () => {
    console.log(`LearnHere Phase 2 server listening on http://${host}:${port}`);
  });
}
