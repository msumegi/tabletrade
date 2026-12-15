import assert from "node:assert/strict";
import test from "node:test";
import {
  LAST_CALL_DEFAULTS,
  clearBook,
  closeOut,
  compareBids,
  feeRate,
  listingPhase,
  orderMoney,
  priceAtQuantity,
  settlement,
  simulatedClaim,
} from "../engine.js";
import { mulberry32 } from "../sim.js";

const H = 60 * 60 * 1000;
/** The client's note: start $120, floor $80, 10 units, price $90 once 7 are filled. */
const SCHEDULE = [
  { qty: 0, price: 120 },
  { qty: 2, price: 110 },
  { qty: 4, price: 100 },
  { qty: 7, price: 90 },
  { qty: 10, price: 80 },
];
const END = 1_000_000;
const lot = (extra = {}) => ({ id: "lot", quantity: 10, floorPrice: 80, schedule: SCHEDULE, start: 0, end: END, lastCall: { ...LAST_CALL_DEFAULTS }, ...extra });
const bid = (id, userId, quantity, maxPrice, time) => ({ id, listingId: "lot", userId, quantity, maxPrice, time });
const clientBids = () => [
  bid("dana", "u-dana", 3, 100, 1),
  bid("chris", "u-chris", 2, 95, 2),
  bid("avery", "u-avery", 2, 90, 3),
  bid("jordan", "u-jordan", 1, 85, 4),
  bid("casey", "u-casey", 1, 82, 5),
];
const bookOf = (listing, bids) => clearBook({ quantity: listing.quantity, schedule: listing.schedule, bids });
const after = END + 1;

test("client example: 7 sold at 90, the bidders who did not fill are offered 90", () => {
  const listing = lot();
  const bids = clientBids();
  const book = bookOf(listing, bids);
  assert.equal(book.units, 7);
  assert.equal(book.clockPrice, 90);
  assert.equal(book.soldOut, false);
  const call = closeOut({ listing, book, bids, now: after });
  assert.equal(call.applies, true);
  assert.equal(call.open, true);
  assert.equal(call.price, 90);
  assert.deepEqual(call.offers.map((row) => [row.bidId, row.qtyOffered, row.price]), [["jordan", 1, 90], ["casey", 1, 90]]);
  assert.ok(call.offers.every((row) => row.aboveBid), "90 is above both 85 and 82, so the offer says so");
  assert.equal(call.capacity, 3);
  assert.equal(listingPhase(listing, book, after, call), "closeout");
});

test("both claim: they pay 90, rank order, the unclaimed unit goes back to the seller", () => {
  const listing = lot();
  const bids = clientBids();
  const book = bookOf(listing, bids);
  const call = closeOut({ listing, book, bids, claims: { jordan: { quantity: 1 }, casey: 1 }, now: after });
  assert.equal(call.allAnswered, true);
  assert.equal(call.open, false, "everyone answered, so it settles early");
  assert.deepEqual(call.awards.map((row) => [row.bidId, row.quantity, row.price]), [["jordan", 1, 90], ["casey", 1, 90]]);
  assert.equal(call.awardedUnits, 2);
  assert.equal(call.leftover, 1);
  assert.equal((7 + call.awardedUnits) * 90, 810);
  assert.equal(listingPhase(listing, book, after, call), "closed");
});

test("claims above the units left go in bid order, not click order", () => {
  // A hand-built book: 8 of 10 sold at 90, so 2 units are left, but 4 units are offered.
  const listing = lot();
  const bids = [
    bid("a", "ua", 8, 100, 1),
    bid("late-high", "u1", 2, 88, 50),
    bid("early-low", "u2", 2, 85, 10),
    bid("late-low", "u3", 2, 85, 20),
  ];
  const book = { units: 8, clockPrice: 90, soldOut: false, fills: [{ bidId: "a", userId: "ua", quantity: 8, maxPrice: 100, time: 1 }], pendingBidIds: [] };
  // Claims arrive in the opposite order to rank.
  const claims = { "late-low": 2, "early-low": 2, "late-high": 2 };
  const call = closeOut({ listing, book, bids, claims, now: after, autoClaim: () => 0 });
  const order = [...bids.slice(1)].sort(compareBids).map((row) => row.id);
  assert.deepEqual(order, ["late-high", "early-low", "late-low"]);
  assert.deepEqual(call.awards.map((row) => [row.bidId, row.quantity]), [["late-high", 2]]);
  const byId = Object.fromEntries(call.statuses.map((row) => [row.bidId, row.status]));
  assert.deepEqual(byId, { "late-high": "claimed", "early-low": "outranked", "late-low": "outranked" });
  assert.equal(call.leftover, 0);
});

test("a buyer who claims less frees units for the next in rank", () => {
  const listing = lot();
  const bids = [bid("a", "ua", 8, 100, 1), bid("b", "ub", 3, 88, 2), bid("c", "uc", 2, 85, 3)];
  const book = { units: 8, clockPrice: 90, soldOut: false, fills: [{ bidId: "a", userId: "ua", quantity: 8, maxPrice: 100, time: 1 }], pendingBidIds: [] };
  const call = closeOut({ listing, book, bids, claims: { b: 1, c: 2 }, now: after });
  assert.deepEqual(call.awards.map((row) => [row.bidId, row.quantity]), [["b", 1], ["c", 1]]);
  const c = call.statuses.find((row) => row.bidId === "c");
  assert.equal(c.status, "partly-claimed");
  assert.equal(call.leftover, 0);
});

test("the seller's unit cap limits what is offered, and rank decides who gets it", () => {
  const listing = lot({ lastCall: { ...LAST_CALL_DEFAULTS, maxUnits: 1 } });
  const bids = clientBids();
  const book = bookOf(listing, bids);
  const call = closeOut({ listing, book, bids, claims: { jordan: 1, casey: 1 }, now: after });
  assert.equal(call.capacity, 1);
  assert.deepEqual(call.awards.map((row) => row.bidId), ["jordan"], "higher original maximum wins");
  assert.equal(call.statuses.find((row) => row.bidId === "casey").status, "outranked");
  assert.equal(call.leftover, 2);
});

test("a partly filled bid is offered only its unfilled part", () => {
  const listing = lot({ quantity: 10 });
  const bids = [bid("a", "ua", 6, 100, 1), bid("b", "ub", 4, 90, 2)];
  // 6 at 100 plus 4 at 90 would fill 10 at the floor, so cut the lot to make b partial.
  const small = lot({ quantity: 8, schedule: [{ qty: 0, price: 120 }, { qty: 8, price: 80 }] });
  const sold = clearBook({ quantity: 8, schedule: small.schedule, bids: [bid("a", "ua", 6, 100, 1), bid("b", "ub", 4, 100, 2)] });
  assert.equal(sold.soldOut, true, "sanity: this book sells out");
  const half = { units: 7, clockPrice: 90, soldOut: false, fills: [{ bidId: "a", userId: "ua", quantity: 6, maxPrice: 100, time: 1 }, { bidId: "b", userId: "ub", quantity: 1, maxPrice: 90, time: 2 }], pendingBidIds: [] };
  const call = closeOut({ listing, book: half, bids, now: after });
  assert.deepEqual(call.offers.map((row) => [row.bidId, row.qtyOffered]), [["b", 3]]);
  assert.equal(call.offers[0].aboveBid, false, "90 is not above b's maximum of 90");
});

test("no sales means no last call, and a sold-out lot has nothing to offer", () => {
  const listing = lot();
  const none = closeOut({ listing, book: bookOf(listing, []), bids: [], now: after });
  assert.equal(none.applies, false);
  assert.equal(none.reason, "no-sales");
  const full = [bid("a", "ua", 10, 80, 1)];
  const soldOut = closeOut({ listing, book: bookOf(listing, full), bids: full, now: after });
  assert.equal(soldOut.applies, false);
  assert.equal(soldOut.reason, "sold-out");
  const noBidders = [bid("a", "ua", 7, 95, 1)];
  const quiet = closeOut({ listing, book: bookOf(listing, noBidders), bids: noBidders, now: after });
  assert.equal(quiet.applies, false, "everyone who bid already filled, so nobody is offered anything");
  assert.equal(quiet.reason, "no-bidders");
});

test("everyone declines: nothing sold, nothing charged, all units go back", () => {
  const listing = lot();
  const bids = clientBids();
  const book = bookOf(listing, bids);
  const call = closeOut({ listing, book, bids, claims: { jordan: 0, casey: { quantity: 0 } }, now: after });
  assert.equal(call.open, false);
  assert.deepEqual(call.awards, []);
  assert.equal(call.leftover, 3);
  assert.deepEqual(call.statuses.map((row) => row.status), ["declined", "declined"]);
  const rows = settlement({ closed: true, book, bids, lastCall: call });
  assert.equal(rows.find((row) => row.bidId === "jordan").status, "rejected");
});

test("unanswered offers expire when the window ends and are untouched before", () => {
  const listing = lot();
  const bids = clientBids();
  const book = bookOf(listing, bids);
  const during = closeOut({ listing, book, bids, claims: {}, now: END + H });
  assert.equal(during.open, true);
  assert.equal(during.windowEnd, END + 2 * H);
  assert.deepEqual(during.statuses.map((row) => row.status), ["offered", "offered"]);
  assert.equal(settlement({ closed: false, book, bids, lastCall: during }).find((row) => row.bidId === "jordan").status, "offered");
  const over = closeOut({ listing, book, bids, claims: {}, now: END + 2 * H });
  assert.equal(over.open, false);
  assert.deepEqual(over.statuses.map((row) => row.status), ["expired", "expired"]);
  assert.equal(over.leftover, 3);
});

test("the seller can end last call early, but not extend it", () => {
  const bids = clientBids();
  const base = lot();
  const book = bookOf(base, bids);
  const early = closeOut({ listing: lot({ lastCall: { ...LAST_CALL_DEFAULTS, endedAt: END + 5 } }), book, bids, now: END + 10 });
  assert.equal(early.open, false);
  const longer = closeOut({ listing: lot({ lastCall: { ...LAST_CALL_DEFAULTS, endedAt: END + 99 * H } }), book, bids, now: END + 3 * H });
  assert.equal(longer.open, false, "endedAt can't push the end past the window");
});

test("classic lots, and lots that have not ended, never get a last call", () => {
  const bids = clientBids();
  const classic = lot({ lastCall: undefined });
  const book = bookOf(classic, bids);
  assert.equal(closeOut({ listing: classic, book, bids, now: after }).applies, false);
  assert.equal(closeOut({ listing: lot({ lastCall: { enabled: false } }), book, bids, now: after }).applies, false);
  assert.equal(closeOut({ listing: lot(), book, bids, now: END - 1 }).reason, "not-ended");
  assert.equal(listingPhase(classic, book, after, closeOut({ listing: classic, book, bids, now: after })), "closed");
  assert.equal(listingPhase(lot(), book, END - 1, null), "live");
});

test("nobody pays more than the final price, and it never drops below the floor", () => {
  const rng = mulberry32(7);
  for (let round = 0; round < 200; round += 1) {
    const floor = 50 + Math.floor(rng() * 40);
    const listing = lot({ floorPrice: floor, schedule: [{ qty: 0, price: floor + 40 }, { qty: 3, price: floor + 20 }, { qty: 6, price: floor + 10 }, { qty: 10, price: floor }] });
    const bids = Array.from({ length: 1 + Math.floor(rng() * 5) }, (_, i) => bid(`b${i}`, `u${i}`, 1 + Math.floor(rng() * 3), floor + Math.floor(rng() * 41), i + 1));
    const book = bookOf(listing, bids);
    const call = closeOut({ listing, book, bids, autoClaim: () => 99, now: after });
    if (!call.applies) continue;
    assert.ok(call.price >= floor);
    assert.equal(call.price, book.clockPrice, "same price as every first-round buyer");
    for (const award of call.awards) {
      assert.equal(award.price, call.price);
      const own = bids.find((row) => row.id === award.bidId);
      assert.ok(award.quantity <= own.quantity, "never more than the buyer asked for");
    }
    assert.ok(call.awardedUnits <= listing.quantity - book.units);
  }
});

test("with the real clearing rules, fewer units are offered than are left (so rank only decides under a cap)", () => {
  const rng = mulberry32(99);
  let checked = 0;
  for (let round = 0; round < 400; round += 1) {
    const listing = lot();
    const bids = Array.from({ length: 1 + Math.floor(rng() * 8) }, (_, i) => bid(`b${i}`, `u${i}`, 1 + Math.floor(rng() * 4), 80 + Math.floor(rng() * 41), i + 1));
    const book = bookOf(listing, bids);
    const call = closeOut({ listing, book, bids, now: after });
    if (!call.applies) continue;
    checked += 1;
    const offered = call.offers.reduce((sum, row) => sum + row.qtyOffered, 0);
    assert.ok(offered < listing.quantity - book.units, `offered ${offered} of ${listing.quantity - book.units} left`);
  }
  assert.ok(checked > 20);
});

test("last call does not change the first round: the book and its price are untouched", () => {
  const listing = lot();
  const bids = clientBids();
  const book = bookOf(listing, bids);
  const frozen = JSON.stringify(book);
  closeOut({ listing, book, bids, claims: { jordan: 1 }, now: after });
  assert.equal(JSON.stringify(book), frozen);
  assert.equal(priceAtQuantity(listing.schedule, 7), 90);
});

test("a last-call order uses the usual fee tier and order maths at the final price", () => {
  const price = 90;
  const bill = orderMoney({ unitPrice: price, quantity: 2, shippingCost: 18, insuranceRate: 0.02, insuranceMin: 3 });
  assert.equal(bill.gross, 180);
  assert.equal(bill.insurance, 3.6);
  assert.equal(feeRate(price), 0.05);
});

test("sample buyers claim when the price is within 10% above their bid", () => {
  assert.equal(simulatedClaim({ bid: { maxPrice: 85 }, qtyOffered: 2, price: 90 }), 2);
  assert.equal(simulatedClaim({ bid: { maxPrice: 80 }, qtyOffered: 2, price: 90 }), 0);
  assert.equal(simulatedClaim({ bid: { maxPrice: 82 }, qtyOffered: 1, price: 90 }), 1);
});
