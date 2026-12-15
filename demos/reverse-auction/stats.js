/**
 * Sales by price step, per product. A lot sells every unit at the one price the clock ended on,
 * so the "price step" of a finished lot is its final price. Pure: the dashboard and the tests share it.
 */
import { roundMoney } from "./engine.js";
import { groupBids, lotResult } from "./results.js";

export function salesByStep(state, sellerId, now) {
  const users = new Map(state.users.map((user) => [user.id, user]));
  const byLot = groupBids(state.bids);
  const groups = new Map();
  for (const listing of state.listings.filter((row) => row.sellerId === sellerId)) {
    const res = lotResult({ listing, bids: byLot.get(listing.id) || [], users, now });
    if (res.phase !== "closed") continue;
    const key = listing.productId || listing.sku || listing.title;
    if (!groups.has(key)) groups.set(key, { key, title: listing.title, sku: listing.sku || "", lots: 0, offered: 0, units: 0, revenue: 0, fees: 0, start: 0, floor: Infinity, steps: new Map() });
    const g = groups.get(key);
    g.lots += 1;
    g.offered += listing.quantity;
    g.units += res.soldUnits;
    g.revenue += res.revenue;
    g.fees += res.fees;
    g.start = Math.max(g.start, listing.schedule[0].price);
    g.floor = Math.min(g.floor, listing.floorPrice);
    if (res.soldUnits > 0) {
      const row = g.steps.get(res.price) || { price: res.price, units: 0, lots: 0, revenue: 0 };
      row.units += res.soldUnits;
      row.lots += 1;
      row.revenue = roundMoney(row.revenue + res.revenue);
      g.steps.set(res.price, row);
    }
  }
  return [...groups.values()].map((g) => ({
    key: g.key, title: g.title, sku: g.sku, lots: g.lots, offered: g.offered, units: g.units,
    sellThrough: g.offered ? Math.round((g.units / g.offered) * 100) : 0,
    revenue: roundMoney(g.revenue), fees: roundMoney(g.fees), net: roundMoney(g.revenue - g.fees),
    avgPrice: g.units ? roundMoney(g.revenue / g.units) : 0,
    start: g.start, floor: Number.isFinite(g.floor) ? g.floor : 0,
    steps: [...g.steps.values()].sort((a, b) => b.price - a.price),
  })).sort((a, b) => b.revenue - a.revenue);
}
