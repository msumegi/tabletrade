/**
 * Plain functions that work out what a lot's book, last call and phase are from a list of bids.
 * The app, the dashboard and the autopilot all use these, so they always agree.
 */
import { clearBook, closeOut, feeRate, listingPhase, roundMoney, simulatedClaim } from "./engine.js";

export function groupBids(bids) {
  const map = new Map();
  for (const bid of bids) {
    if (!map.has(bid.listingId)) map.set(bid.listingId, []);
    map.get(bid.listingId).push(bid);
  }
  return map;
}

export function bookFor(listing, bids) {
  return clearBook({ quantity: listing.quantity, schedule: listing.schedule, bids });
}

export function lastCallFor(listing, book, bids, users, now) {
  return closeOut({
    listing, book, bids, now,
    claims: (listing.lastCall && listing.lastCall.claims) || {},
    autoClaim: ({ bid, unfilled, price }) => (users.get(bid.userId)?.simulated ? simulatedClaim({ bid, unfilled, price }) : undefined),
  });
}

/** Everything the dashboard and autopilot need to know about one lot at one moment. */
export function lotResult({ listing, bids, users, now }) {
  const book = bookFor(listing, bids);
  const call = now >= listing.end ? lastCallFor(listing, book, bids, users, now) : null;
  const phase = listingPhase(listing, book, now, call);
  const lastUnits = call && call.applies ? call.awardedUnits : 0;
  const soldUnits = book.units + lastUnits;
  const price = book.clockPrice;
  const revenue = roundMoney(soldUnits * price);
  const fees = roundMoney(revenue * feeRate(price));
  const profit = roundMoney(revenue - fees - soldUnits * (Number(listing.unitCost) || 0));
  let soldOutAt = null;
  if (book.soldOut) {
    const times = new Map(bids.map((bid) => [bid.id, Number(bid.time) || 0]));
    soldOutAt = Math.max(...book.fills.map((row) => times.get(row.bidId) || 0));
  }
  return { phase, book, call, units: book.units, lastUnits, soldUnits, price, revenue, fees, profit, soldOut: book.soldOut, soldOutAt };
}
