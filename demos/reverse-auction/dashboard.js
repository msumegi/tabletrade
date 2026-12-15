/**
 * The small seller dashboard: numbers worked out from finished lots, plus one revenue-by-day series.
 */
import { stockLedger } from "./catalog.js";
import { roundMoney } from "./engine.js";
import { groupBids, lotResult } from "./results.js";
import { DAY } from "./autopilot.js";

export function dashboardFor(state, sellerId, now) {
  const users = new Map(state.users.map((user) => [user.id, user]));
  const byLot = groupBids(state.bids);
  const memo = new Map();
  const result = (listing) => {
    if (!memo.has(listing.id)) memo.set(listing.id, lotResult({ listing, bids: byLot.get(listing.id) || [], users, now }));
    return memo.get(listing.id);
  };
  const mine = state.listings.filter((row) => row.sellerId === sellerId);
  const closed = mine.filter((row) => result(row).phase === "closed");
  const live = mine.filter((row) => ["live", "closeout"].includes(result(row).phase));
  let units = 0, revenue = 0, fees = 0, profit = 0, offered = 0, lastUnits = 0, startSum = 0, floorSum = 0, priceUnits = 0, outs = 0, clearDays = 0;
  const byDay = new Map();
  for (const listing of closed) {
    const res = result(listing);
    units += res.soldUnits; revenue += res.revenue; fees += res.fees; profit += res.profit; offered += listing.quantity; lastUnits += res.lastUnits;
    startSum += listing.schedule[0].price * res.soldUnits; floorSum += listing.floorPrice * res.soldUnits; priceUnits += res.soldUnits;
    if (res.soldOut && res.soldOutAt != null) { outs += 1; clearDays += (res.soldOutAt - listing.start) / DAY; }
    const day = Math.floor(listing.end / DAY);
    byDay.set(day, roundMoney((byDay.get(day) || 0) + res.revenue));
  }
  const today = Math.floor(now / DAY);
  const series = [];
  for (let d = today - 13; d <= today; d += 1) series.push({ day: d * DAY, revenue: byDay.get(d) || 0 });
  const products = state.products.filter((row) => row.sellerId === sellerId);
  const stock = products.reduce((sum, product) => sum + stockLedger({
    product,
    listings: mine.filter((row) => row.productId === product.id),
    soldOf: (listing) => result(listing).soldUnits,
    isClosed: (listing) => result(listing).phase === "closed",
  }).available, 0);
  return {
    lotsClosed: closed.length, lotsLive: live.length, liveUnits: live.reduce((sum, row) => sum + result(row).units, 0),
    units, sellThrough: offered ? Math.round((units / offered) * 100) : 0, revenue: roundMoney(revenue), fees: roundMoney(fees), profit: roundMoney(profit),
    avgPrice: units ? roundMoney(revenue / units) : 0, avgStart: priceUnits ? roundMoney(startSum / priceUnits) : 0, avgFloor: priceUnits ? roundMoney(floorSum / priceUnits) : 0,
    lastCallUnits: lastUnits, soldOutLots: outs, daysToClear: outs ? Math.round((clearDays / outs) * 10) / 10 : null, stock, series,
  };
}
