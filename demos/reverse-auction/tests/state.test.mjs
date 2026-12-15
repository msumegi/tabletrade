import assert from "node:assert/strict";
import test from "node:test";
import { STATE_VERSION, migrateState, skuFor } from "../state.js";
import { clearBook } from "../engine.js";
import { createSeed } from "../seed.js";
import { nowMs, setClockOffset } from "../clock.js";

const v1 = () => {
  const seed = JSON.parse(JSON.stringify(createSeed(1_700_000_000_000)));
  delete seed.lab;
  delete seed.skuSerial;
  delete seed.products;
  seed.version = 1;
  for (const listing of seed.listings) {
    delete listing.sku;
    delete listing.lastCall;
  }
  seed.listings.unshift({ ...seed.listings[0], id: "lot-mine", title: "My own lot" });
  seed.bids.push({ id: "mine-1", listingId: "lot-mine", userId: "u-jordan", quantity: 2, maxPrice: 60, time: 5, shippingMethodId: "ground", extendedWarranty: false });
  return seed;
};

test("a version 1 save keeps everything and gains SKUs, a lab and classic last-call settings", () => {
  const old = v1();
  const next = migrateState(old);
  assert.equal(next.version, STATE_VERSION);
  assert.equal(next.version, 3);
  for (const key of ["users", "bids", "wishes", "notifications", "ratings"]) {
    assert.deepEqual(next[key], old[key], key);
  }
  assert.equal(next.listings.length, old.listings.length);
  assert.equal(next.listings[0].title, "My own lot");
  assert.deepEqual(next.listings.map((row) => row.sku), next.listings.map((_, i) => skuFor(i + 1)));
  assert.equal(skuFor(1), "RAM-000001");
  assert.equal(next.skuSerial, old.listings.length);
  assert.equal(next.lab.clockOffset, 0);
  assert.equal(next.lab.demand, 1);
  assert.ok(next.listings.every((row) => row.lastCall && row.lastCall.enabled === false), "old lots keep the rules they had");
  assert.equal(old.version, 1, "the saved object is not changed in place");
});

test("a current save passes through; junk throws so the app can reseed", () => {
  const seed = createSeed(1_700_000_000_000);
  assert.equal(migrateState(seed), seed);
  assert.throws(() => migrateState(null));
  assert.throws(() => migrateState({ version: 1 }));
  assert.throws(() => migrateState({ version: 9, listings: [], users: [] }));
});

test("the sample data is version 3: unique SKUs, last call on except the finished lot", () => {
  const seed = createSeed(1_700_000_000_000);
  assert.equal(seed.version, 3);
  const skus = seed.listings.filter((row) => !row.id.startsWith("lot-closed-wk")).map((row) => row.sku); // earlier runs of the paper product share its SKU
  assert.equal(new Set(skus).size, skus.length);
  assert.ok(skus.every((sku) => /^[A-Za-z0-9][A-Za-z0-9._\-\/]*$/.test(sku)));
  for (const listing of seed.listings.filter((row) => !row.productId)) assert.match(listing.sku, /^RAM-\d{6}$/, "one-off lots get an automatic SKU");
  for (const listing of seed.listings) {
    assert.equal(listing.lastCall.enabled, !listing.id.startsWith("lot-closed"), listing.id);
  }
  const call = seed.listings.find((row) => row.id === "lot-lastcall");
  const book = clearBook({ quantity: call.quantity, schedule: call.schedule, bids: seed.bids.filter((row) => row.listingId === call.id) });
  assert.equal(book.units, 7);
  assert.equal(book.clockPrice, 90);
  assert.equal(book.pendingBidIds.length, 2);
});

test("a version 2 save from before products gains an empty product list", () => {
  const saved = createSeed(1_700_000_000_000);
  delete saved.products;
  saved.version = 2;
  assert.deepEqual(migrateState(saved).products, []);
  assert.deepEqual(migrateState(v1()).products, []);
});

test("one clock: nowMs follows the offset", () => {
  setClockOffset(0);
  const a = nowMs();
  setClockOffset(3600_000);
  assert.ok(nowMs() - a >= 3600_000 - 50);
  setClockOffset(0);
});

test("an old save without the headphone lot gets it, with its bids and bidders, in any version", () => {
  const old = v1();
  old.listings = old.listings.filter((row) => row.id !== "lot-lastcall");
  old.bids = old.bids.filter((row) => row.listingId !== "lot-lastcall");
  old.users = old.users.filter((row) => !["u-dana", "u-chris", "u-avery"].includes(row.id));
  const next = migrateState(old);
  const lot = next.listings.find((row) => row.id === "lot-lastcall");
  assert.ok(lot, "lot-lastcall is back");
  assert.equal(next.bids.filter((row) => row.listingId === "lot-lastcall").length, 5);
  assert.ok(["u-dana", "u-chris", "u-avery"].every((id) => next.users.some((row) => row.id === id)));
  const skus = next.listings.map((row) => row.sku);
  assert.equal(new Set(skus).size, skus.length, "SKUs stay unique");
  const again = migrateState(JSON.parse(JSON.stringify(next)));
  assert.equal(again.listings.filter((row) => row.id === "lot-lastcall").length, 1, "never added twice");
  const current = createSeed(1_700_000_000_000);
  current.listings = current.listings.filter((row) => row.id !== "lot-lastcall");
  assert.ok(migrateState(current).listings.some((row) => row.id === "lot-lastcall"), "a current-version save is repaired too");
});
