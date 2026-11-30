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
  course,
  currency = "cad",
}) {
  const params = new URLSearchParams();
  params.set("mode", "payment");
  params.set("customer_email", user.email);
  params.set("success_url", `${baseUrl}/my-courses/?checkout=success&course=${encodeURIComponent(course.slug)}`);
  params.set("cancel_url", `${baseUrl}/courses/${encodeURIComponent(course.slug)}/?checkout=cancelled`);
  params.set("line_items[0][quantity]", "1");
  params.set("line_items[0][price_data][currency]", currency.toLowerCase());
  params.set("line_items[0][price_data][unit_amount]", String(course.priceCents));
  params.set("line_items[0][price_data][product_data][name]", `${course.title} — LearnHere`);
  params.set(
    "line_items[0][price_data][product_data][description]",
    "Self-paced Canadian online course (non-credit, not accredited). Operated by Range Road Technologies."
  );
  params.set("metadata[user_id]", String(user.id));
  params.set("metadata[course_slug]", course.slug);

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
  const rand = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `LH-REC-${ymd}-${rand}`;
}

export function recordPaidOrderAndEnrollment(
  db,
  { userId, courseSlug, courseTitle, amountCents, currency, stripeSessionId, paymentMode }
) {
  const existing = db
    .prepare("SELECT id, receipt_number FROM orders WHERE stripe_session_id = ?")
    .get(stripeSessionId);
  if (existing) {
    db.prepare(
      `INSERT OR IGNORE INTO enrollments (user_id, course_slug, order_id, enrolled_at)
       VALUES (?, ?, ?, ?)`
    ).run(userId, courseSlug, existing.id, new Date().toISOString());
    return { orderId: existing.id, receiptNumber: existing.receipt_number, alreadyRecorded: true };
  }

  const now = new Date().toISOString();
  const receiptNumber = generateReceiptNumber();
  const info = db
    .prepare(
      `INSERT INTO orders
        (receipt_number, user_id, course_slug, course_title, amount_cents, currency, stripe_session_id, payment_mode, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?)`
    )
    .run(
      receiptNumber,
      userId,
      courseSlug,
      courseTitle,
      amountCents,
      currency.toUpperCase(),
      stripeSessionId,
      paymentMode,
      now
    );

  const orderId = Number(info.lastInsertRowid);
  db.prepare(
    `INSERT OR IGNORE INTO enrollments (user_id, course_slug, order_id, enrolled_at)
     VALUES (?, ?, ?, ?)`
  ).run(userId, courseSlug, orderId, now);

  db.prepare(
    `UPDATE checkout_sessions SET status = 'completed', completed_at = ? WHERE session_id = ?`
  ).run(now, stripeSessionId);

  return { orderId, receiptNumber, alreadyRecorded: false };
}
