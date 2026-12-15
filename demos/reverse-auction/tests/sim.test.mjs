import assert from "node:assert/strict";
import test from "node:test";
import { CURVE_HOURS, defaultBuyers, durationCurve, forecast, mulberry32, reshapeSchedule, sensitivityTable, simulate, suggestedRuns } from "../sim.js";
import { LAST_CALL_DEFAULTS } from "../engine.js";

const SCHEDULE = [
  { qty: 0, price: 120 },
  { qty: 2, price: 110 },
  { qty: 4, price: 100 },
  { qty: 7, price: 90 },
  { qty: 10, price: 80 },
];
const listing = (extra = {}) => ({ quantity: 10, floorPrice: 80, schedule: SCHEDULE, start: 0, end: 24 * 3600 * 1000, lastCall: { ...LAST_CALL_DEFAULTS }, ...extra });

test("same inputs and seed give exactly the same answer; another seed differs", () => {
  const a = simulate({ listing: listing(), unitCost: 60, reference: 85, seed: 5 });
  const b = simulate({ listing: listing(), unitCost: 60, reference: 85, seed: 5 });
  const c = simulate({ listing: listing(), unitCost: 60, reference: 85, seed: 6 });
  assert.deepEqual(a, b);
  assert.notEqual(a.sellOutChance, c.sellOutChance, "a different seed is a different crowd");
});

test("never uses Math.random", () => {
  const real = Math.random;
  Math.random = () => { throw new Error("Math.random called"); };
  try {
    simulate({ listing: listing(), unitCost: 60, reference: 95, runs: 20 });
    durationCurve({ listing: listing(), unitCost: 60, reference: 95, curveRuns: 10 });
  } finally {
    Math.random = real;
  }
});

test("a lot priced far below what buyers pay sells out", () => {
  const cheap = listing({ floorPrice: 20, schedule: [{ qty: 0, price: 40 }, { qty: 5, price: 30 }, { qty: 10, price: 20 }] });
  const r = simulate({ listing: cheap, unitCost: 10, reference: 120, hours: 72 });
  assert.ok(r.sellOutChance > 0.95, String(r.sellOutChance));
  assert.equal(r.units.p10, 10);
});

test("a lot priced far above what buyers pay sells nothing", () => {
  const dear = listing({ floorPrice: 300, schedule: [{ qty: 0, price: 400 }, { qty: 10, price: 300 }] });
  const r = simulate({ listing: dear, unitCost: 100, reference: 60 });
  assert.equal(r.noSaleChance, 1);
  assert.equal(r.units.p90, 0);
  assert.equal(r.finalPrice, null);
  assert.equal(r.revenue.p90, 0);
});

test("a floor above the market price never sells below the floor", () => {
  const r = simulate({ listing: listing(), unitCost: 60, reference: 70, sigma: 0.25, hours: 168 });
  assert.ok(r.minPrice === null || r.minPrice >= 80, String(r.minPrice));
});

test("a longer run sells at least as much, and last call can only add units", () => {
  const base = { listing: listing(), unitCost: 60, reference: 100 };
  const short = simulate({ ...base, hours: 6 });
  const long = simulate({ ...base, hours: 168 });
  assert.ok(long.units.p50 >= short.units.p50);
  const off = simulate({ ...base, lastCall: { enabled: false }, runs: 300 });
  const on = simulate({ ...base, lastCall: { ...LAST_CALL_DEFAULTS }, runs: 300 });
  assert.ok(on.units.p50 >= off.units.p50);
  assert.equal(off.lastCallUnits.p90, 0);
});

test("results carry the label, the ranges are ordered and profit adds up", () => {
  const r = simulate({ listing: listing(), unitCost: 60, reference: 100, runs: 100 });
  assert.match(r.label, /not a prediction/);
  for (const key of ["units", "revenue", "profit", "profitPerDay", "sellThrough"]) {
    assert.ok(r[key].p10 <= r[key].p50 && r[key].p50 <= r[key].p90, key);
  }
  assert.ok(r.sellThrough.p90 <= 100);
});

test("duration curve covers 6 hours to 7 days and names the shortest run that meets the target", () => {
  const curve = durationCurve({ listing: listing(), unitCost: 60, reference: 100, target: 90, curveRuns: 60 });
  assert.deepEqual(curve.rows.map((row) => row.hours), CURVE_HOURS);
  assert.equal(CURVE_HOURS[0], 6);
  assert.equal(CURVE_HOURS[CURVE_HOURS.length - 1], 168);
  if (curve.bestHours !== null) {
    const hit = curve.rows.find((row) => row.hours === curve.bestHours);
    assert.ok(hit.sellThrough.p50 >= 90);
    assert.ok(curve.rows.filter((row) => row.hours < curve.bestHours).every((row) => row.sellThrough.p50 < 90));
  }
});

test("big lots get fewer runs so a phone stays quick", () => {
  assert.equal(suggestedRuns(10), 500);
  assert.ok(suggestedRuns(300) < suggestedRuns(100));
});

test("the default buyer count scales with the lot", () => {
  assert.ok(defaultBuyers(10) >= 4);
  assert.ok(defaultBuyers(300) > defaultBuyers(10));
});

test("mulberry32 is repeatable and stays in [0, 1)", () => {
  const a = mulberry32(1);
  const b = mulberry32(1);
  for (let i = 0; i < 100; i += 1) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
  }
});

test("reshapeSchedule moves start and floor and keeps the steps in order", () => {
  const moved = reshapeSchedule(SCHEDULE, { start: 132, floor: 72 });
  assert.equal(moved[0].price, 132);
  assert.equal(moved[moved.length - 1].price, 72);
  assert.deepEqual(moved.map((row) => row.qty), SCHEDULE.map((row) => row.qty));
  for (let i = 1; i < moved.length; i += 1) assert.ok(moved[i].price < moved[i - 1].price);
  assert.equal(reshapeSchedule(SCHEDULE, { start: 70, floor: 80 }), null);
  assert.deepEqual(reshapeSchedule(SCHEDULE, {}), SCHEDULE);
});

test("the sensitivity table has the five cases and a higher floor never sells below itself", () => {
  const rows = sensitivityTable({ listing: listing(), unitCost: 60, reference: 95, runs: 80 });
  assert.deepEqual(rows.map((row) => row.label), ["As set", "Start price 10% lower", "Start price 10% higher", "Floor 10% lower", "Floor 10% higher"]);
  assert.ok(rows.every((row) => !row.invalid));
  const higher = rows[4];
  assert.equal(higher.floor, 88);
  if (higher.finalPrice) assert.ok(higher.finalPrice.p10 >= 88);
});

test("forecast bundles the summary, the curve and the table, repeatably", () => {
  const a = forecast({ listing: listing(), unitCost: 60, reference: 90, target: 80 });
  const b = forecast({ listing: listing(), unitCost: 60, reference: 90, target: 80 });
  assert.deepEqual(a, b);
  assert.equal(a.curve.rows.length, CURVE_HOURS.length);
  assert.equal(a.sensitivity.length, 5);
  assert.match(a.summary.label, /not a prediction/);
});

test("the headline, the As set row and the matching run-time row show the same numbers", () => {
  const f = forecast({ listing: listing(), unitCost: 60, reference: 90, target: 80, hours: 24 });
  const asSet = f.sensitivity.find((row) => row.label === "As set");
  assert.equal(asSet.sellOutChance, f.summary.sellOutChance);
  assert.equal(asSet.units.p50, f.summary.units.p50);
  const row = f.curve.rows.find((r) => r.hours === 24);
  if (row) assert.equal(row.sellOutChance, f.summary.sellOutChance);
});
