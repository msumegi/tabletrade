import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";

const FIXED = 1_800_000_000_000;
Date.now = () => FIXED;
const { buildWorld, PERSONAS } = await import("../world.js");
const { buildScenario, addStarterStore, SCENARIOS } = await import("../scenarios.js");
const { advance, ensureLab } = await import("../labsim.js");
const { approveBatch, ensureRule, makeCtx, stopAll, stockFor } = await import("../autopilot.js");
const { dashboardFor } = await import("../dashboard.js");
const { groupBids, lotResult } = await import("../results.js");
const { migrateState } = await import("../state.js");
const { createSeed } = await import("../seed.js");
const { nowMs, setClockOffset } = await import("../clock.js");
const { validateSchedule } = await import("../engine.js");
const WEEK = 7 * 24 * 3600000;

const fresh = (id) => { setClockOffset(0); return buildScenario(id, nowMs()).state; };

test("the world has 30 shops and 80 buyers, all four personas, unique ids and SKUs", () => {
  const world = buildWorld({ seed: 7, now: FIXED });
  const shops = world.users.filter((u) => u.role === "seller");
  const buyers = world.users.filter((u) => u.role === "buyer");
  assert.equal(shops.length, 30);
  assert.equal(buyers.length, 80);
  assert.equal(new Set(world.users.map((u) => u.id)).size, 110);
  assert.deepEqual([...new Set(buyers.map((b) => b.persona))].sort(), PERSONAS.map((p) => p.id).sort());
  assert.ok(shops.every((s) => world.products.filter((p) => p.sellerId === s.id).length >= 4));
  assert.ok(world.products.length >= 120);
  assert.equal(new Set(world.products.map((p) => p.sku)).size, world.products.length);
  assert.ok(world.listings.length >= 40);
  for (const lot of world.listings) {
    assert.deepEqual(validateSchedule(lot.schedule, { startPrice: lot.schedule[0].price, floorPrice: lot.floorPrice, quantity: lot.quantity }), []);
    assert.ok(lot.floorPrice >= lot.unitCost * 1.1 - 0.01, "a world lot is never priced under cost plus 10%");
  }
});

test("the world is repeatable: same seed same world, another seed another world", () => {
  const a = JSON.stringify(buildWorld({ seed: 7, now: FIXED }));
  assert.equal(a, JSON.stringify(buildWorld({ seed: 7, now: FIXED })));
  assert.notEqual(a, JSON.stringify(buildWorld({ seed: 8, now: FIXED })));
});

test("no Math.random in the simulator, the world or the autopilot", () => {
  for (const file of ["world.js", "autopilot.js", "labsim.js", "sim.js", "results.js", "dashboard.js", "scenarios.js"]) {
    assert.equal(/Math\.random/.test(readFileSync(new URL("../" + file, import.meta.url), "utf8").replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "")), false, file);
  }
});

test("every scenario builds a full state", () => {
  for (const row of SCENARIOS) {
    setClockOffset(0);
    const out = buildScenario(row.id, nowMs());
    assert.equal(out.state.version, 3);
    assert.ok(out.state.users.some((u) => u.id === out.userId), row.id);
  }
});

test("a busy week is repeatable, and busier than a slow week", () => {
  const run = (id) => { const s = fresh(id); advance(s, WEEK); return s; };
  const busy = run("busy");
  assert.equal(JSON.stringify(busy), JSON.stringify(run("busy")));
  const slow = run("slow");
  const shop = busy.users.find((u) => u.shop).id;
  const a = dashboardFor(busy, shop, nowMs());
  setClockOffset(busy.lab.clockOffset);
  const b = dashboardFor(slow, shop, nowMs());
  assert.ok(a.units > b.units, `busy ${a.units} vs slow ${b.units}`);
  assert.ok(a.lotsClosed >= 5);
});

test("autopilot keeps its hard rules for a whole week: floor, stock, live lots", () => {
  const s = fresh("slow");
  advance(s, WEEK);
  const now = nowMs();
  const users = new Map(s.users.map((u) => [u.id, u]));
  const byLot = groupBids(s.bids);
  const result = (l) => lotResult({ listing: l, bids: byLot.get(l.id) || [], users, now });
  const ctx = makeCtx({ state: s, now, rng: Math, byLot, users, result });
  for (const lot of s.listings.filter((l) => l.autopilot)) {
    assert.ok(lot.floorPrice >= lot.unitCost * 1.1 - 0.01, lot.id);
    assert.ok(lot.schedule.every((row) => row.price >= lot.floorPrice));
  }
  for (const product of s.products) assert.ok(stockFor(ctx, product).available >= 0, product.id);
  for (const shop of s.users.filter((u) => u.shop)) {
    const live = s.listings.filter((l) => l.sellerId === shop.id && result(l).phase !== "closed").length;
    const rule = s.autopilot.rules[shop.id];
    if (rule) assert.ok(live <= Math.max(rule.maxLive, 2), shop.id);
  }
  for (const rule of Object.values(s.autopilot.rules)) for (const v of Object.values(rule.adjust)) assert.ok(v >= 0.8 && v <= 1.2);
});

test("a slow week lowers autopilot start prices; a busy week raises some", () => {
  const slow = fresh("slow"); advance(slow, WEEK);
  const busy = fresh("busy"); advance(busy, WEEK);
  const vals = (s) => Object.values(s.autopilot.rules).flatMap((r) => Object.values(r.adjust));
  assert.ok(vals(slow).some((v) => v < 1));
  assert.ok(vals(busy).some((v) => v > 1));
});

test("approve mode waits: nothing opens until the seller approves, and stop-all stops it", () => {
  const s = fresh("world");
  const shop = s.users.find((u) => u.shop).id;
  const rule = ensureRule(s, shop);
  rule.enabled = true;
  const before = s.listings.filter((l) => l.autopilot).length;
  advance(s, 3 * 24 * 3600000);
  assert.equal(s.listings.filter((l) => l.autopilot).length, before);
  assert.ok(rule.pending.length >= 1);
  const now = nowMs();
  const users = new Map(s.users.map((u) => [u.id, u]));
  const byLot = groupBids(s.bids);
  const ctx = makeCtx({ state: s, now, rng: Math, byLot, users, result: (l) => lotResult({ listing: l, bids: byLot.get(l.id) || [], users, now }) });
  const n = rule.pending.length;
  assert.equal(approveBatch(ctx, shop), n);
  assert.equal(rule.pending.length, 0);
  assert.ok(s.listings.some((l) => l.autopilot));
  assert.ok(stopAll(s) >= 1);
  assert.equal(rule.enabled, false);
});

test("the classic lots are untouched by sample demand when the clock moves", () => {
  const s = fresh("busy");
  const before = s.bids.filter((b) => b.listingId === "lot-lastcall").length;
  advance(s, 6 * 3600000);
  assert.equal(s.bids.filter((b) => b.listingId === "lot-lastcall").length, before);
});

test("dashboard numbers add up", () => {
  const s = fresh("busy");
  advance(s, WEEK);
  const shop = s.users.find((u) => u.shop).id;
  const now = nowMs();
  const d = dashboardFor(s, shop, now);
  const users = new Map(s.users.map((u) => [u.id, u]));
  const byLot = groupBids(s.bids);
  let units = 0, revenue = 0;
  for (const l of s.listings.filter((x) => x.sellerId === shop)) {
    const r = lotResult({ listing: l, bids: byLot.get(l.id) || [], users, now });
    if (r.phase === "closed") { units += r.soldUnits; revenue += r.revenue; }
  }
  assert.equal(d.units, units);
  assert.ok(Math.abs(d.revenue - revenue) < 0.02);
  assert.equal(d.series.length, 14);
  assert.ok(d.profit < d.revenue);
  assert.ok(d.sellThrough >= 0 && d.sellThrough <= 100);
});

test("a starter store has products, no lots, and sells on its own once autopilot is on", () => {
  const s = fresh("classic");
  const owner = addStarterStore(s, nowMs());
  assert.equal(s.products.filter((p) => p.sellerId === owner.id).length, 8);
  assert.equal(s.listings.filter((l) => l.sellerId === owner.id).length, 0);
  assert.ok(s.users.filter((u) => u.persona).length >= 40);
  const rule = s.autopilot.rules[owner.id];
  Object.assign(rule, { enabled: true, mode: "auto" });
  advance(s, 3 * 24 * 3600000);
  assert.ok(s.listings.filter((l) => l.sellerId === owner.id).length >= 3);
});

test("a version 2 save moves to version 3 with an autopilot and lab settings", () => {
  const old = createSeed(FIXED);
  old.version = 2;
  delete old.autopilot;
  old.lab = { clockOffset: 0 };
  const next = migrateState(old);
  assert.equal(next.version, 3);
  assert.deepEqual(next.autopilot.rules, {});
  assert.equal(next.lab.demand, 1);
  assert.equal(ensureLab(next).tick, 0);
});

test("after a week the saved state holds the whole clock and tick count, and a reload keeps it", () => {
  const state = fresh("busy");
  advance(state, WEEK);
  assert.equal(state.lab.clockOffset, WEEK, "the saved offset is the full week");
  assert.equal(state.lab.tick, 168, "one tick per simulated hour");
  const saved = JSON.parse(JSON.stringify(state));
  const loaded = migrateState(saved);
  assert.equal(loaded.lab.clockOffset, WEEK);
  assert.equal(loaded.lab.tick, 168);
  setClockOffset(0);
});

test("advancing in 6-hour chunks, as the run button does, gives the same week as hourly", () => {
  const a = fresh("busy");
  advance(a, WEEK);
  const b = fresh("busy");
  for (let i = 0; i < 28; i += 1) advance(b, 6 * 3600000);
  assert.deepEqual(a.lab, b.lab);
  assert.equal(a.bids.length, b.bids.length);
  assert.equal(a.listings.length, b.listings.length);
  setClockOffset(0);
});
