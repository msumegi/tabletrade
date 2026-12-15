/**
 * Yield simulator. A labelled sample demand model, not a prediction.
 *
 * It makes a crowd of pretend buyers, each with a willingness to pay near a
 * market price, a wanted quantity and an arrival time. It runs the real
 * clearBook, then the real closeOut (last call), then the real feeRate, many
 * times with a fixed seed, and reports the low-typical-high range (10th, 50th
 * and 90th percentile). Same inputs and seed always give the same numbers.
 * No Math.random() anywhere: randomness comes from mulberry32(seed).
 */
import { clearBook, closeOut, feeRate, roundMoney, simulatedClaim } from "./engine.js";

export const SIM_DEFAULTS = Object.freeze({
  runs: 500,
  seed: 20261215,
  sigma: 0.12,
  reachHours: 36,
  claimTolerance: 0.1,
  arrivalShape: "front-and-back",
});

/** Interested buyers over a long run, sized so a lot's demand is about twice its quantity. A labelled sample default. */
export function defaultBuyers(quantity) {
  const qtyMax = Math.max(5, Math.ceil(quantity / 6));
  const average = 0.5 + qtyMax * 0.25;
  return Math.max(4, Math.ceil((2 * quantity) / average));
}

/** Runs that keep the answer under about 150 ms on a slow phone: fewer runs for very large lots. */
export function suggestedRuns(quantity) {
  const q = Number(quantity) || 0;
  return q <= 60 ? SIM_DEFAULTS.runs : q <= 200 ? 250 : 120;
}

export const CURVE_HOURS = [6, 12, 24, 48, 72, 120, 168];

/** Small seeded random generator. Returns numbers in [0, 1). */
export function mulberry32(seed) {
  let a = (Number(seed) || 0) >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rng) {
  const u = Math.max(rng(), 1e-12);
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Where in the lot's window a buyer shows up, 0 = open, 1 = close. */
function arrival(rng, shape) {
  if (shape === "even") return rng();
  const pick = rng();
  if (pick < 0.35) return rng() * 0.1;
  if (pick < 0.6) return 0.9 + rng() * 0.1;
  return 0.1 + rng() * 0.8;
}

export function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function spread(values, digits = 2) {
  const sorted = [...values].sort((a, b) => a - b);
  const round = (n) => Number(n.toFixed(digits));
  return { p10: round(percentile(sorted, 0.1)), p50: round(percentile(sorted, 0.5)), p90: round(percentile(sorted, 0.9)) };
}

function simBids(rng, params) {
  const { quantity, floor, start, reference, sigma, count, qtyMax, shape } = params;
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    const wtp = reference * Math.exp(sigma * normal(rng));
    const qty = 1 + Math.floor(rng() * rng() * qtyMax);
    const at = arrival(rng, shape);
    if (wtp < floor) continue; // would not bid: the lowest allowed bid is the floor
    rows.push({ id: `s${String(i).padStart(4, "0")}`, userId: `s${i}`, quantity: Math.min(qty, quantity), maxPrice: roundMoney(Math.min(wtp, start)), time: Math.round(at * 1e6), at });
  }
  return rows.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

/** One pretend run: stop the moment the lot sells out, then offer last call. */
function oneRun(rng, listing, params, lastCall) {
  const bids = simBids(rng, params);
  const book = (list) => clearBook({ quantity: listing.quantity, schedule: listing.schedule, bids: list });
  let used = bids;
  let soldOutAt = null;
  if (bids.length && book(bids).soldOut) {
    let lo = 1;
    let hi = bids.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (book(bids.slice(0, mid)).soldOut) hi = mid;
      else lo = mid + 1;
    }
    used = bids.slice(0, lo);
    soldOutAt = used[used.length - 1].at;
  }
  const final = book(used);
  let units = final.units;
  let price = final.units > 0 ? final.clockPrice : 0;
  let recovered = 0;
  if (!soldOutAt && lastCall && final.units > 0) {
    const result = closeOut({
      listing: { quantity: listing.quantity, floorPrice: listing.floorPrice, end: 0, lastCall },
      book: final,
      bids: used,
      now: 1,
      autoClaim: ({ bid, qtyOffered, price: offered }) => simulatedClaim({ bid, qtyOffered, price: offered, tolerance: params.claimTolerance }),
    });
    recovered = result.awardedUnits;
    units += recovered;
  }
  const revenue = roundMoney(units * price);
  const fees = roundMoney(revenue * feeRate(price));
  const profit = roundMoney(revenue - fees - units * params.unitCost);
  const days = Math.max(1 / 24, ((soldOutAt == null ? 1 : soldOutAt) * params.hours) / 24);
  return { units, price, recovered, revenue, fees, profit, profitPerDay: roundMoney(profit / days), soldOut: units >= listing.quantity };
}

/**
 * simulate({ listing, unitCost, reference, buyers, sigma, arrivalShape, runs, seed, hours, claimTolerance, lastCall })
 * listing needs quantity, floorPrice and schedule. hours defaults to the lot's window.
 */
export function simulate({ listing, unitCost = 0, reference, buyers, sigma, arrivalShape, runs, seed, hours, claimTolerance, lastCall } = {}) {
  const start = listing.schedule[0].price;
  const cfg = {
    runs: Math.max(1, Math.floor(runs ?? SIM_DEFAULTS.runs)),
    seed: seed ?? SIM_DEFAULTS.seed,
    sigma: sigma ?? SIM_DEFAULTS.sigma,
    buyers: Math.max(0, Math.floor(buyers ?? defaultBuyers(listing.quantity))),
    reference: reference ?? roundMoney(start * 0.85),
    arrivalShape: arrivalShape ?? SIM_DEFAULTS.arrivalShape,
    claimTolerance: claimTolerance ?? SIM_DEFAULTS.claimTolerance,
    hours: Number(hours ?? (listing.end - listing.start) / 3600000) || 24,
  };
  const lc = lastCall === undefined ? listing.lastCall : lastCall;
  const lastCallOn = Boolean(lc && lc.enabled);
  const reach = 1 - Math.exp(-cfg.hours / SIM_DEFAULTS.reachHours);
  const params = {
    quantity: listing.quantity,
    floor: listing.floorPrice,
    start,
    reference: cfg.reference,
    sigma: cfg.sigma,
    count: Math.round(cfg.buyers * reach),
    qtyMax: Math.max(5, Math.ceil(listing.quantity / 6)),
    shape: cfg.arrivalShape,
    unitCost,
    hours: cfg.hours,
    claimTolerance: cfg.claimTolerance,
  };
  const rng = mulberry32(cfg.seed);
  const out = [];
  for (let i = 0; i < cfg.runs; i += 1) out.push(oneRun(rng, listing, params, lastCallOn ? lc : null));
  const sold = out.filter((row) => row.units > 0);
  const pick = (key) => out.map((row) => row[key]);
  return {
    label: "Sample demand model, not a prediction",
    runs: cfg.runs,
    seed: cfg.seed,
    assumptions: { reference: cfg.reference, buyers: cfg.buyers, buyersSeen: params.count, sigma: cfg.sigma, hours: cfg.hours, arrivalShape: cfg.arrivalShape, lastCall: lastCallOn },
    units: spread(pick("units"), 1),
    sellThrough: spread(out.map((row) => (row.units / listing.quantity) * 100), 1),
    finalPrice: sold.length ? spread(sold.map((row) => row.price)) : null,
    revenue: spread(pick("revenue")),
    fees: spread(pick("fees")),
    profit: spread(pick("profit")),
    profitPerDay: spread(pick("profitPerDay")),
    lastCallUnits: spread(pick("recovered"), 1),
    sellOutChance: out.filter((row) => row.soldOut).length / out.length,
    noSaleChance: out.filter((row) => row.units === 0).length / out.length,
    minPrice: sold.length ? Math.min(...sold.map((row) => row.price)) : null,
  };
}

/** Units sold against how long the lot runs. bestHours: shortest run whose typical sell-through meets the target. */
export function durationCurve({ hoursList = CURVE_HOURS, target = 90, curveRuns = 150, ...params } = {}) {
  const rows = hoursList.map((hours) => {
    const result = simulate({ ...params, hours, runs: curveRuns });
    return { hours, units: result.units, sellThrough: result.sellThrough, profit: result.profit, sellOutChance: result.sellOutChance };
  });
  const best = rows.find((row) => row.sellThrough.p50 >= target);
  return { rows, target, bestHours: best ? best.hours : null };
}
