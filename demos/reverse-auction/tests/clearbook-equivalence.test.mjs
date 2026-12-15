import assert from "node:assert/strict";
import test from "node:test";
import { clearBook, compareBids, priceAtQuantity, roundMoney } from "../engine.js";
import { mulberry32 } from "../sim.js";

/** The original try-every-k version, kept here as the reference the faster one must match. */
function referenceClearBook({ quantity, schedule, bids }) {
  const cents = (n) => Math.round(roundMoney(n) * 100);
  const lot = Math.max(0, Math.floor(Number(quantity) || 0));
  const ranked = (bids || [])
    .map((bid) => ({ ...bid, quantity: Math.floor(Number(bid.quantity) || 0), maxPrice: roundMoney(bid.maxPrice), time: Number(bid.time) || 0 }))
    .filter((bid) => bid.quantity > 0 && bid.id != null)
    .sort(compareBids);
  let best = null;
  for (let k = lot; k >= 1; k -= 1) {
    const price = priceAtQuantity(schedule, k);
    let need = k;
    const fills = [];
    for (const bid of ranked) {
      if (need <= 0) break;
      if (cents(bid.maxPrice) < cents(price)) continue;
      const take = Math.min(bid.quantity, need);
      fills.push({ bidId: bid.id, userId: bid.userId, quantity: take, maxPrice: bid.maxPrice, time: bid.time });
      need -= take;
    }
    if (need === 0) { best = { units: k, clockPrice: price, fills }; break; }
  }
  const clockPrice = best ? best.clockPrice : priceAtQuantity(schedule, 0);
  const fills = best ? best.fills : [];
  const filled = new Set(fills.map((row) => row.bidId));
  const units = best ? best.units : 0;
  return { units, clockPrice: roundMoney(clockPrice), gross: roundMoney(clockPrice * units), fills, pendingBidIds: ranked.filter((bid) => !filled.has(bid.id)).map((bid) => bid.id), soldOut: lot > 0 && units >= lot };
}

test("the faster clearBook gives the same book as trying every k (1,500 random lots)", () => {
  const rng = mulberry32(2026);
  for (let round = 0; round < 1500; round += 1) {
    const quantity = 1 + Math.floor(rng() * 40);
    const floor = 20 + Math.floor(rng() * 60);
    const steps = 1 + Math.floor(rng() * 5);
    const schedule = [{ qty: 0, price: floor + steps * 7 }];
    let qty = 0;
    for (let s = 1; s <= steps; s += 1) {
      qty = Math.min(quantity, qty + 1 + Math.floor(rng() * Math.max(1, quantity / steps)));
      if (qty <= schedule[schedule.length - 1].qty) break;
      schedule.push({ qty, price: s === steps ? floor : floor + (steps - s) * 7 });
    }
    if (schedule.length < 2) continue;
    schedule[schedule.length - 1].price = floor;
    const count = Math.floor(rng() * 12);
    const bids = Array.from({ length: count }, (_, i) => ({
      id: `b${i}`, userId: `u${i}`, quantity: 1 + Math.floor(rng() * 6), maxPrice: floor + Math.floor(rng() * (steps * 7 + 5)) + (rng() < 0.3 ? 0.5 : 0), time: Math.floor(rng() * 10),
    }));
    assert.deepEqual(clearBook({ quantity, schedule, bids }), referenceClearBook({ quantity, schedule, bids }), JSON.stringify({ quantity, schedule, bids }));
  }
});
