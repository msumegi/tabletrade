/**
 * The Test Lab's fast-forward. Moving the clock one hour at a time, each hour the sample buyers
 * may bid on the sample lots, then the autopilot looks at the lots, then daily summaries are written.
 * Same seed and same starting state always give the same week.
 */
import { clockOffset, nowMs, setClockOffset } from "./clock.js";
import { approveBatch, autopilotStep, digestDays, makeCtx, newAutopilot } from "./autopilot.js";
import { HOUR, personaBids } from "./world.js";
import { groupBids, lotResult } from "./results.js";
import { mulberry32 } from "./sim.js";

export function ensureLab(state) {
  // Fill in gaps on the same object. Making a new one each call left a run holding a stale copy,
  // which lost hours of the clock and the tick count when the state was saved.
  const defaults = { clockOffset: 0, seed: 1, tick: 0, demand: 1, buyerSerial: 0, storeSerial: 0, worldSerial: 0 };
  if (!state.lab || typeof state.lab !== "object") state.lab = {};
  for (const [key, value] of Object.entries(defaults)) if (state.lab[key] === undefined) state.lab[key] = value;
  if (!state.autopilot) state.autopilot = newAutopilot();
  return state.lab;
}

export function tick(state, now) {
  const lab = ensureLab(state);
  const rng = mulberry32((lab.seed * 1000003 + lab.tick) >>> 0);
  const users = new Map(state.users.map((user) => [user.id, user]));
  const byLot = groupBids(state.bids);
  const memo = new Map();
  const result = (listing) => {
    const key = listing.id;
    if (!memo.has(key)) memo.set(key, lotResult({ listing, bids: byLot.get(key) || [], users, now }));
    return memo.get(key);
  };
  const ctx = makeCtx({ state, now, rng, byLot, users, result });
  if (lab.demand > 0) {
    const buyers = state.users.filter((user) => user.persona);
    if (buyers.length) {
      const nextId = () => { lab.worldSerial += 1; return lab.worldSerial.toString(36); };
      for (const listing of state.listings) {
        if (!listing.sim || result(listing).phase !== "live") continue;
        const bids = byLot.get(listing.id) || [];
        const taken = new Set(bids.map((bid) => bid.userId));
        const fresh = personaBids({ listing, buyers, taken, rng, demand: lab.demand, now, nextId });
        if (fresh.length) {
          state.bids.push(...fresh);
          byLot.set(listing.id, [...bids, ...fresh]);
          memo.delete(listing.id);
        }
      }
    }
  }
  autopilotStep(ctx);
  digestDays(ctx);
  return ctx;
}

/** Move the demo clock forward by ms, one hour at a time. */
export function advance(state, ms) {
  const lab = ensureLab(state);
  let left = Math.max(0, ms);
  while (left > 0) {
    const step = Math.min(HOUR, left);
    left -= step;
    setClockOffset(clockOffset() + step);
    lab.clockOffset = clockOffset();
    lab.tick += 1;
    tick(state, nowMs());
  }
}

/** The seller approves the batch autopilot has waiting. Returns how many lots opened. */
export function approvePending(state, sellerId, now) {
  const lab = ensureLab(state);
  const users = new Map(state.users.map((user) => [user.id, user]));
  const byLot = groupBids(state.bids);
  const memo = new Map();
  const result = (listing) => {
    if (!memo.has(listing.id)) memo.set(listing.id, lotResult({ listing, bids: byLot.get(listing.id) || [], users, now }));
    return memo.get(listing.id);
  };
  const ctx = makeCtx({ state, now, rng: mulberry32((lab.seed * 7919 + lab.tick) >>> 0), byLot, users, result });
  return approveBatch(ctx, sellerId);
}
