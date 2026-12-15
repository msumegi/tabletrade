/**
 * The wireless-earbuds example, step by step. Pure: it only plans the bids and explains
 * what each one did to the clock. The page adds the bids; the engine decides who is filled.
 */
import { clearBook, priceAtQuantity } from "./engine.js";

/** The bids of the example, worked out from the lot's own price steps. */
export function replayPlan(listing) {
  const middle = listing.schedule.find((step) => step.qty > 0 && step.qty < listing.quantity);
  if (!middle) return [];
  const floor = listing.floorPrice;
  const rest = Math.max(0, listing.quantity - middle.qty - 1);
  return [
    { quantity: 1, maxPrice: floor, kind: "floor" },
    { quantity: middle.qty, maxPrice: middle.price, kind: "step" },
    ...Array.from({ length: rest }, () => ({ quantity: 1, maxPrice: floor, kind: "floor" })),
  ];
}

/** How many more units must be accepted before the clock falls to this maximum. 0 if it is there already. */
export function unitsUntilPrice(schedule, maxPrice, accepted) {
  const top = schedule[schedule.length - 1];
  for (let q = Math.max(0, accepted); q <= 100000; q += 1) {
    if (priceAtQuantity(schedule, q) <= maxPrice + 1e-9) return q - accepted;
    if (q > (top ? top.qty : 0) + 1) break;
  }
  return null;
}

const dollars = (n) => "$" + Number(n).toFixed(2);

/** One plain sentence about what the latest bid did. before/after are clearBook results. */
export function narrate({ listing, before, after, bid, number, total }) {
  const filledNow = after.fills.some((row) => row.bidId === bid.id);
  const wasFilled = new Set(before.fills.map((row) => row.bidId));
  const alsoFilled = after.fills.filter((row) => row.bidId !== bid.id && !wasFilled.has(row.bidId));
  const alsoUnits = alsoFilled.reduce((sum, row) => sum + row.quantity, 0);
  const parts = [];
  if (filledNow) {
    parts.push(after.clockPrice < before.clockPrice
      ? "Accepted. The clock drops from " + dollars(before.clockPrice) + " to " + dollars(after.clockPrice) + "."
      : "Accepted at the clock price, " + dollars(after.clockPrice) + ".");
  } else {
    const need = unitsUntilPrice(listing.schedule, bid.maxPrice, after.units);
    parts.push("Pending. The clock is " + dollars(after.clockPrice) + " and this bid waits for " + dollars(bid.maxPrice) + (need ? " (" + need + " more " + (need === 1 ? "unit" : "units") + " to accept first)." : "."));
  }
  if (alsoFilled.length) parts.push(alsoFilled.length + " waiting " + (alsoFilled.length === 1 ? "bid" : "bids") + " (" + alsoUnits + " " + (alsoUnits === 1 ? "unit" : "units") + ") " + (alsoFilled.length === 1 ? "is" : "are") + " accepted now that the clock has reached " + (alsoFilled.length === 1 ? "it" : "them") + ".");
  if (after.soldOut) parts.push("All " + listing.quantity + " units are sold. Everyone pays " + dollars(after.clockPrice) + ".");
  return "Step " + number + " of " + total + ". " + parts.join(" ");
}

/** The book for a list of bids, as the engine sees it. */
export function bookOfBids(listing, bids) {
  return clearBook({ quantity: listing.quantity, schedule: listing.schedule, bids });
}
