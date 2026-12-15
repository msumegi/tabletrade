/**
 * Saved-state versions. Version 3 adds the Test Lab and the autopilot. Version 2 added a SKU on every lot, last-call settings
 * on every lot, and a lab section that holds the clock offset.
 * migrateState keeps everything a visitor already made; if it can't, the app
 * falls back to the sample data and says so.
 */
import { LAST_CALL_DEFAULTS } from "./engine.js";
import { newAutopilot } from "./autopilot.js";
import { createSeed } from "./seed.js";
import { reopenReplay } from "./replay.js";

export const STATE_VERSION = 3;

/**
 * The wireless-earbuds lot replays the client's example: 10 units, price steps at 5 and 10 units, no bids to start.
 * A save made before this update gets the lot brought up to date. Bids from real visitors stay; sample bids go.
 */
export function ensureReplayLot(next, now = Date.now()) {
  const lot = next.listings.find((listing) => listing.id === "lot-earbuds");
  if (!lot) return next;
  if (lot.replay) { reopenReplay(lot, next.bids, now); return next; }
  const fresh = createSeed(now).listings.find((listing) => listing.id === "lot-earbuds");
  if (!fresh) return next;
  Object.assign(lot, { quantity: fresh.quantity, floorPrice: fresh.floorPrice, schedule: fresh.schedule, stepMode: fresh.stepMode, replay: true, showPending: true });
  if (Array.isArray(next.bids)) next.bids = next.bids.filter((bid) => bid.listingId !== "lot-earbuds" || !bid.simulated);
  reopenReplay(lot, next.bids, now, true); // the old window belonged to the old 6-unit lot: start a fresh one
  return next;
}

/** Older saves get the two earlier copy-paper runs, so the seller stats have price steps to show. */
export function ensureHistoryLots(next, now = Date.now()) {
  const paper = next.listings.find((listing) => listing.id === "lot-closed");
  if (!paper || next.listings.some((listing) => listing.id === "lot-closed-wk2")) return next;
  const seed = createSeed(now);
  for (const id of ["lot-closed-wk2", "lot-closed-wk3"]) {
    const lot = seed.listings.find((listing) => listing.id === id);
    if (!lot) continue;
    next.listings.push({ ...lot, productId: paper.productId, sku: paper.sku });
    if (!Array.isArray(next.bids)) next.bids = [];
    const have = new Set(next.bids.map((bid) => bid.id));
    for (const bid of seed.bids.filter((row) => row.listingId === id && !have.has(row.id))) next.bids.push(bid);
  }
  return next;
}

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
    return ensureHistoryLots(ensureReplayLot(ensureLastCallLot(saved, Date.now() + offset)));
  }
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
  return ensureHistoryLots(ensureReplayLot(ensureLastCallLot(next, Date.now() + (Number(next.lab.clockOffset) || 0))));
}
