/**
 * Saved-state versions. Version 3 adds the Test Lab and the autopilot. Version 2 added a SKU on every lot, last-call settings
 * on every lot, and a lab section that holds the clock offset.
 * migrateState keeps everything a visitor already made; if it can't, the app
 * falls back to the sample data and says so.
 */
import { LAST_CALL_DEFAULTS } from "./engine.js";
import { newAutopilot } from "./autopilot.js";

export const STATE_VERSION = 3;

export function skuFor(n) {
  return `RAM-${String(Math.max(0, Math.floor(Number(n) || 0))).padStart(6, "0")}`;
}

export function migrateState(saved) {
  if (!saved || typeof saved !== "object" || !Array.isArray(saved.listings) || !Array.isArray(saved.users)) {
    throw new Error("Saved data is not a RAM state");
  }
  if (saved.version === STATE_VERSION) return saved;
  if (saved.version !== 1 && saved.version !== 2) throw new Error(`Unknown saved-state version ${saved.version}`);
  const next = JSON.parse(JSON.stringify(saved));
  if (saved.version === 2) return finishV3(next);
  let serial = 0;
  for (const listing of next.listings) {
    if (!listing.sku) {
      serial += 1;
      listing.sku = skuFor(serial);
    }
    // Lots made before this update keep the rules they were listed under.
    if (!listing.lastCall) listing.lastCall = { ...LAST_CALL_DEFAULTS, enabled: false };
  }
  next.skuSerial = serial;
  next.products = Array.isArray(next.products) ? next.products : [];
  next.lab = { clockOffset: 0, ...(saved.lab || {}) };
  return finishV3(next);
}

/** Version 3 adds the Test Lab settings and the store autopilot. Nothing a visitor made is changed. */
function finishV3(next) {
  if (!Array.isArray(next.products)) next.products = [];
  next.lab = { clockOffset: 0, seed: 1, tick: 0, demand: 1, buyerSerial: 0, storeSerial: 0, worldSerial: 0, ...(next.lab || {}) };
  if (!next.autopilot) next.autopilot = newAutopilot();
  next.version = STATE_VERSION;
  return next;
}
