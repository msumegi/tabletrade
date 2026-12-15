/**
 * One-tap scenarios for the Test Lab. Each one builds a complete saved state.
 */
import { createSeed } from "./seed.js";
import { buildStarterStore, buildWorld, makeBuyers, HOUR } from "./world.js";
import { ensureRule } from "./autopilot.js";
import { ensureLab } from "./labsim.js";
import { mulberry32 } from "./sim.js";

export const SCENARIOS = [
  { id: "classic", title: "The classic demo", text: "The original sample lots and the people you already know. Start here if you get lost." },
  { id: "seven", title: "The 7-of-10 example from your note", text: "Seven units sell at $90 and three are left. Press Jump to close, then claim the last three as Jordan or Casey." },
  { id: "world", title: "The demo world", text: "About 30 sample shops and 80 sample buyers, with lots already running. Nothing moves until you move the clock." },
  { id: "busy", title: "A busy week", text: "The demo world with lots of buyers and four stores on autopilot. It runs a whole week in about 20 seconds." },
  { id: "slow", title: "A slow week", text: "The same world with few buyers. Watch autopilot lower its prices when lots do not sell." },
];

export function addWorld(state, now, seed = 7) {
  const lab = ensureLab(state);
  const world = buildWorld({ seed, now });
  state.users.push(...world.users);
  state.products.push(...world.products);
  state.listings.push(...world.listings);
  state.bids.push(...world.bids);
  lab.worldSerial = world.serial;
  lab.buyerSerial = world.users.filter((user) => user.persona).length;
  lab.seed = seed;
  return world;
}

export function addBuyers(state, count, mix) {
  const lab = ensureLab(state);
  const rng = mulberry32((lab.seed * 104729 + lab.buyerSerial) >>> 0);
  const rows = makeBuyers({ rng, count, serial: lab.buyerSerial, mix });
  lab.buyerSerial += count;
  state.users.push(...rows);
  return rows;
}

export function addStarterStore(state, now) {
  const lab = ensureLab(state);
  lab.storeSerial += 1;
  const store = buildStarterStore({ seed: lab.seed, serial: lab.storeSerial, now });
  state.users.push(store.user);
  state.products.push(...store.products);
  if (state.users.filter((user) => user.persona).length < 40) addBuyers(state, 60 - state.users.filter((user) => user.persona).length, "mixed");
  ensureRule(state, store.user.id);
  return store.user;
}

/** Returns { state, hash, userId, run } for a scenario id. */
export function buildScenario(id, now) {
  const state = createSeed(now);
  ensureLab(state);
  if (id === "seven") return { state, hash: "#/listing/lot-lastcall", userId: "u-jordan", run: false };
  if (id === "classic" || !SCENARIOS.some((row) => row.id === id)) return { state, hash: "#/", userId: "u-morgan", run: false };
  addWorld(state, now);
  if (id === "world") return { state, hash: "#/lab", userId: "u-morgan", run: false };
  state.lab.demand = id === "busy" ? 1.6 : 0.5;
  const shops = state.users.filter((user) => user.shop).slice(0, 4);
  for (const shop of shops) {
    const rule = ensureRule(state, shop.id);
    Object.assign(rule, { enabled: true, mode: "auto", lotSize: 12, lotHours: 24, maxLive: 3 });
  }
  state.autopilot.lastDay = Math.floor(now / (24 * HOUR));
  return { state, hash: "#/dashboard", userId: shops[0].id, run: true };
}
