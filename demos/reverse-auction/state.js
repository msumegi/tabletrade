/**
 * Saved-state versions. Version 2 adds a SKU on every lot, last-call settings
 * on every lot, and a lab section that holds the clock offset.
 * migrateState keeps everything a visitor already made; if it can't, the app
 * falls back to the sample data and says so.
 */
import { LAST_CALL_DEFAULTS } from "./engine.js";
import { createSeed } from "./seed.js";

export const STATE_VERSION = 2;

export function skuFor(n) {
  return `RAM-${String(Math.max(0, Math.floor(Number(n) || 0))).padStart(6, "0")}`;
}

/**
 * The headphone lot is the last-call example that the tour, the How it works page and the client
 * notes all point at. A save made before it existed gets it added, with its bids and bidders.
 */
export function ensureLastCallLot(next, now = Date.now()) {
  if (next.listings.some((listing) => listing.id === "lot-lastcall")) return next;
  const seed = createSeed(now);
  const lot = seed.listings.find((listing) => listing.id === "lot-lastcall");
  if (!lot) return next;
  const serial = Math.max(Number(next.skuSerial) || 0, next.listings.length) + 1;
  next.skuSerial = serial;
  lot.sku = skuFor(serial);
  next.listings.push(lot);
  if (lot.productId && Array.isArray(next.products) && !next.products.some((row) => row.id === lot.productId)) {
    const product = (seed.products || []).find((row) => row.id === lot.productId);
    if (product) next.products.push(product);
  }
  if (!Array.isArray(next.bids)) next.bids = [];
  const haveBid = new Set(next.bids.map((bid) => bid.id));
  const haveUser = new Set(next.users.map((user) => user.id));
  for (const bid of seed.bids.filter((row) => row.listingId === "lot-lastcall")) {
    if (haveBid.has(bid.id)) continue;
    next.bids.push(bid);
    if (!haveUser.has(bid.userId)) {
      const user = seed.users.find((row) => row.id === bid.userId);
      if (user) { next.users.push(user); haveUser.add(user.id); }
    }
  }
  return next;
}

export function migrateState(saved) {
  if (!saved || typeof saved !== "object" || !Array.isArray(saved.listings) || !Array.isArray(saved.users)) {
    throw new Error("Saved data is not a RAM state");
  }
  const offset = Number(saved.lab && saved.lab.clockOffset) || 0;
  if (saved.version === STATE_VERSION) {
    if (!Array.isArray(saved.products)) saved.products = [];
    return ensureLastCallLot(saved, Date.now() + offset);
  }
  if (saved.version !== 1) throw new Error(`Unknown saved-state version ${saved.version}`);
  const next = JSON.parse(JSON.stringify(saved));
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
  next.version = STATE_VERSION;
  return ensureLastCallLot(next, Date.now() + offset);
}
