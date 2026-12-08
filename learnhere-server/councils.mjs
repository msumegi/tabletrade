import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Real council records live in councils.json (private, git-ignored). When it is absent, the
// committed councils.example.json (invented council names, same schema) is used.
const PRIVATE_COUNCILS_FILE = path.join(__dirname, "councils.json");
const EXAMPLE_COUNCILS_FILE = path.join(__dirname, "councils.example.json");
const DEFAULT_COUNCILS_FILE = fs.existsSync(PRIVATE_COUNCILS_FILE) ? PRIVATE_COUNCILS_FILE : EXAMPLE_COUNCILS_FILE;
export const REF_COOKIE = "lh_ref";
export const REF_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

function esc(s) {
  return String(s || "")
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
    INSERT INTO councils (slug, name, short_name, region, tagline, website_url, contact_email, cut_cents, bundle_cut_cents, active, is_demo, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(slug) DO UPDATE SET
      name = excluded.name,
      short_name = excluded.short_name,
      region = excluded.region,
      tagline = excluded.tagline,
      website_url = excluded.website_url,
      contact_email = excluded.contact_email,
      cut_cents = excluded.cut_cents,
      bundle_cut_cents = excluded.bundle_cut_cents,
      active = excluded.active,
      is_demo = excluded.is_demo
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
      c.isDemo ? 1 : 0,
      now
    );
  }
}

export function getCouncilBySlug(db, slug) {
  const clean = String(slug || "").trim().toLowerCase();
  if (!clean || !/^[a-z0-9-]+$/.test(clean)) return null;
  const row = db
    .prepare(
      `SELECT slug, name, short_name, region, tagline, website_url, contact_email, cut_cents, bundle_cut_cents, active, is_demo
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
    isDemo: Boolean(row.is_demo),
  };
}

export function listActiveCouncils(db) {
  return db
    .prepare(
      `SELECT slug, name, short_name, region, tagline, cut_cents, bundle_cut_cents, is_demo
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
      isDemo: Boolean(r.is_demo),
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
    if (idx <= 0) continue;
    if (part.slice(0, idx).trim() === REF_COOKIE) {
      try {
        const val = decodeURIComponent(part.slice(idx + 1).trim()).toLowerCase();
        return /^[a-z0-9-]+$/.test(val) ? val : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function makeRefCookie(slug, isHttps = false) {
  const parts = [
    `${REF_COOKIE}=${encodeURIComponent(slug)}`,
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${REF_MAX_AGE_SECONDS}`,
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
      `SELECT c.slug, c.name, c.short_name, c.region, c.cut_cents, c.bundle_cut_cents, c.is_demo, ca.role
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
      isDemo: Boolean(r.is_demo),
    }));
}

export function userHasCouncilAccess(db, userId, councilSlug) {
  const row = db
    .prepare(
      `SELECT ca.id FROM council_admins ca
       JOIN councils c ON c.slug = ca.council_slug
       WHERE ca.user_id = ? AND ca.council_slug = ? AND c.active = 1`
    )
    .get(userId, councilSlug);
  return Boolean(row);
}

export function getCouncilDashboard(db, council, catalog, defaultSingleCutCents, defaultBundleCutCents) {
  const singleCut = effectiveCouncilCut(council, "single", defaultSingleCutCents, defaultBundleCutCents);
  const bundleCut = effectiveCouncilCut(council, "bundle", defaultSingleCutCents, defaultBundleCutCents);

  const orders = db
    .prepare(
      `SELECT o.id, o.receipt_number, o.order_type, o.course_slug, o.course_title, o.amount_cents,
              o.currency, o.council_cut_cents, o.initial_council_cut_cents, o.amount_refunded_cents, o.status, o.created_at, o.refunded_at, u.full_name AS learner_name
       FROM orders o
       JOIN users u ON u.id = o.user_id
       WHERE o.council_slug = ? AND o.status IN ('paid', 'partially_refunded', 'refunded') AND NOT (o.status = 'refunded' AND o.initial_council_cut_cents = 0)
       ORDER BY o.created_at DESC`
    )
    .all(council.slug);

  const enrollments = db
    .prepare(
      `SELECT e.id, e.user_id, u.full_name AS learner_name, e.course_slug, e.enrolled_at,
              cert.cert_id, cert.score_percent, cert.issued_at
       FROM enrollments e
       JOIN users u ON u.id = e.user_id
       LEFT JOIN certificates cert
         ON cert.user_id = e.user_id AND cert.course_slug = e.course_slug AND cert.revoked = 0
       WHERE e.council_slug = ?
       ORDER BY e.enrolled_at DESC`
    )
    .all(council.slug);

  let grossCents = 0;
  let totalPayoutCents = 0;
  let paidOrdersCount = 0;
  let refundedOrdersCount = 0;
  const ledgerMap = new Map();

  for (const o of orders) {
    const month = (() => {
      try {
        const parts = new Intl.DateTimeFormat("en-CA", {
          timeZone: "America/Edmonton",
          year: "numeric",
          month: "2-digit",
        }).formatToParts(new Date(o.created_at));
        const y = parts.find((x) => x.type === "year")?.value;
        const mo = parts.find((x) => x.type === "month")?.value;
        if (y && mo) return `${y}-${mo}`;
      } catch {}
      return String(o.created_at).slice(0, 7);
    })();
    if (!ledgerMap.has(month)) {
      ledgerMap.set(month, {
        month,
        orderCount: 0,
        singleOrders: 0,
        bundleOrders: 0,
        refundedOrders: 0,
        grossCents: 0,
        payoutCents: 0,
        status: "accrued",
      });
    }
    const m = ledgerMap.get(month);
    if (o.status === "refunded") {
      refundedOrdersCount += 1;
      m.refundedOrders += 1;
      continue;
    }
    paidOrdersCount += 1;
    const netCents = Math.max(0, Number(o.amount_cents || 0) - Number(o.amount_refunded_cents || 0));
    grossCents += netCents;
    totalPayoutCents += o.council_cut_cents;
    m.orderCount += 1;
    if (o.order_type === "bundle") m.bundleOrders += 1;
    else m.singleOrders += 1;
    m.grossCents += netCents;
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
      isDemo: Boolean(council.isDemo),
      storefrontPath: `/c/${council.slug}`,
      singleCutCents: singleCut,
      bundleCutCents: bundleCut,
    },
    summary: {
      attributedOrders: paidOrdersCount,
      refundedOrders: refundedOrdersCount,
      attributedEnrollments: enrollments.length,
      uniqueLearners,
      completions,
      grossCents,
      totalPayoutCents,
      currency: "CAD",
    },
    monthlyLedger,
    enrollments: enrollments.map((e) => {
      const courseMeta = catalog && catalog.bySlug ? catalog.bySlug.get(e.course_slug) : null;
      return {
        learnerName: e.learner_name,
        courseSlug: e.course_slug,
        courseTitle: courseMeta ? courseMeta.title : e.course_slug,
        enrolledAt: e.enrolled_at,
        certId: e.cert_id || null,
        scorePercent: e.score_percent ?? null,
        issuedAt: e.issued_at || null,
      };
    }),
  };
}

export function renderCouncilLedgerCsv(dashboard) {
  const lines = [
    "month,council_slug,orders,single_orders,bundle_orders,refunded_orders,gross_cad,council_payout_cad,status",
  ];
  for (const row of dashboard.monthlyLedger) {
    lines.push(
      [
        row.month,
        dashboard.council.slug,
        row.orderCount,
        row.singleOrders,
        row.bundleOrders,
        row.refundedOrders || 0,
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
      <p class="meta">${c.lessonCount} lessons · ${esc(c.hoursLabel)}</p>
      <p class="p1-btn-row">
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
        `<label class="p2-bundle-opt"><input type="checkbox" name="bundleCourse" value="${esc(c.slug)}"> <span><strong>${esc(c.title)}</strong><br><small>${c.lessonCount} lessons · ${esc(c.hoursLabel)}</small></span></label>`
    )
    .join("\n");

  const badgeText = council.isDemo
    ? `Example Council Storefront (Preview) · ${council.region}`
    : `Community Partner · ${council.region}`;
  const introLine = council.isDemo
    ? `${council.tagline} This is an example preview storefront only — no real council endorsement is implied.`
    : `${council.tagline} Every enrolment from this page supports local adult learning in your community at no extra cost to you.`;

  return `<!DOCTYPE html>
<html lang="en-CA">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(council.name)} · LearnHere</title>
  <meta name="description" content="${esc(council.tagline)}">
  <link rel="stylesheet" href="/assets/site.css?v=24">
  <link rel="stylesheet" href="/assets/phase1.css?v=2">
</head>
<body>
  <a class="skip" href="#main">Skip to the main content</a>
  <header class="site">
    <a class="brand" href="/c/${esc(council.slug)}">
      ${mark}
      <span>
        <strong>${esc(council.shortName)} × LearnHere</strong>
        <small>${esc(council.region)}</small>
      </span>
    </a>
    <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-nav">Menu</button>
    <nav class="site-nav" id="site-nav" aria-label="Primary">
      <a href="/">LearnHere Home</a>
      <a href="/courses/">All Courses</a>
      <a href="/pricing/">Pricing</a>
      <a href="/my-courses/">My Courses</a>
      <a href="/account/" data-auth-nav>Sign in</a>
      <a href="/council/">Council Portal</a>
    </nav>
  </header>
  <main id="main">
    <div class="wrap-wide">
      <section class="p1-enrol-box">
        <p class="p1-badge${council.isDemo ? " p1-badge-warm" : ""}">${esc(badgeText)}</p>
        <h1>${esc(council.name)}</h1>
        <p class="lede">${esc(introLine)}</p>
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
  <script src="/assets/site.js?v=10" defer></script>
  <script src="/assets/phase1-app.js?v=3" defer></script>
</body>
</html>`;
}
