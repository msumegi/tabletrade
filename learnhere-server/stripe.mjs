import crypto from "crypto";

export function verifyStripeSignature(rawBody, signatureHeader, webhookSecret, toleranceSec = 300) {
  if (!signatureHeader || !webhookSecret) return false;
  const parts = {};
  for (const piece of String(signatureHeader).split(",")) {
    const [k, v] = piece.split("=");
    if (k && v) {
      if (!parts[k.trim()]) parts[k.trim()] = [];
      parts[k.trim()].push(v.trim());
    }
  }
  const timestamp = parts.t && parts.t[0];
  const signatures = parts.v1 || [];
  if (!timestamp || !signatures.length) return false;

  const ageSec = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(ageSec) || ageSec > toleranceSec) return false;

  const signedPayload = `${timestamp}.${rawBody}`;
  const expected = crypto
    .createHmac("sha256", webhookSecret)
    .update(signedPayload, "utf8")
    .digest("hex");

  const expectedBuf = Buffer.from(expected, "hex");
  return signatures.some((sig) => {
    try {
      const sigBuf = Buffer.from(sig, "hex");
      return sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf);
    } catch {
      return false;
    }
  });
}

export async function createStripeCheckoutSession({
  stripeSecretKey,
  baseUrl,
  user,
  orderType = "single",
  course,
  bundleCourses = [],
  amountCents,
  currency = "cad",
  councilSlug = "",
}) {
  const params = new URLSearchParams();
  params.set("mode", "payment");
  params.set("customer_email", user.email);

  if (orderType === "bundle") {
    const slugs = bundleCourses.map((c) => c.slug);
    const titles = bundleCourses.map((c) => c.title).join(", ");
    params.set("success_url", `${baseUrl}/my-courses/?checkout=success&bundle=1`);
    params.set("cancel_url", `${baseUrl}/pricing/?checkout=cancelled`);
    params.set("line_items[0][quantity]", "1");
    params.set("line_items[0][price_data][currency]", currency.toLowerCase());
    params.set("line_items[0][price_data][unit_amount]", String(amountCents));
    params.set("line_items[0][price_data][product_data][name]", "LearnHere 3-Course Job-Ready Bundle");
    params.set(
      "line_items[0][price_data][product_data][description]",
      `Includes: ${titles}. Self-paced Canadian non-credit courses (not accredited).`
    );
    params.set("metadata[order_type]", "bundle");
    params.set("metadata[course_slugs]", slugs.join(","));
  } else {
    params.set(
      "success_url",
      `${baseUrl}/my-courses/?checkout=success&course=${encodeURIComponent(course.slug)}`
    );
    params.set("cancel_url", `${baseUrl}/courses/${encodeURIComponent(course.slug)}/?checkout=cancelled`);
    params.set("line_items[0][quantity]", "1");
    params.set("line_items[0][price_data][currency]", currency.toLowerCase());
    params.set("line_items[0][price_data][unit_amount]", String(amountCents));
    params.set("line_items[0][price_data][product_data][name]", `${course.title} — LearnHere`);
    params.set(
      "line_items[0][price_data][product_data][description]",
      "Self-paced Canadian online course (non-credit, not accredited). Operated by Range Road Technologies."
    );
    params.set("metadata[order_type]", "single");
    params.set("metadata[course_slug]", course.slug);
  }

  params.set("metadata[user_id]", String(user.id));
  if (councilSlug) {
    params.set("metadata[council_slug]", councilSlug);
  }

  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${stripeSecretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: params.toString(),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error((data && data.error && data.error.message) || `Stripe error ${res.status}`);
  }
  return { sessionId: data.id, url: data.url };
}

export function generateReceiptNumber() {
  const d = new Date();
  const ymd = d.toISOString().slice(0, 10).replace(/-/g, "");
  const rand = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `LH-REC-${ymd}-${rand}`;
}

export function recordPaidOrderAndEnrollment(
  db,
  {
    userId,
    orderType = "single",
    courseSlug,
    courseTitle,
    courseSlugs = null,
    amountCents,
    currency,
    stripeSessionId,
    stripePaymentIntent = null,
    paymentMode,
    councilSlug = null,
    councilCutCents = 0,
  }
) {
  const slugsToEnroll =
    Array.isArray(courseSlugs) && courseSlugs.length ? courseSlugs : [courseSlug];

  const existing = db
    .prepare("SELECT id, receipt_number FROM orders WHERE stripe_session_id = ?")
    .get(stripeSessionId);
  if (existing) {
    const now = new Date().toISOString();
    for (const s of slugsToEnroll) {
      db.prepare(
        `INSERT OR IGNORE INTO enrollments (user_id, course_slug, order_id, enrolled_at, council_slug)
         VALUES (?, ?, ?, ?, ?)`
      ).run(userId, s, existing.id, now, councilSlug || null);
    }
    return {
      orderId: existing.id,
      receiptNumber: existing.receipt_number,
      enrolledCourses: slugsToEnroll,
      alreadyRecorded: true,
    };
  }

  const now = new Date().toISOString();
  const receiptNumber = generateReceiptNumber();
  const bundleJson = orderType === "bundle" ? JSON.stringify(slugsToEnroll) : null;

  const info = db
    .prepare(
      `INSERT INTO orders
        (receipt_number, user_id, course_slug, course_title, amount_cents, currency, stripe_session_id,
         stripe_payment_intent, payment_mode, status, created_at, order_type, bundle_courses_json, council_slug, council_cut_cents)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?, ?, ?)`
    )
    .run(
      receiptNumber,
      userId,
      orderType === "bundle" ? "bundle-3" : courseSlug,
      courseTitle,
      amountCents,
      currency.toUpperCase(),
      stripeSessionId,
      stripePaymentIntent || null,
      paymentMode,
      now,
      orderType,
      bundleJson,
      councilSlug || null,
      councilSlug ? councilCutCents : 0
    );

  const orderId = Number(info.lastInsertRowid);
  for (const s of slugsToEnroll) {
    db.prepare(
      `INSERT OR IGNORE INTO enrollments (user_id, course_slug, order_id, enrolled_at, council_slug)
       VALUES (?, ?, ?, ?, ?)`
    ).run(userId, s, orderId, now, councilSlug || null);
  }

  return { orderId, receiptNumber, enrolledCourses: slugsToEnroll, alreadyRecorded: false };
}

/**
 * M12: Refund clawback — marks order refunded, zeros council_cut_cents, and removes
 * enrollments tied to that order.
 */
export function recordOrderRefund(db, { stripeSessionId = null, stripePaymentIntent = null, receiptNumber = null }) {
  let order = null;
  if (stripeSessionId) {
    order = db.prepare("SELECT id, status FROM orders WHERE stripe_session_id = ?").get(stripeSessionId);
  }
  if (!order && stripePaymentIntent) {
    order = db.prepare("SELECT id, status FROM orders WHERE stripe_payment_intent = ?").get(stripePaymentIntent);
  }
  if (!order && receiptNumber) {
    order = db.prepare("SELECT id, status FROM orders WHERE receipt_number = ?").get(receiptNumber);
  }
  if (!order) return { refunded: false, reason: "order_not_found" };

  const now = new Date().toISOString();
  db.prepare(
    "UPDATE orders SET status = 'refunded', council_cut_cents = 0, refunded_at = ? WHERE id = ?"
  ).run(now, order.id);
  db.prepare("DELETE FROM enrollments WHERE order_id = ?").run(order.id);
  return { refunded: true, orderId: order.id };
}
