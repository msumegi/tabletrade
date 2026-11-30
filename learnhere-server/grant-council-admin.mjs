#!/usr/bin/env node
import { openDatabase } from "./db.mjs";
import { seedCouncils, getCouncilBySlug, grantCouncilAdmin } from "./councils.mjs";

const [emailArg, slugArg] = process.argv.slice(2);
if (!emailArg || !slugArg) {
  console.error("Usage: node learnhere-server/grant-council-admin.mjs <user-email> <council-slug>");
  process.exit(1);
}
const dbPath = process.env.LEARNHERE_DB_PATH || "/tmp/learnhere-phase2.sqlite";
const db = openDatabase(dbPath);
seedCouncils(db);

const user = db.prepare("SELECT id, email, full_name FROM users WHERE email = ?").get(emailArg.trim().toLowerCase());
if (!user) {
  console.error(`User not found: ${emailArg}`);
  process.exit(1);
}
const council = getCouncilBySlug(db, slugArg);
if (!council) {
  console.error(`Active council not found: ${slugArg}`);
  process.exit(1);
}
grantCouncilAdmin(db, user.id, council.slug, "readonly");
console.log(`Granted read-only Council Partner Portal access: ${user.email} -> ${council.name} (${council.slug})`);
db.close();
