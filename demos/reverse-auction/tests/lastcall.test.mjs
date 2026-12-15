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

test("client example: 7 sold at 90, the last 3 are offered at 90 to everyone who bid", () => {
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
  assert.equal(call.capacity, 3);
  assert.deepEqual(call.offers.map((row) => row.bidId), ["dana", "chris", "avery", "jordan", "casey"], "all five bidders, in original bid order");
  assert.ok(call.offers.every((row) => row.qtyOffered === 3 && row.price === 90), "each may claim up to all 3, at 90");
  const flags = Object.fromEntries(call.offers.map((row) => [row.bidId, row.aboveBid]));
  assert.deepEqual(flags, { dana: false, chris: false, avery: false, jordan: true, casey: true }, "90 is above only the two lower maximums");
  assert.equal(listingPhase(listing, book, after, call), "closeout");
});

test("buyers who already won can claim more, and claims fill in bid order", () => {
  const listing = lot();
  const bids = clientBids();
  const book = bookOf(listing, bids);
  const call = closeOut({ listing, book, bids, claims: { dana: 2, jordan: 2, casey: 2, chris: 0, avery: 0 }, now: after });
  assert.equal(call.open, false, "everyone answered");
  assert.deepEqual(call.awards.map((row) => [row.bidId, row.quantity, row.price]), [["dana", 2, 90], ["jordan", 1, 90]], "dana (a winner) is first in line; jordan gets the last unit");
  const by = Object.fromEntries(call.statuses.map((row) => [row.bidId, row.status]));
  assert.deepEqual(by, { dana: "claimed", chris: "declined", avery: "declined", jordan: "partly-claimed", casey: "outranked" });
  assert.equal(call.statuses.find((row) => row.bidId === "jordan").qtyClaimed, 2);
  assert.equal(call.statuses.find((row) => row.bidId === "jordan").qtyAwarded, 1, "the partial fill is reported");
  assert.equal(call.leftover, 0);
  assert.equal((7 + call.awardedUnits) * 90, 900);
  assert.equal(listingPhase(listing, book, after, call), "closed");
});

test("click order does not matter: a later claim from a higher-ranked bid still wins", () => {
  const listing = lot();
  const bids = clientBids();
  const book = bookOf(listing, bids);
  const first = closeOut({ listing, book, bids, claims: { casey: { quantity: 3, at: 1 }, jordan: { quantity: 3, at: 9 }, dana: 0, chris: 0, avery: 0 }, now: after });
  assert.deepEqual(first.awards.map((row) => [row.bidId, row.quantity]), [["jordan", 3]]);
  assert.equal(first.statuses.find((row) => row.bidId === "casey").status, "outranked");
});

test("a claim can be bigger than the buyer's original bid, up to the units left", () => {
  const listing = lot();
  const bids = clientBids();
  const book = bookOf(listing, bids);
  const call = closeOut({ listing, book, bids, claims: { casey: 99, dana: 0, chris: 0, avery: 0, jordan: 0 }, now: after });
  assert.deepEqual(call.awards.map((row) => [row.bidId, row.quantity]), [["casey", 3]], "casey bid for 1 and may claim all 3");
});

test("the seller's unit cap limits what is offered, and rank decides who gets it", () => {
  const listing = lot({ lastCall: { ...LAST_CALL_DEFAULTS, maxUnits: 1 } });
  const bids = clientBids();
  const book = bookOf(listing, bids);
  const call = closeOut({ listing, book, bids, claims: { jordan: 1, casey: 1, dana: 0, chris: 0, avery: 0 }, now: after });
  assert.equal(call.capacity, 1);
  assert.ok(call.offers.every((row) => row.qtyOffered === 1));
  assert.deepEqual(call.awards.map((row) => row.bidId), ["jordan"]);
  assert.equal(call.statuses.find((row) => row.bidId === "casey").status, "outranked");
  assert.equal(call.leftover, 2);
});

test("units run out: a buyer further back in the order can get a partial fill or none", () => {
  const listing = lot();
  const bids = [bid("a", "ua", 8, 100, 1), bid("b", "ub", 3, 88, 2), bid("c", "uc", 2, 85, 3)];
  const book = { units: 8, clockPrice: 90, soldOut: false, fills: [{ bidId: "a", userId: "ua", quantity: 8, maxPrice: 100, time: 1 }], pendingBidIds: [] };
  const call = closeOut({ listing, book, bids, claims: { a: 0, b: 1, c: 2 }, now: after });
  assert.deepEqual(call.awards.map((row) => [row.bidId, row.quantity]), [["b", 1], ["c", 1]]);
  assert.equal(call.statuses.find((row) => row.bidId === "c").status, "partly-claimed");
  assert.equal(call.leftover, 0);
});

test("settlement shows claimed units on the bid while open, and last-call units once settled", () => {
  const listing = lot();
  const bids = clientBids();
  const book = bookOf(listing, bids);
  const open = closeOut({ listing, book, bids, claims: { jordan: 2 }, now: END + H });
  const row = (call, id) => settlement({ closed: false, book, bids, lastCall: call }).find((r) => r.bidId === id);
  assert.equal(row(open, "jordan").status, "claimed");
  assert.equal(row(open, "jordan").quantity, 2);
  assert.equal(row(open, "dana").status, "accepted", "a winner keeps their win while being offered more");
  assert.equal(row(open, "casey").status, "offered");
  const done = closeOut({ listing, book, bids, claims: { jordan: 2, dana: 0, chris: 0, avery: 0, casey: 0 }, now: after });
  assert.equal(row(done, "jordan").status, "last-call");
  assert.equal(row(done, "jordan").quantity, 2);
  const dana = row(done, "dana");
  assert.equal(dana.status, "accepted");
  assert.equal(dana.quantity, 3);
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
});

test("everyone declines: nothing sold, nothing charged, all units go back", () => {
  const listing = lot();
  const bids = clientBids();
  const book = bookOf(listing, bids);
  const claims = Object.fromEntries(bids.map((row) => [row.id, 0]));
  const call = closeOut({ listing, book, bids, claims, now: after });
  assert.equal(call.open, false);
  assert.deepEqual(call.awards, []);
  assert.equal(call.leftover, 3);
  assert.ok(call.statuses.every((row) => row.status === "declined"));
  const rows = settlement({ closed: true, book, bids, lastCall: call });
  assert.equal(rows.find((row) => row.bidId === "jordan").status, "not-filled");
  assert.equal(rows.find((row) => row.bidId === "dana").status, "accepted");
});

test("unanswered offers expire when the window ends and are untouched before", () => {
  const listing = lot();
  const bids = clientBids();
  const book = bookOf(listing, bids);
  const during = closeOut({ listing, book, bids, claims: {}, now: END + H });
  assert.equal(during.open, true);
  assert.equal(during.windowEnd, END + 2 * H);
  assert.ok(during.statuses.every((row) => row.status === "offered"));
  const over = closeOut({ listing, book, bids, claims: {}, now: END + 2 * H });
  assert.equal(over.open, false);
  assert.ok(over.statuses.every((row) => row.status === "expired"));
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
    for (const award of call.awards) assert.equal(award.price, call.price);
    assert.ok(call.awardedUnits <= listing.quantity - book.units, "never more than the units left");
    assert.equal(call.awardedUnits + call.leftover, listing.quantity - book.units);
  }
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

test("sample buyers claim only their unfilled part, and only when the price is within 10% above their bid", () => {
  assert.equal(simulatedClaim({ bid: { maxPrice: 85 }, unfilled: 2, price: 90 }), 2);
  assert.equal(simulatedClaim({ bid: { maxPrice: 80 }, unfilled: 2, price: 90 }), 0);
  assert.equal(simulatedClaim({ bid: { maxPrice: 95 }, unfilled: 0, price: 90 }), 0, "a buyer who filled is not chased");
});

test("cap 2 and 7 unsold: 2 offered, 5 go back to the seller", () => {
  const bids = [bid("a", "u-a", 3, 120, 1)];
  const listing = lot({ lastCall: { ...LAST_CALL_DEFAULTS, maxUnits: 2 } });
  const result = closeOut({ listing, book: clearBook({ quantity: 10, schedule: SCHEDULE, bids }), bids, now: END + 1 });
  assert.equal(result.unsold, 7);
  assert.equal(result.capacity, 2);
  assert.equal(result.leftover, 7);
});

test("with no cap, unsold and capacity are the same", () => {
  const bids = [bid("a", "u-a", 3, 120, 1)];
  const result = closeOut({ listing: lot(), book: clearBook({ quantity: 10, schedule: SCHEDULE, bids }), bids, now: END + 1 });
  assert.equal(result.unsold, 7);
  assert.equal(result.capacity, 7);
});
