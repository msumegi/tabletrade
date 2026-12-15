import test from "node:test";
import assert from "node:assert/strict";
import { buildLinearSchedule, clearBook, feeRate, settlement, FEE_TIERS } from "../engine.js";
import { replayPlan, narrate, unitsUntilPrice, bookOfBids } from "../replay.js";
import { saleFee, feeTable } from "../fees.js";
import { salesByStep } from "../stats.js";
import { detailsToCsv, defaultDetails, detailsFor, detailsFromCsv, safeLink, linesToSpecs } from "../productinfo.js";
import { productRowsFromCsv, productsToCsv, PRODUCT_COLUMNS } from "../csv.js";
import { createSeed } from "../seed.js";
import { ensureReplayLot, migrateState } from "../state.js";
import { reopenReplay } from "../replay.js";
import { listingPhase } from "../engine.js";
import { readFileSync } from "node:fs";

// The client's example: 10 units, price steps at 0, 5 and 10 units.
const lot = { id: "ex", quantity: 10, floorPrice: 39, schedule: [{ qty: 0, price: 59 }, { qty: 5, price: 49 }, { qty: 10, price: 39 }] };
const bid = (id, quantity, maxPrice, time) => ({ id, userId: "u" + id, quantity, maxPrice, time });
const book = (bids) => clearBook({ quantity: lot.quantity, schedule: lot.schedule, bids });

test("client example: a floor bid waits, 5 units at the 5-unit price move the clock, 4 more floor bids close out the 10", () => {
  const bids = [bid("a", 1, 39, 1)];
  let b = book(bids);
  assert.equal(b.units, 0);
  assert.equal(b.clockPrice, 59);
  assert.deepEqual(b.pendingBidIds, ["a"]);

  bids.push(bid("b", 5, 49, 2));
  b = book(bids);
  assert.equal(b.units, 5, "the 5-unit bid is accepted");
  assert.equal(b.clockPrice, 49, "and the clock drops to the 5-unit price");
  assert.deepEqual(b.pendingBidIds, ["a"], "the floor bid is still waiting");

  for (const [i, id] of ["c", "d", "e"].entries()) {
    bids.push(bid(id, 1, 39, 3 + i));
    b = book(bids);
    assert.equal(b.units, 5, "floor bids 2 to 4 are still waiting");
    assert.equal(b.clockPrice, 49);
  }
  bids.push(bid("f", 1, 39, 6));
  b = book(bids);
  assert.equal(b.units, 10, "the last floor bid closes out the 10");
  assert.equal(b.clockPrice, 39, "everyone pays the floor");
  assert.equal(b.soldOut, true);
  assert.deepEqual(b.pendingBidIds, []);
  assert.equal(b.gross, 390);
});

test("a waiting bid above the new price fills by itself when the clock falls to it (cascade)", () => {
  const bids = [bid("w", 2, 52, 1)];
  assert.equal(book(bids).units, 0, "52 is below the 59 clock, so it waits");
  bids.push(bid("x", 5, 49, 2));
  const b = book(bids);
  assert.equal(b.units, 7, "5 accepted plus the 2 that were waiting");
  assert.equal(b.clockPrice, 49);
  assert.deepEqual(b.pendingBidIds, []);
});

test("a bid at the clock price is accepted at once and never costs more than waiting", () => {
  const b = book([bid("a", 3, 59, 1)]);
  assert.equal(b.units, 3);
  assert.equal(b.clockPrice, 59);
});

test("no bid inside the range is called rejected: waiting while open, Not filled once the lot has closed", () => {
  const bids = [bid("a", 1, 39, 1), bid("b", 5, 49, 2)];
  const b = book(bids);
  const open = settlement({ closed: false, book: b, bids, lastCall: null });
  assert.equal(open.find((row) => row.bidId === "a").status, "pending");
  assert.equal(open.find((row) => row.bidId === "b").status, "accepted");
  const closed = settlement({ closed: true, book: b, bids, lastCall: null });
  assert.equal(closed.find((row) => row.bidId === "a").status, "not-filled");
  for (const row of [...open, ...closed]) assert.notEqual(row.status, "rejected");
});

test("replay plan follows the client's example and the narration names each step", () => {
  const plan = replayPlan(lot);
  assert.deepEqual(plan.map((s) => [s.quantity, s.maxPrice]), [[1, 39], [5, 49], [1, 39], [1, 39], [1, 39], [1, 39]]);
  const bids = [];
  const lines = [];
  plan.forEach((step, i) => {
    const before = bookOfBids(lot, bids);
    const next = bid("s" + i, step.quantity, step.maxPrice, i + 1);
    bids.push(next);
    const after = bookOfBids(lot, bids);
    lines.push(narrate({ listing: lot, before, after, bid: next, number: i + 1, total: plan.length }));
  });
  assert.match(lines[0], /Pending/);
  assert.match(lines[1], /Accepted\. The clock drops from \$59\.00 to \$49\.00/);
  assert.match(lines[5], /waiting bids \(5 units\)|waiting bids \(4 units\)/);
  assert.match(lines[5], /All 10 units are sold\. Everyone pays \$39\.00/);
  assert.equal(unitsUntilPrice(lot.schedule, 39, 5), 5);
  assert.equal(unitsUntilPrice(lot.schedule, 49, 5), 0);
});

test("the seeded earbuds lot is the client's example lot and starts with no bids", () => {
  const seed = createSeed();
  const earbuds = seed.listings.find((row) => row.id === "lot-earbuds");
  assert.equal(earbuds.quantity, 10);
  assert.deepEqual(earbuds.schedule.map((s) => s.qty), [0, 5, 10]);
  assert.equal(earbuds.replay, true);
  assert.equal(earbuds.showPending, true);
  assert.equal(seed.bids.filter((row) => row.listingId === "lot-earbuds").length, 0);
});

test("fee math uses the existing tiers and rounds to the cent", () => {
  assert.equal(feeRate(24.99), 0.085);
  assert.equal(feeRate(25), 0.065);
  assert.equal(feeRate(75), 0.05);
  assert.equal(feeRate(200), 0.035);
  assert.equal(feeRate(1000), 0.025);
  // 10 units at $70: $700 at 6.5% = $45.50
  assert.deepEqual(saleFee({ unitPrice: 70, quantity: 10 }), { unitPrice: 70, quantity: 10, gross: 700, rate: 0.065, fee: 45.5, net: 654.5 });
  // 3 units at $19.99: 59.97 at 8.5% = 5.09745 -> 5.10
  const small = saleFee({ unitPrice: 19.99, quantity: 3 });
  assert.equal(small.gross, 59.97);
  assert.equal(small.fee, 5.1);
  assert.equal(small.net, 54.87);
  assert.equal(saleFee({ unitPrice: 50, quantity: 0 }).fee, 0);
  const rows = feeTable();
  assert.equal(rows.length, FEE_TIERS.length);
  assert.ok(rows.every((row) => row.example.fee === Math.round(row.example.gross * row.rate * 100) / 100));
});

test("sales by price step add up per product", () => {
  const seed = createSeed();
  const stats = salesByStep(seed, "u-morgan", Date.now());
  for (const row of stats) {
    assert.equal(row.steps.reduce((sum, s) => sum + s.units, 0), row.units);
    assert.equal(Math.round(row.steps.reduce((sum, s) => sum + s.revenue, 0) * 100), Math.round(row.revenue * 100));
    assert.equal(Math.round((row.revenue - row.fees) * 100), Math.round(row.net * 100));
    assert.ok(row.floor <= row.start);
  }
});

test("manufacturer product details: sample by default, the seller's own win, links are safe", () => {
  const item = { title: "Wireless earbuds", brand: "Tideline", model: "TE-20", packaging: "Case of 10" };
  const sample = detailsFor(item);
  assert.equal(sample.sample, true);
  assert.ok(sample.bullets.length >= 3 && sample.specs.length >= 5 && sample.inBox.length >= 2);
  assert.ok(sample.link.endsWith(".example/te-20"), "sample links use the reserved .example name");
  const own = detailsFor({ ...item, details: { bullets: ["One"], specs: [["Weight", "20 g"]], inBox: ["Case"], link: "https://maker.test/x" } });
  assert.equal(own.sample, false);
  assert.deepEqual(own.bullets, ["One"]);
  assert.equal(safeLink("javascript:alert(1)"), "");
  assert.equal(safeLink("https://maker.test/x"), "https://maker.test/x");
  assert.deepEqual(linesToSpecs("Weight: 20 g\nbad line"), [["Weight", "20 g"]]);
  assert.ok(defaultDetails({ title: "Anything" }).bullets.length >= 3);
});

test("CSV import and export carry the manufacturer details", () => {
  const head = PRODUCT_COLUMNS.join(",");
  const line = 'SKU-1,Wireless earbuds,Tideline,Tideline,TE-20,Case of 10,5,40,60,,Electronics,"Small earbuds, white",Bluetooth|Charging case,Weight=20 g|Colour=White,Earbuds|Cable,https://maker.test/te-20';
  const out = productRowsFromCsv(head + "\n" + line);
  assert.equal(out.valid, 1);
  const product = out.rows[0].product;
  assert.equal(product.description, "Small earbuds, white");
  assert.deepEqual(product.details.bullets, ["Bluetooth", "Charging case"]);
  assert.deepEqual(product.details.specs, [["Weight", "20 g"], ["Colour", "White"]]);
  assert.deepEqual(product.details.inBox, ["Earbuds", "Cable"]);
  assert.equal(product.details.link, "https://maker.test/te-20");
  const back = productRowsFromCsv(productsToCsv([{ ...product, id: "x" }]));
  assert.deepEqual(back.rows[0].product.details, product.details);
  const bad = productRowsFromCsv(head + "\nSKU-2,T,,,,,,,,,,,,Weight=,,javascript:x");
  assert.equal(bad.valid, 1);
  assert.ok(bad.rows[0].warnings.length >= 1);
  assert.equal(bad.rows[0].product.details, undefined);
});

test("the seeded copy-paper history gives the seller three price steps", () => {
  const now = 1_700_000_000_000;
  const seed = createSeed(now);
  const groups = salesByStep(seed, "u-morgan", now);
  const paper = groups.find((row) => row.title === "Copy paper cases");
  assert.ok(paper);
  assert.equal(paper.lots, 3);
  assert.deepEqual(paper.steps.map((row) => [row.price, row.units]).sort((a, b) => a[0] - b[0]), [[40, 20], [46, 14], [50, 7]]);
  assert.equal(paper.units, 41);
  assert.equal(paper.revenue, 800 + 644 + 350);
});

const liveAt = (state, now) => {
  const lot = state.listings.find((row) => row.id === "lot-earbuds");
  const book = bookOfBids(lot, state.bids.filter((row) => row.listingId === lot.id));
  return listingPhase(lot, book, now, null);
};

test("an older real save gets a fresh, playable earbuds window", () => {
  const saved = JSON.parse(readFileSync(new URL("./fixtures/older-save-v1.json", import.meta.url), "utf8"));
  const old = saved.listings.find((row) => row.id === "lot-earbuds");
  assert.equal(old.quantity, 6, "the saved lot is the old 6-unit one");
  const now = old.end + 3 * 60 * 60 * 1000; // visiting hours after the old window ended
  const next = ensureReplayLot(JSON.parse(JSON.stringify(migrateState(saved))), now);
  const lot = next.listings.find((row) => row.id === "lot-earbuds");
  assert.equal(lot.quantity, 10);
  assert.equal(lot.replay, true);
  assert.ok(lot.start <= now && lot.end > now, "the window covers now");
  assert.equal(liveAt(next, now), "live");
  assert.equal(next.bids.filter((row) => row.listingId === "lot-earbuds" && row.simulated).length, 0);
});

test("a first visit more than 5 hours ago still opens the replay", () => {
  const t0 = 1_700_000_000_000;
  const seed = createSeed(t0);
  assert.equal(liveAt(seed, t0 + 60_000), "live");
  const later = t0 + 9 * 60 * 60 * 1000;
  assert.notEqual(liveAt(seed, later), "live", "the old window really has run out");
  ensureReplayLot(seed, later);
  assert.equal(liveAt(seed, later), "live");
});

test("Start over reopens a finished replay; a sold-out one is left alone until then", () => {
  const t0 = 1_700_000_000_000;
  const seed = createSeed(t0);
  const lot = seed.listings.find((row) => row.id === "lot-earbuds");
  const plan = replayPlan(lot);
  plan.forEach((step, index) => seed.bids.push({ id: "r" + index, listingId: lot.id, userId: "u" + index, quantity: step.quantity, maxPrice: step.maxPrice, time: t0 + index, simulated: true }));
  const later = t0 + 9 * 60 * 60 * 1000;
  assert.equal(reopenReplay(lot, seed.bids, later), false, "sold out: nothing to reopen");
  seed.bids = seed.bids.filter((row) => !row.simulated);
  assert.equal(reopenReplay(lot, seed.bids, later, true), true);
  assert.equal(liveAt(seed, later), "live");
});

test("a pending bid says how many units must be claimed, not 'more units'", () => {
  const lot = createSeed(1_700_000_000_000).listings.find((row) => row.id === "lot-earbuds");
  const bid = { id: "x", listingId: lot.id, userId: "u", quantity: 1, maxPrice: 39, time: 1 };
  const before = bookOfBids(lot, []);
  const after = bookOfBids(lot, [bid]);
  const text = narrate({ listing: lot, before, after, bid, number: 1, total: 6 });
  assert.match(text, /once 10 of the 10 units are claimed/);
  assert.doesNotMatch(text, /more units/);
});

test("CSV details keep a pipe typed inside a bullet or spec", () => {
  const d = { bullets: ["Fast | light", "Plain"], specs: [["Size", "S | M"]], inBox: ["Case | cable"], link: "" };
  const cells = detailsToCsv(d);
  const back = detailsFromCsv({ about_bullets: cells.about_bullets, specs: cells.specs, in_the_box: cells.in_the_box, manufacturer_url: "" });
  assert.deepEqual(back.details.bullets, d.bullets);
  assert.deepEqual(back.details.specs, d.specs);
  assert.deepEqual(back.details.inBox, d.inBox);
});
