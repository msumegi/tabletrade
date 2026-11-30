import crypto from "crypto";

const SESSION_DAYS = 14;
const RESET_MINUTES = 30;
export const SESSION_COOKIE = "lh_session";

export function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return { salt, hash };
}

export function verifyPassword(password, salt, expectedHash) {
  const actual = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(expectedHash, "hex");
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function hashToken(raw) {
  return crypto.createHash("sha256").update(String(raw)).digest("hex");
}

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

export function makeSessionCookie(token, isHttps = false) {
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function createSession(db, userId) {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const now = new Date();
  const exp = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  db.prepare(
    "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)"
  ).run(hashToken(rawToken), userId, now.toISOString(), exp.toISOString());
  return rawToken;
}

export function getSessionUser(db, req) {
  const cookies = parseCookies(req.headers.cookie || "");
  const raw = cookies[SESSION_COOKIE];
  if (!raw) return null;
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.full_name, u.created_at, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(hashToken(raw));
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(raw));
    return null;
  }
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    createdAt: row.created_at,
  };
}

export function deleteSession(db, req) {
  const cookies = parseCookies(req.headers.cookie || "");
  const raw = cookies[SESSION_COOKIE];
  if (raw) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(raw));
  }
}

export function createResetToken(db, userId) {
  const rawToken = crypto.randomBytes(24).toString("hex");
  const now = new Date();
  const exp = new Date(now.getTime() + RESET_MINUTES * 60 * 1000);
  db.prepare(
    "INSERT INTO password_resets (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)"
  ).run(hashToken(rawToken), userId, now.toISOString(), exp.toISOString());
  return rawToken;
}

export function consumeResetToken(db, rawToken, newPassword) {
  const hash = hashToken(rawToken);
  const row = db
    .prepare("SELECT token_hash, user_id, expires_at, used_at FROM password_resets WHERE token_hash = ?")
    .get(hash);
  if (!row || row.used_at || new Date(row.expires_at).getTime() <= Date.now()) {
    return false;
  }
  const { salt, hash: pwHash } = hashPassword(newPassword);
  const now = new Date().toISOString();
  db.prepare("UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?").run(
    pwHash,
    salt,
    row.user_id
  );
  db.prepare("UPDATE password_resets SET used_at = ? WHERE token_hash = ?").run(now, hash);
  // Invalidate existing sessions after password reset
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(row.user_id);
  return true;
}
