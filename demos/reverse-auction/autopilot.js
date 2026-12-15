/**
 * Store autopilot, lite. A seller sets one rule; the app opens lots from stock, prices them,
 * lets them close (last call included), learns from the result, and relists what is left.
 * It runs only on the Test Lab's simulated clock: a browser cannot run on a schedule while closed.
 * Hard rules: never a price below the floor, never more units than are left in stock, never more live lots than allowed.
 */
import { buildLinearSchedule, roundMoney, validateSchedule } from "./engine.js";
import { stockLedger } from "./catalog.js";
import { HOUR, lotFromProduct } from "./world.js";

export const DAY = 24 * HOUR;
export const RULE_DEFAULTS = {
  enabled: false, mode: "approve", lotHours: 24, startPct: 15, floorPct: 15, minMargin: 10,
  lotSize: 10, maxLive: 3, lastCall: true,
};
const ADJUST_MIN = 0.8;
const ADJUST_MAX = 1.2;

export function newAutopilot() {
  return { rules: {}, log: [], digests: [], lastDay: null, serial: 0 };
}

export function ruleOf(state, sellerId) {
  return state.autopilot.rules[sellerId] || null;
}

export function ensureRule(state, sellerId) {
  const ap = state.autopilot;
  if (!ap.rules[sellerId]) ap.rules[sellerId] = { ...RULE_DEFAULTS, adjust: {}, hist: {}, pending: [], oos: {} };
  return ap.rules[sellerId];
}

/** Start and floor for a product. The floor is a hard rule: the higher of reference minus a margin and cost plus a minimum margin. */
export function priceFor(rule, product) {
  const ref = Number(product.referencePrice) || 0;
  if (!(ref > 0)) return null;
  const cost = Number(product.unitCost) || 0;
  const floor = roundMoney(Math.max(ref * (1 - rule.floorPct / 100), cost * (1 + rule.minMargin / 100)));
  const adjust = Math.min(ADJUST_MAX, Math.max(ADJUST_MIN, rule.adjust[product.id] ?? 1));
  const start = roundMoney(Math.max(ref * (1 + rule.startPct / 100) * adjust, floor + 1));
  return { start, floor };
}

export function logEvent(state, sellerId, now, text) {
  state.autopilot.log.unshift({ t: now, sellerId, text });
  if (state.autopilot.log.length > 80) state.autopilot.log.length = 80;
}

/** The working notes for one step of the clock: results are worked out once per lot per step. */
export function makeCtx({ state, now, rng, byLot, users, result }) {
  return { state, now, rng, byLot, users, result, memo: new Map() };
}

function ledgerFor(ctx, product) {
  const { state } = ctx;
  return stockLedger({
    product,
    listings: state.listings.filter((row) => row.productId === product.id),
    soldOf: (listing) => ctx.result(listing).soldUnits,
    isClosed: (listing) => ctx.result(listing).phase === "closed",
  });
}
export { ledgerFor as stockFor };

function createLot(ctx, rule, seller, product, quantity) {
  const { state, now } = ctx;
  const prices = priceFor(rule, product);
  if (!prices || quantity < 1) return null;
  const schedule = buildLinearSchedule({ startPrice: prices.start, floorPrice: prices.floor, stepCount: 3, quantity });
  if (validateSchedule(schedule, { startPrice: prices.start, floorPrice: prices.floor, quantity }).length) return null;
  state.autopilot.serial += 1;
  const listing = lotFromProduct({
    id: `ap-${state.autopilot.serial.toString(36)}`, product, seller, quantity, start: now, hours: rule.lotHours,
    startPrice: prices.start, floorPrice: prices.floor,
    lastCall: { enabled: !!rule.lastCall, windowMs: 2 * HOUR, maxUnits: null },
    extra: { sim: true, autopilot: { handled: false } },
  });
  state.listings.push(listing);
  return listing;
}

function learn(ctx, rule, listing, res) {
  const pid = listing.productId;
  const share = res.soldUnits / listing.quantity;
  rule.hist[pid] = [...(rule.hist[pid] || []), share].slice(-2);
  const before = rule.adjust[pid] ?? 1;
  let next = before;
  const hist = rule.hist[pid];
  if (hist.length === 2 && hist.every((x) => x < 0.6)) next = before * 0.95;
  else if (res.soldOut && res.soldOutAt != null && res.soldOutAt - listing.start < 0.25 * (listing.end - listing.start)) next = before * 1.05;
  next = roundMoney(Math.min(ADJUST_MAX, Math.max(ADJUST_MIN, next)) * 1000) / 1000;
  if (next !== before) {
    rule.adjust[pid] = next;
    logEvent(ctx.state, listing.sellerId, ctx.now, `${listing.title}: start price ${next < before ? "lowered" : "raised"} to ${Math.round(next * 100)}% of the base start (sell-through ${Math.round(share * 100)}%).`);
  }
}

/** One step of the autopilot. Call once per clock tick. */
export function autopilotStep(ctx) {
  const { state, now } = ctx;
  for (const [sellerId, rule] of Object.entries(state.autopilot.rules)) {
    const seller = ctx.users.get(sellerId);
    if (!rule.enabled || !seller) continue;
    const mine = state.listings.filter((row) => row.sellerId === sellerId);
    for (const listing of mine) {
      if (!listing.autopilot || listing.autopilot.handled) continue;
      const res = ctx.result(listing);
      if (res.phase === "closed") {
        listing.autopilot.handled = true;
        learn(ctx, rule, listing, res);
        logEvent(state, sellerId, now, `${listing.title} closed: ${res.soldUnits} of ${listing.quantity} sold at ${res.price.toFixed(2)}${res.lastUnits ? ` (${res.lastUnits} at last call)` : ""}.`);
      }
    }
    let live = mine.filter((row) => ctx.result(row).phase !== "closed").length;
    const products = state.products.filter((row) => row.sellerId === sellerId && Number(row.referencePrice) > 0);
    const ranked = products.map((product) => ({ product, ledger: ledgerFor(ctx, product) })).sort((a, b) => b.ledger.available - a.ledger.available);
    for (const { product, ledger } of ranked) {
      if (live + rule.pending.length >= rule.maxLive) break;
      if (mine.some((row) => row.productId === product.id && ctx.result(row).phase !== "closed")) continue;
      if (rule.pending.some((row) => row.productId === product.id)) continue;
      const quantity = Math.min(rule.lotSize, ledger.available);
      if (quantity < 1) {
        if (!rule.oos[product.id]) { rule.oos[product.id] = true; logEvent(state, sellerId, now, `${product.title} is out of stock, so it is not relisted.`); }
        continue;
      }
      delete rule.oos[product.id];
      if (rule.mode === "auto") {
        const lot = createLot(ctx, rule, seller, product, quantity);
        if (lot) { live += 1; logEvent(state, sellerId, now, `Opened ${lot.title}: ${quantity} units, ${lot.schedule[0].price.toFixed(2)} down to ${lot.floorPrice.toFixed(2)}.`); }
      } else {
        rule.pending.push({ productId: product.id, quantity });
        logEvent(state, sellerId, now, `A batch is waiting for your approval: ${product.title}, ${quantity} units.`);
      }
    }
  }
}

/** Approve the waiting batch: the lots open now, at today's prices and stock. */
export function approveBatch(ctx, sellerId) {
  const rule = ctx.state.autopilot.rules[sellerId];
  const seller = ctx.users.get(sellerId);
  if (!rule || !seller) return 0;
  let opened = 0;
  for (const draft of rule.pending) {
    const product = ctx.state.products.find((row) => row.id === draft.productId);
    if (!product) continue;
    const available = ledgerFor(ctx, product).available;
    const lot = createLot(ctx, rule, seller, product, Math.min(draft.quantity, available));
    if (lot) { opened += 1; logEvent(ctx.state, sellerId, ctx.now, `Approved and opened ${lot.title}: ${lot.quantity} units.`); }
  }
  rule.pending = [];
  return opened;
}

export function stopAll(state) {
  let n = 0;
  for (const rule of Object.values(state.autopilot.rules)) { if (rule.enabled) n += 1; rule.enabled = false; rule.pending = []; }
  return n;
}

/** Writes a plain daily summary for each store that did something that day. */
export function digestDays(ctx) {
  const { state, now } = ctx;
  const ap = state.autopilot;
  const today = Math.floor(now / DAY);
  if (ap.lastDay == null) { ap.lastDay = today; return; }
  while (ap.lastDay < today) {
    const from = ap.lastDay * DAY;
    const to = from + DAY;
    for (const [sellerId, rule] of Object.entries(ap.rules)) {
      const lots = state.listings.filter((row) => row.sellerId === sellerId && row.autopilot);
      const opened = lots.filter((row) => row.start >= from && row.start < to).length;
      const ended = lots.filter((row) => row.end >= from && row.end < to).map((row) => ctx.result(row));
      if (!opened && !ended.length) continue;
      const units = ended.reduce((sum, res) => sum + res.soldUnits, 0);
      const revenue = ended.reduce((sum, res) => sum + res.revenue, 0);
      const outs = ended.filter((res) => res.soldOut).length;
      const text = `${opened} ${opened === 1 ? "lot" : "lots"} opened, ${outs} sold out, ${units} units sold${units ? `, average price ${(revenue / units).toFixed(2)}` : ""}${rule.pending.length ? `, ${rule.pending.length} ${rule.pending.length === 1 ? "batch" : "batches"} waiting for approval` : ""}.`;
      ap.digests.unshift({ sellerId, day: from, text });
    }
    ap.lastDay += 1;
  }
  if (ap.digests.length > 40) ap.digests.length = 40;
}
