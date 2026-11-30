import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_COUNCILS_FILE = path.join(__dirname, "councils.json");

function esc(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function seedCouncils(db, councilsFile = DEFAULT_COUNCILS_FILE) {
  if (!fs.existsSync(councilsFile)) return;
  const list = JSON.parse(fs.readFileSync(councilsFile, "utf8"));
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO councils (slug, name, short_name, region, tagline, website_url, contact_email, cut_cents, bundle_cut_cents, active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(slug) DO UPDATE SET
      name = excluded.name,
      short_name = excluded.short_name,
      region = excluded.region,
      tagline = excluded.tagline,
      website_url = excluded.website_url,
      contact_email = excluded.contact_email,
      cut_cents = excluded.cut_cents,
      bundle_cut_cents = excluded.bundle_cut_cents,
      active = excluded.active
  `);
  for (const c of list) {
    stmt.run(
      String(c.slug).trim().toLowerCase(),
      c.name,
      c.shortName || c.name,
      c.region || "Alberta, Canada",
      c.tagline || "",
      c.websiteUrl || null,
      c.contactEmail || null,
      typeof c.cutCents === "number" ? c.cutCents : null,
      typeof c.bundleCutCents === "number" ? c.bundleCutCents : null,
      c.active === false ? 0 : 1,
      now
    );
  }
}

export function getCouncilBySlug(db, slug) {
  const clean = String(slug || "").trim().toLowerCase();
  if (!clean || !/^[a-z0-9-]+$/.test(clean)) return null;
  const row = db
    .prepare(
      `SELECT slug, name, short_name, region, tagline, website_url, contact_email, cut_cents, bundle_cut_cents, active
       FROM councils WHERE slug = ? AND active = 1`
    )
    .get(clean);
  if (!row) return null;
  return {
    slug: row.slug,
    name: row.name,
    shortName: row.short_name,
    region: row.region,
    tagline: row.tagline,
    websiteUrl: row.website_url,
    contactEmail: row.contact_email,
    cutCents: row.cut_cents,
    bundleCutCents: row.bundle_cut_cents,
  };
}

export function listActiveCouncils(db) {
  return db
    .prepare(
      `SELECT slug, name, short_name, region, tagline, cut_cents, bundle_cut_cents
       FROM councils WHERE active = 1 ORDER BY name ASC`
    )
    .all()
    .map((r) => ({
      slug: r.slug,
      name: r.name,
      shortName: r.short_name,
      region: r.region,
      tagline: r.tagline,
      cutCents: r.cut_cents,
      bundleCutCents: r.bundle_cut_cents,
    }));
}

export function effectiveCouncilCut(council, orderType, defaultSingleCutCents, defaultBundleCutCents) {
  if (!council) return 0;
  if (orderType === "bundle") {
    return typeof council.bundleCutCents === "number" ? council.bundleCutCents : defaultBundleCutCents;
  }
  return typeof council.cutCents === "number" ? council.cutCents : defaultSingleCutCents;
}

export function parseRefCookie(req) {
  const raw = String((req.headers && req.headers.cookie) || "");
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === "lh_ref") {
      return decodeURIComponent(part.slice(idx + 1).trim()).toLowerCase();
    }
  }
  return "";
}

export function makeRefCookie(councilSlug, isHttps = false) {
  const parts = [
    `lh_ref=${encodeURIComponent(councilSlug)}`,
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${60 * 60 * 24 * 30}`,
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

export function grantCouncilAdmin(db, userId, councilSlug, role = "readonly") {
  db.prepare(
    `INSERT OR IGNORE INTO council_admins (user_id, council_slug, role, created_at)
     VALUES (?, ?, ?, ?)`
  ).run(userId, councilSlug, role, new Date().toISOString());
}

export function getUserCouncils(db, userId) {
  return db
    .prepare(
      `SELECT c.slug, c.name, c.short_name, c.region, ca.role
       FROM council_admins ca
       JOIN councils c ON c.slug = ca.council_slug
       WHERE ca.user_id = ? AND c.active = 1
       ORDER BY c.name ASC`
    )
    .all(userId)
    .map((r) => ({
      slug: r.slug,
      name: r.name,
      shortName: r.short_name,
      region: r.region,
      role: r.role,
    }));
}

export function isCouncilAdmin(db, userId, councilSlug) {
  const row = db
    .prepare("SELECT id FROM council_admins WHERE user_id = ? AND council_slug = ?")
    .get(userId, councilSlug);
  return Boolean(row);
}

export function getCouncilDashboard(db, council, defaultSingleCutCents, defaultBundleCutCents) {
  const singleCut = effectiveCouncilCut(council, "single", defaultSingleCutCents, defaultBundleCutCents);
  const bundleCut = effectiveCouncilCut(council, "bundle", defaultSingleCutCents, defaultBundleCutCents);

  const orders = db
    .prepare(
      `SELECT o.id, o.receipt_number, o.order_type, o.course_slug, o.course_title, o.amount_cents,
              o.currency, o.council_cut_cents, o.status, o.created_at, u.full_name AS learner_name
       FROM orders o
       JOIN users u ON u.id = o.user_id
       WHERE o.council_slug = ? AND o.status = 'paid'
       ORDER BY o.created_at DESC`
    )
    .all(council.slug);

  const enrollments = db
    .prepare(
      `SELECT e.user_id, e.course_slug, e.enrolled_at, u.full_name AS learner_name,
              c.cert_id, c.score_percent, c.issued_at
       FROM enrollments e
       JOIN users u ON u.id = e.user_id
       LEFT JOIN certificates c ON c.user_id = e.user_id AND c.course_slug = e.course_slug AND c.revoked = 0
       WHERE e.council_slug = ?
       ORDER BY e.enrolled_at DESC`
    )
    .all(council.slug);

  const ledgerMap = new Map();
  let grossCents = 0;
  let totalPayoutCents = 0;

  for (const o of orders) {
    grossCents += o.amount_cents;
    totalPayoutCents += o.council_cut_cents;
    const month = String(o.created_at).slice(0, 7); // YYYY-MM
    if (!ledgerMap.has(month)) {
      ledgerMap.set(month, {
        month,
        orderCount: 0,
        singleOrders: 0,
        bundleOrders: 0,
        grossCents: 0,
        payoutCents: 0,
        status: "accrued",
      });
    }
    const m = ledgerMap.get(month);
    m.orderCount += 1;
    if (o.order_type === "bundle") m.bundleOrders += 1;
    else m.singleOrders += 1;
    m.grossCents += o.amount_cents;
    m.payoutCents += o.council_cut_cents;
  }

  const monthlyLedger = Array.from(ledgerMap.values()).sort((a, b) => b.month.localeCompare(a.month));
  const completions = enrollments.filter((e) => Boolean(e.cert_id)).length;
  const uniqueLearners = new Set(enrollments.map((e) => e.user_id)).size;

  return {
    council: {
      slug: council.slug,
      name: council.name,
      shortName: council.shortName,
      region: council.region,
      storefrontPath: `/c/${council.slug}`,
      singleCutCents: singleCut,
      bundleCutCents: bundleCut,
    },
    summary: {
      attributedOrders: orders.length,
      attributedEnrollments: enrollments.length,
      uniqueLearners,
      completions,
      grossCents,
      totalPayoutCents,
      currency: "CAD",
    },
    monthlyLedger,
    enrollments: enrollments.map((e) => ({
      learnerName: e.learner_name,
      courseSlug: e.course_slug,
      courseTitle: e.course_title || e.course_slug,
      enrolledAt: e.enrolled_at,
      completed: Boolean(e.cert_id),
      certId: e.cert_id || null,
      scorePercent: e.score_percent ?? null,
      issuedAt: e.issued_at || null,
    })),
  };
}

export function renderCouncilLedgerCsv(dashboard) {
  const lines = [
    "month,council_slug,orders,single_orders,bundle_orders,gross_cad,council_payout_cad,status",
  ];
  for (const row of dashboard.monthlyLedger) {
    lines.push(
      [
        row.month,
        dashboard.council.slug,
        row.orderCount,
        row.singleOrders,
        row.bundleOrders,
        (row.grossCents / 100).toFixed(2),
        (row.payoutCents / 100).toFixed(2),
        row.status,
      ].join(",")
    );
  }
  return lines.join("\n") + "\n";
}

export function renderCouncilStorefrontHtml(council, catalog, priceCents, bundlePriceCents) {
  const mark =
    '<svg class="mark" viewBox="0 0 32 32" width="32" height="32" aria-hidden="true"><rect width="32" height="32" rx="7" fill="#123c2e"/><path d="M6.5 23.5c4-8 7.2-8.4 10-3.6 2.2 3.8 4.6 3.2 9.2-8.4" fill="none" stroke="#f4efe4" stroke-width="2.4" stroke-linecap="round"/><circle cx="25.2" cy="11.2" r="2.1" fill="#e4c27a"/></svg>';
  const flagships = catalog.courses.filter((c) => c.isFlagship);
  const priceLabel = `CA$${(priceCents / 100).toFixed(0)}`;
  const bundleLabel = `CA$${(bundlePriceCents / 100).toFixed(0)}`;

  const courseCards = flagships
    .map(
      (c) => `<article class="card">
      <p class="p1-price-row"><span class="p1-badge">${esc(priceLabel)} CAD</span><span class="p1-price-note">Self-paced · Lesson 1 free preview</span></p>
      <h3><a href="/courses/${esc(c.slug)}/">${esc(c.title)}</a></h3>
      <p>${esc(c.summary)}</p>
      <p class="meta">${c.lessonCount} lessons · ${esc((c.hoursLabel.match(/about [\d.]+ hours?/i) || [c.hoursLabel])[0])}</p>
      <p class="actions">
        <button type="button" class="btn" data-enrol-course="${esc(c.slug)}" data-council-ref="${esc(council.slug)}">Enrol now — ${esc(priceLabel)}</button>
        <a class="btn btn-secondary" href="/courses/${esc(c.slug)}/lesson-1/">Preview Lesson 1</a>
      </p>
      <div data-enrol-status="${esc(c.slug)}" hidden></div>
    </article>`
    )
    .join("\n");

  const bundleChecks = flagships
    .map(
      (c) =>
        `<label class="p2-bundle-opt"><input type="checkbox" name="bundleCourse" value="${esc(c.slug)}"> <span><strong>${esc(c.title)}</strong><br><small>${c.lessonCount} lessons · ${esc((c.hoursLabel.match(/about [\d.]+ hours?/i) || ["self-paced"])[0])}</small></span></label>`
    )
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en-CA">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <meta name="referrer" content="no-referrer">
  <meta name="theme-color" content="#123c2e">
  <meta name="application-name" content="LearnHere">
  <meta name="description" content="${esc(council.tagline)}">
  <title>${esc(council.name)} × LearnHere · Canadian Online Courses</title>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/assets/site.css">
  <link rel="stylesheet" href="/assets/phase1.css">
  <script>document.documentElement.classList.add("js");</script>
</head>
<body data-council-page="${esc(council.slug)}">
  <a class="skip" href="#main">Skip to content</a>
  <header class="site">
    <div class="site-bar">
      <a class="brand" href="/">
        ${mark}
        <span class="brand-text"><span class="brand-name">${esc(council.shortName)} × LearnHere</span><span class="brand-sub">${esc(council.region)}</span></span>
      </a>
      <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-nav">Menu</button>
    </div>
    <nav id="site-nav" class="is-collapsed" aria-label="Main">
      <div class="site-bar">
        <ul>
          <li><a href="/">LearnHere Home</a></li>
          <li><a href="/courses/">All Courses</a></li>
          <li><a href="/pricing/">Pricing</a></li>
          <li><a href="/my-courses/">My Courses</a></li>
          <li><a href="/account/" data-nav-account>Sign in</a></li>
          <li><a href="/council/">Council Portal</a></li>
        </ul>
      </div>
    </nav>
  </header>
  <main id="main">
    <div class="wrap-wide">
      <section class="p1-enrol-box">
        <p class="p1-badge">Local Community Partner · ${esc(council.region)}</p>
        <h1>${esc(council.name)}</h1>
        <p class="lede">${esc(council.tagline)} Every enrolment from this page supports local adult learning in your community at no extra cost to you.</p>
        <p class="meta">Priced in Canadian dollars (${esc(priceLabel)} CAD per course, or 3 courses for ${esc(bundleLabel)} CAD) — clear local value compared with American course providers.</p>
      </section>

      <section>
        <h2>Flagship Canadian courses (${esc(priceLabel)} CAD each)</h2>
        <div class="cards">
${courseCards}
        </div>
      </section>

      <section class="p1-panel" data-phase2-bundle data-council-ref="${esc(council.slug)}">
        <span class="p1-badge p1-badge-warm">Save CA$68 · 3-Course Job-Ready Bundle</span>
        <h2>Pick any 3 flagship courses for ${esc(bundleLabel)} CAD</h2>
        <p>Select exactly three courses below to enrol in all three with one CAD payment and one receipt.</p>
        <form id="p2-bundle-form">
          <div class="p2-bundle-grid">
${bundleChecks}
          </div>
          <p><button type="submit" class="btn">Enrol in 3-course bundle — ${esc(bundleLabel)} CAD</button></p>
          <div data-bundle-status hidden></div>
        </form>
      </section>
    </div>
  </main>
  <footer class="site">
    <div class="wrap">
      <p class="disclaimer">LearnHere offers self-paced non-credit courses in Canada. Not accredited. Not legal, tax, financial, or medical advice.</p>
      <p class="credit"><a href="https://rangeroadtech.com/" target="_blank" rel="noopener noreferrer">A product of Range Road Technologies.</a> · <a href="/terms/">Terms</a> · <a href="/refunds/">Refunds</a> · <a href="/privacy/">Privacy</a> · <a href="/verify/">Verify certificate</a> · <a href="/council/">Council Portal</a></p>
    </div>
  </footer>
  <script src="/assets/brand.js"></script>
  <script src="/assets/site.js"></script>
  <script src="/assets/phase1-app.js"></script>
</body>
</html>`;
}
