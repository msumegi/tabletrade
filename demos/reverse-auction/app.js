import {
  ADDENDUM_STRATEGIES,
  FEE_TIERS,
  audienceById,
  audiencesForSeller,
  buildLinearSchedule,
  buyerInGeo,
  buyerMayEnter,
  LAST_CALL_DEFAULTS,
  LAST_CALL_WINDOWS,
  clearBook,
  closeOut,
  firstBidderReward,
  listingPhase,
  nextStep,
  orderMoney,
  priceAtQuantity,
  priceBands,
  projectSale,
  roundMoney,
  sensitivityCheck,
  settlement,
  simulatedClaim,
  validateSchedule,
} from "./engine.js";
import { createSeed } from "./seed.js";
import { clockOffset, nowMs, setClockOffset } from "./clock.js";
import { buildScenario, addBuyers, addStarterStore } from "./scenarios.js";
import { advance, approvePending, ensureLab } from "./labsim.js";
import { ensureRule, stopAll } from "./autopilot.js";
import { dashboardFor } from "./dashboard.js";
import { dashboardView, labView, offsetText } from "./labview.js";
import { HOUR } from "./world.js";
import { migrateState, skuFor } from "./state.js";
import { hoursText } from "./format.js";
import { bookOfBids, narrate, reopenReplay, replayPlan, unitsUntilPrice } from "./replay.js";
import { FEE_TIERS as FEE_ROWS, feeTable, saleFee } from "./fees.js";
import { salesByStep } from "./stats.js";
import { statsCard } from "./statsview.js";
import { safeLink, cleanDetails, defaultDetails, detailsFor, linesToList, linesToSpecs, specsToLines } from "./productinfo.js";
import { defaultBuyers, forecast as runForecast } from "./sim.js";
import { MAX_ROWS, productRowsFromCsv, productsToCsv, templateCsv } from "./csv.js";
import { draftFromProduct, stockLedger, validateProduct } from "./catalog.js";
import * as photos from "./photos.js";
import { TONES } from "./images/tones.js";

const KEY = "ram.prototype.v1";
const TOUR_KEY = "ram.prototype.tourSeen";
const PRESENTER_KEY = "ram.prototype.presenter";
const SELLER_LABEL = { manufacturer: "Manufacturer", wholesaler: "Wholesaler", retailer: "Retailer", individual: "Individual" };
const BUYER_LABEL = { wholesaler: "Wholesaler", retailer: "Retailer", individual: "Individual" };
const AUDIENCE_SHORT = {
  "mfr-wholesaler": "Maker → wholesaler",
  "mfr-trade": "Maker → trade",
  "mfr-individual": "Maker → individual",
  "wh-retail": "Wholesale → shops",
  "wh-individual": "Wholesale → individual",
  "ret-individual": "Shop → individual",
  "ind-individual": "Individual",
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LOT_MEDIA = {
  "lot-lastcall": ["headphones", "Black over-ear headphones"],
  "lot-example": ["towels", "Drawn mark for Millhouse shop towels"],
  "lot-gloves": ["gloves", "Drawn mark for MedPro nitrile gloves"],
  "lot-lights": ["lights", "Drawn mark for Northbeam shop lights"],
  "lot-paint": ["paint", "Drawn mark for paint roller kits"],
  "lot-cases": ["cases", "Silicone phone cases in several colours"],
  "lot-batteries": ["batteries", "Alkaline batteries in a case"],
  "lot-oil": ["oil", "Drawn mark for Prairie Gold canola oil"],
  "lot-filters": ["filters", "Drawn mark for Airlane HVAC filters"],
  "lot-closed": ["paper", "Drawn mark for Millhouse copy paper"],
  "lot-bottles": ["bottles", "Three stainless water bottles, shown in full"],
  "lot-mugs": ["mugs", "A plain white ceramic mug"],
  "lot-lamp": ["lamp", "A metal desk lamp"],
  "lot-tumbler": ["tumbler", "Drawn mark for a Harbor enamel tumbler"],
  "lot-earbuds": ["earbuds", "White stemless wireless earbuds in an open case"],
  "lot-headphones": ["headphones", "Black over-ear headphones"],
};

let loadNote = "";
let state = loadState();
const ui = {
  shown: 24,
  ordersShown: 24,
  run: null,
  q: "",
  manufacturer: "",
  brand: "",
  model: "",
  sellerType: "",
  status: "",
  filtersOpen: false,
  menu: null,
  toast: "",
  presenter: false,
  playing: false,
  bid: {},
  sell: null,
  calc: null,
  welcome: false,
  about: false,
  tour: null,
  pform: null,
  csv: null,
  pq: "",
  lightbox: null,
  photoMsg: "",
  fc: { reference: "", buyers: "", target: 90 },
};
let route = { name: "catalogue" };
let playTimer = 0;
let toastTimer = 0;
let lastSig = "";
let menuStamp = 0;

function loadState() {
  let loaded;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) loaded = createSeed();
    else {
      const parsed = JSON.parse(raw);
      try {
        if (!parsed || !Array.isArray(parsed.listings) || !Array.isArray(parsed.users) || !parsed.listings.length || !parsed.users.length) throw new Error("Saved data has no shops or lots");
        const seed = createSeed();
        const holes = Object.keys(seed).filter((key) => Array.isArray(seed[key]) && !Array.isArray(parsed[key]));
        for (const key of holes) parsed[key] = [];
        loaded = migrateState(parsed);
        if (holes.length) loadNote = "Your saved demo was missing some parts, so they were reset.";
      } catch (err) {
        loadNote = "Your saved demo was older or incomplete, so the sample data was restored.";
        loaded = createSeed();
      }
    }
  } catch (err) {
    loaded = createSeed();
  }
  setClockOffset(loaded.lab && loaded.lab.clockOffset);
  return loaded;
}

function loadPresenter() {
  try { ui.presenter = localStorage.getItem(PRESENTER_KEY) === "1"; } catch (err) { ui.presenter = false; }
}

let saveWarned = false;
/** Saves the demo in this browser. Returns false, with a plain note, if the browser has no room. */
function persist(quiet = false) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    saveWarned = false;
    return true;
  } catch (err) {
    if (!quiet && !saveWarned) { saveWarned = true; window.setTimeout(() => toast("This browser has no more room to save the demo, so your latest change may be lost on reload. Use Reset demo in the menu to clear space."), 0); }
    return false;
  }
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function isNativeApp() {
  return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
}

function tourSeen() {
  try { return localStorage.getItem(TOUR_KEY) === "1"; } catch (err) { return false; }
}

function markTourSeen() {
  try { localStorage.setItem(TOUR_KEY, "1"); } catch (err) { /* private mode */ }
}

const TOUR = [
  { title: "This menu picks who you are", body: "There is no login. This menu picks a sample person. Morgan sells wholesale. Jordan runs a shop and can bid on those lots.", target: "role", hash: "#/" },
  { title: "The catalogue", body: "Every card is a lot of the same item. Most are wholesalers selling to shops. Open a card to see the price and how much time is left.", target: "catalogue", hash: "#/" },
  { title: "Start with the shop towels", body: "Open Shop towel cases, then press Play the price clock. The price starts at $100 and steps down as sample bids come in.", target: "start", hash: "#/" },
  { title: "The price clock", body: "The big number is the price right now. Under it: the next price, the units left at this price, and the time left. Start and floor sit beside it. Press Play the price clock to watch it move.", target: "clock", hash: "#/listing/lot-example" },
  { title: "Placing a bid", body: "You are now Jordan, a shop owner. Enter how many you want and the most you will pay per unit. If that is at least the price on the clock, you are in right away.", target: "bid", hash: "#/listing/lot-example", user: "u-jordan" },
  { title: "Pending bids", body: "A lower bid waits. On the glove lot, some bids are waiting. If enough waiting bids reach their price together, they all get in and the price drops. If time runs out first, they do not get the item, unless the lot has last call (next step).", target: "pending", hash: "#/listing/lot-gloves", user: "u-jordan" },
  { title: "Early bids", body: "Any bid inside the price range stays open until the lot ends. At the clock price it is accepted at once. Lower, it waits as Pending and is accepted on its own as the clock falls. Everyone pays the final price. Press Add the next bid to replay the earbuds example.", target: "replay", hash: "#/listing/lot-earbuds", user: "u-jordan" },
  { title: "About this item", body: "Each lot carries the maker's details, like a store page: a description, key points, specs, what is in the box and a link to the maker. Sellers fill them in once on the product.", target: "details", hash: "#/listing/lot-earbuds", user: "u-jordan" },
  { title: "Last call", body: "When time runs out with units left, the leftovers are offered at the final price. Only buyers who bid on this lot are offered leftovers. It is a new offer you choose to take: tap Claim and pick how many. Here, press Jump to close, then Claim. Claims fill in the order of the original bids.", target: "lastcall", hash: "#/listing/lot-lastcall", user: "u-jordan" },
  { title: "The bell", body: "The bell tells you when last call opens on a lot you bid on, and when your claim is settled. Tap an alert to jump to the lot. It also tells you when a wish you saved matches a new lot.", target: "bell", hash: "#/listing/lot-lastcall", user: "u-jordan" },
  { title: "Your products", body: "You are Morgan, a seller. Your stock lives here. Each product has a SKU, a code you choose, plus your cost and how many you have. The line under each one shows what is on hand, in live lots, sold, and left to list.", target: "products", hash: "#/products", user: "u-morgan" },
  { title: "Add many at once", body: "Have a spreadsheet? Save it as a CSV file and choose it here. You see a preview first, and rows with a problem say what to fix. Press Try the sample file to see it work. Nothing is saved until you press Import.", target: "csv", hash: "#/products/import", user: "u-morgan" },
  { title: "Photos", body: "Add up to five photos from your phone or computer. They are shrunk and kept only in this browser, never uploaded. Buyers can swipe through them on the lot page.", target: "photos", hash: "#/products/p-lot-example", user: "u-morgan" },
  { title: "List a lot from a product", body: "Pick a product and the details, photos, your cost and suggested prices fill in. Then set how many, the high price, the lowest price, who may buy, and shipping. The unit cost stays private. You cannot list more than you have left.", target: "sell-product", hash: "#/sell", user: "u-morgan", sellStep: 0 },
  { title: "The forecast", body: "While you set prices, sample buyers bid on your steps hundreds of times. You see a typical result, a range, how long to run it, and what happens if you move the start or floor by 10%. It is a sample model, not a prediction.", target: "forecast", hash: "#/sell", user: "u-morgan", sellStep: 1 },
  { title: "Last call settings", body: "Choose whether to offer leftover units at last call, how long it stays open, and an optional limit on how many units to offer. Only buyers who bid on this lot are offered leftovers. Units nobody claims come back to you.", target: "lc-settings", hash: "#/sell", user: "u-morgan", sellStep: 2 },
  { title: "Forecast and profit", body: "Open any lot you have listed to see its forecast and compare setups side by side. Only the seller sees this. The figures are a sample, not a promise.", target: "calc", hash: "#/calculator/lot-example", user: "u-morgan" },
  { title: "The seller dashboard", body: "How your finished lots did: units sold, sell-through, revenue, profit after fees, and revenue by day. Only you see it.", target: "kpis", hash: "#/dashboard", user: "u-morgan" },
  { title: "Sales by price step", body: "For each product: the price range you used, how many units sold at each price, the average sale price, sell-through and what you keep after fees. A simple bar chart sits beside the table.", target: "stats", hash: "#/dashboard", user: "u-morgan" },
  { title: "Fees", body: "The Fees page shows what the platform takes, with a worked example. It is a demo fee schedule for discussion. The fee also shows on each sale in Orders.", target: "fees", hash: "#/fees", user: "u-morgan" },
  { title: "Autopilot", body: "A store that sells by itself. When a lot ends, it lists more from your stock using your rules, and never goes under your floor or your cost plus your margin. It asks you first by default. It runs on a simulated clock here.", target: "autopilot", hash: "#/dashboard", user: "u-morgan" },
  { title: "The Test Lab", body: "Load a ready-made scenario, play as anyone, and fast-forward the clock to watch whole weeks happen. The sample shops and buyers have invented names; any match with a real business is a coincidence. It is in the More menu too.", target: "lab-scen", hash: "#/lab", user: "u-morgan" },
  { title: "The wish list", body: "Buyers write what they want and how many. Sellers see the same counts. When a matching lot appears, a buyer who asked for an alert gets one.", target: "wishlist", hash: "#/wishlist", user: "u-morgan" },
];

function money(n) {
  return roundMoney(n).toLocaleString("en-US", { style: "currency", currency: "USD" });
}
function pct(rate) { return `${(rate * 100).toFixed(1)}%`; }
function me() {
  return state.users.find((user) => user.id === state.activeUserId) || state.users.find((user) => user.switchable);
}
function userById(id) { return state.users.find((user) => user.id === id); }
function findListing(id) { return state.listings.find((listing) => listing.id === id); }
let bidIndex = { src: null, n: -1, map: new Map() };
function bidsFor(listing) {
  if (bidIndex.src !== state.bids || bidIndex.n !== state.bids.length) {
    const map = new Map();
    for (const bid of state.bids) { const rows = map.get(bid.listingId); if (rows) rows.push(bid); else map.set(bid.listingId, [bid]); }
    bidIndex = { src: state.bids, n: state.bids.length, map };
  }
  return (bidIndex.map.get(listing.id) || []).slice();
}
// While one screen is being built nothing changes, so a lot's book and phase are worked out once.
let viewMemo = null;
function withMemo(build) {
  viewMemo = { book: new Map(), phase: new Map() };
  try { return build(); } finally { viewMemo = null; }
}
function bookOf(listing) {
  if (viewMemo && viewMemo.book.has(listing.id)) return viewMemo.book.get(listing.id);
  const book = clearBook({ quantity: listing.quantity, schedule: listing.schedule, bids: bidsFor(listing) });
  if (viewMemo) viewMemo.book.set(listing.id, book);
  return book;
}
function lastCallOf(listing, now = nowMs(), book = bookOf(listing)) {
  return closeOut({
    listing,
    book,
    bids: bidsFor(listing),
    claims: (listing.lastCall && listing.lastCall.claims) || {},
    now,
    autoClaim: ({ bid, unfilled, price }) => (userById(bid.userId)?.simulated ? simulatedClaim({ bid, unfilled, price }) : undefined),
  });
}
function phaseOf(listing, now) {
  const memoKey = now === undefined && viewMemo ? listing.id : null;
  if (memoKey && viewMemo.phase.has(memoKey)) return viewMemo.phase.get(memoKey);
  const at = now === undefined ? nowMs() : now;
  const book = bookOf(listing);
  const phase = listingPhase(listing, book, at, lastCallOf(listing, at, book));
  if (memoKey) viewMemo.phase.set(memoKey, phase);
  return phase;
}
function signature() { return withMemo(() => state.listings.map((listing) => `${listing.id}:${phaseOf(listing)}:${listing.end}`).join("|")); }
function isOwnListing(listing) { return me().id === listing.sellerId; }
function canSeePending(listing) { return listing.showPending || isOwnListing(listing); }
function typeLabel(user) { return user.role === "seller" ? SELLER_LABEL[user.sellerType] : BUYER_LABEL[user.buyerType]; }

function formatRemain(ms) {
  const total = Math.max(0, Math.floor(Number(ms) / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  return hours > 0 ? `${hours}h ${mins}m ${secs}s` : `${mins}m ${secs}s`;
}

function clockText(phase, start, end, now = nowMs()) {
  if (phase === "upcoming") return `Opens in ${formatRemain(start - now)}`;
  if (phase === "live" || phase === "closeout") return `${formatRemain(end - now)} left`;
  return "Closed";
}

function stamp(ms) {
  const date = new Date(ms);
  let hours = date.getHours();
  const ap = hours >= 12 ? "p.m." : "a.m.";
  hours = hours % 12 || 12;
  const mins = String(date.getMinutes()).padStart(2, "0");
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}, ${hours}:${mins}\u202F${ap}`;
}

function stars(n) {
  const full = Math.max(0, Math.min(5, Math.round(Number(n) || 0)));
  return `${"★".repeat(full)}${"☆".repeat(5 - full)}`;
}

function geoText(geo) {
  if (!geo) return "No geographic limit";
  const parts = [geo.countries?.length ? geo.countries.join(", ") : "Any country"];
  if (geo.regions?.length) parts.push(geo.regions.join(", "));
  if (geo.cities?.length) parts.push(geo.cities.join(", "));
  return parts.join(" · ");
}

function bonusText(bonus) {
  if (!bonus || bonus.type === "none") return "No first-bidder bonus.";
  if (bonus.type === "free-unit") return "If the lot sells out at the floor, the first bidder's first unit is free.";
  if (bonus.type === "percent") return `If the lot sells out at the floor, the first bidder gets an extra ${bonus.percent}% off.`;
  return `If the lot sells out at the floor, the first bidder gets ${money(bonus.amount)} off.`;
}

function pendingUnits(listing, book) {
  return book.pendingBidIds.reduce((sum, id) => sum + (state.bids.find((row) => row.id === id)?.quantity || 0), 0);
}

function averageStars(userId) {
  const rows = state.ratings.filter((rating) => rating.toUserId === userId);
  if (!rows.length) return null;
  return rows.reduce((sum, row) => sum + row.stars, 0) / rows.length;
}

function wishMatches(listing, wish) {
  const blob = `${listing.title} ${listing.brand} ${listing.manufacturer} ${listing.model} ${listing.description}`.toLowerCase();
  const brand = (wish.brand || "").trim().toLowerCase();
  const model = (wish.model || "").trim().toLowerCase();
  const name = (wish.name || "").trim().toLowerCase();
  if (brand && !blob.includes(brand)) return false;
  if (model && !blob.includes(model)) return false;
  if (!brand && !model) {
    const words = name.split(/\s+/).filter((word) => word.length > 3);
    if (!words.length) return false;
    return words.filter((word) => blob.includes(word)).length >= Math.min(2, words.length);
  }
  return true;
}

function unitSpan(from, to) {
  if (from === to) return countUnits(from);
  return `${from}–${to} units`;
}

function countUnits(n) {
  const value = Math.max(0, Math.floor(Number(n) || 0));
  return value === 1 ? "1 unit" : `${value} units`;
}

function publicUrl(hash) {
  const path = hash || "#/";
  if (isNativeApp()) return `https://rangeroadtech.com/demos/reverse-auction/${path}`;
  let base = location.pathname;
  if (base.endsWith(".html")) base = base.replace(/[^/]+$/, "");
  else if (!base.endsWith("/")) base = `${base}/`;
  return `${location.origin}${base}${path}`;
}

function shareRow(url, text) {
  const facebook = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`;
  const x = `https://x.com/intent/tweet?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
  const native = typeof navigator !== "undefined" && typeof navigator.share === "function";
  return `<div class="share-row">
    <a class="btn" target="_blank" rel="noopener noreferrer" href="${esc(facebook)}">Facebook</a>
    <a class="btn" target="_blank" rel="noopener noreferrer" href="${esc(x)}">X</a>
    <button type="button" class="btn" data-action="copy" data-url="${esc(url)}">Copy link</button>
    ${native ? `<button type="button" class="btn" data-action="native-share" data-url="${esc(url)}" data-text="${esc(text)}">Share…</button>` : ""}
  </div>`;
}

function icon(name) {
  const paths = {
    bell: `<path d="M12 4a4.5 4.5 0 0 0-4.5 4.5V11c0 .7-.3 1.4-.8 1.9L5.2 15h13.6l-1.5-2.1a2.8 2.8 0 0 1-.8-1.9V8.5A4.5 4.5 0 0 0 12 4z"/><path d="M10 17.5a2 2 0 0 0 4 0"/>`,
    more: `<circle cx="6" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="18" cy="12" r="1.3" fill="currentColor" stroke="none"/>`,
    filter: `<path d="M4 6h16M7 12h10M10 18h4"/>`,
    chevron: `<path d="M6 9l6 6 6-6"/>`,
  };
  return `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
}

function mark() {
  return `<svg class="mark" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="14" fill="#4338ff"/><path d="M14 20h36L32 38 14 20z" fill="#ffffff"/><path d="M22 42h20M26 48h12" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/></svg>`;
}

const BUILT_IN = new Set(Object.keys(TONES));
const photoTried = new Set();
let photoWant = new Set();
let photoTimer = 0;

function wantPhotos(refs) {
  for (const ref of refs) if (!photos.isBuiltIn(ref) && !photoTried.has(ref) && !photos.photoUrl(ref, "thumb")) photoWant.add(ref);
  if (!photoWant.size || photoTimer) return;
  photoTimer = window.setTimeout(async () => {
    const list = [...photoWant];
    photoWant = new Set();
    photoTimer = 0;
    list.forEach((ref) => photoTried.add(ref));
    await photos.loadPhotos(list);
    render({ keepScroll: true });
  }, 0);
}

function initialsOf(listing) {
  return String(listing.brand || listing.title || "RAM").split(/\s+/).slice(0, 2).map((word) => word[0] || "").join("").toUpperCase() || "RAM";
}

function builtShot(file, alt, sizes, eager, frame) {
  const tone = TONES[file] || { color: "#edeef5", blur: "" };
  const style = `background-color:${tone.color}${tone.blur ? `;background-image:url(&quot;${tone.blur}&quot;)` : ""}`;
  const set = (ext) => [480, 800, 1200].map((w) => `images/${file}-${w}.${ext} ${w}w`).join(", ");
  return `<div class="${frame} shot" style="${style}"><picture>
    <source type="image/avif" srcset="${set("avif")}" sizes="${sizes}">
    <source type="image/webp" srcset="${set("webp")}" sizes="${sizes}">
    <img class="shot-img" src="images/${file}-800.webp" alt="${esc(alt)}" width="1200" height="900" decoding="async"${eager ? "" : " loading=\"lazy\""}>
  </picture></div>`;
}

function holder(alt, frame, text) {
  return `<div class="${frame} ph" role="img" aria-label="${esc(alt)}"><span>${esc(text)}</span></div>`;
}

/** One photo in a frame. A ref is "img:name" for the built-in pictures, or the id of a photo saved in this browser. */
function photoFrame(ref, alt, sizes, eager, frame) {
  if (photos.isBuiltIn(ref)) {
    const file = photos.builtInName(ref);
    return BUILT_IN.has(file) ? builtShot(file, alt, sizes, eager, frame) : holder(alt, frame, "RAM");
  }
  const big = frame === "listing-hero" || frame === "lightbox-photo";
  const url = photos.photoUrl(ref, big ? "full" : "thumb");
  if (!url) { wantPhotos([ref]); return holder(alt, frame, "…"); }
  return `<div class="${frame} upl"><img class="shot-img is-ready" src="${url}" alt="${esc(alt)}" decoding="async"${eager ? "" : " loading=\"lazy\""}></div>`;
}

function gallery(listing, refs, sizes) {
  const n = refs.length;
  const alt = (i) => (n > 1 ? `${listing.title}, photo ${i + 1} of ${n}` : listing.title);
  return `<div class="gallery" data-gallery>
    <div class="gallery-track" data-track role="group" aria-label="Photos of ${esc(listing.title)}"${n > 1 ? ' tabindex="0"' : ""}>
      ${refs.map((ref, i) => `<button type="button" class="gallery-slide" data-action="photo-open" data-id="${esc(listing.id)}" data-index="${i}" aria-label="${esc(alt(i))}. Open larger">${photoFrame(ref, alt(i), sizes, i === 0, "listing-hero")}</button>`).join("")}
    </div>
    ${n > 1 ? `<div class="dots" role="group" aria-label="Choose a photo">${refs.map((_, i) => `<button type="button" class="dot" data-action="photo-go" data-index="${i}" aria-label="Photo ${i + 1} of ${n}"${i === 0 ? ' aria-current="true"' : ""}></button>`).join("")}</div>` : ""}
  </div>`;
}

function picture(listing, sizes, eager, frame) {
  const refs = Array.isArray(listing.photos) ? listing.photos : [];
  if (refs.length && frame === "listing-hero") return gallery(listing, refs, sizes);
  if (refs.length) return photoFrame(refs[0], listing.title, sizes, eager, frame);
  const media = LOT_MEDIA[listing.id];
  if (!media) return holder(listing.title, frame, initialsOf(listing));
  return builtShot(media[0], media[1], sizes, eager, frame);
}

function lightboxDialog() {
  const lb = ui.lightbox;
  const listing = findListing(lb.id);
  const refs = (listing && listing.photos) || [];
  if (!refs.length) return "";
  const i = Math.max(0, Math.min(lb.index, refs.length - 1));
  return `<div class="modal-root" data-dialog="photos">
    <div class="lightbox" role="dialog" aria-modal="true" aria-label="Photo ${i + 1} of ${refs.length}, ${esc(listing.title)}">
      <div class="lightbox-view">${photoFrame(refs[i], `${listing.title}, photo ${i + 1} of ${refs.length}`, "100vw", true, "lightbox-photo")}</div>
      <p class="seller-line" aria-live="polite">Photo ${i + 1} of ${refs.length}</p>
      <div class="btn-row">
        <button type="button" class="btn" data-action="photo-step" data-dir="-1"${i === 0 ? " disabled" : ""}>Back</button>
        <button type="button" class="btn" data-action="photo-step" data-dir="1"${i === refs.length - 1 ? " disabled" : ""}>Next</button>
        <button type="button" class="btn primary" data-autofocus data-action="photo-close">Close</button>
      </div>
    </div>
  </div>`;
}

function fieldBlock({ id, label, hint, control, wide = false }) {
  return `<div class="field${wide ? " wide" : ""}">
    <label for="${esc(id)}">${esc(label)}</label>
    ${control}
    <p class="field-hint" id="${esc(id)}-hint">${esc(hint)}</p>
  </div>`;
}

/** Keeps the toast above the sticky Claim bar so it never hides the quantity, Claim or No thanks. */
function liftToast() {
  const node = document.getElementById("toast");
  if (!node) return;
  const bar = document.querySelector(".claim-bar");
  let lift = 0;
  if (bar) {
    const rect = bar.getBoundingClientRect();
    if (rect.bottom > 0 && rect.top < window.innerHeight) lift = Math.max(0, window.innerHeight - rect.top + 12);
  }
  node.style.bottom = lift ? `${Math.round(lift)}px` : "";
}

window.addEventListener("scroll", () => { if (document.getElementById("toast")?.textContent) liftToast(); }, { passive: true });

function toast(text) {
  ui.toast = text;
  const node = document.getElementById("toast");
  if (node) node.textContent = text;
  else render({ keepScroll: true });
  liftToast();
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    ui.toast = "";
    const live = document.getElementById("toast");
    if (live) live.textContent = "";
  }, 2800);
}

function stopPlay() {
  ui.playing = false;
  window.clearTimeout(playTimer);
}

function resetDemo() {
  stopPlay();
  stopRun();
  ui.shown = 24;
  ui.ordersShown = 24;
  setClockOffset(0);
  state = createSeed();
  photos.clearPhotos();
  photoTried.clear();
  ui.pform = null;
  ui.csv = null;
  ui.lightbox = null;
  ui.photoMsg = "";
  ui.fc = { reference: "", buyers: "", target: 90 };
  ui.sell = null;
  ui.calc = null;
  ui.bid = {};
  ui.menu = null;
  ui.about = false;
  persist();
  if (location.hash !== "#/") location.hash = "#/";
  else render({ top: true });
  toast("Sample data restored");
}

function makeSimUser(listing) {
  state.simSerial = (state.simSerial || 0) + 1;
  const audience = audienceById(listing.audienceId);
  const cities = [["Calgary", "Alberta", "T2P 1A1"], ["Edmonton", "Alberta", "T5J 0N3"], ["Red Deer", "Alberta", "T4N 1X2"], ["Lethbridge", "Alberta", "T1J 2B4"]];
  const [city, region, postal] = cities[state.simSerial % cities.length];
  const user = {
    id: `sim-${state.simSerial}`,
    switchable: false,
    simulated: true,
    role: "buyer",
    buyerType: audience?.buyers[0] || "retailer",
    name: `Sample bidder ${state.simSerial}`,
    company: "Sample shopper",
    city, region, country: "Canada",
    address1: `${120 + state.simSerial} Demo Avenue`,
    address2: "", postal, approved: true,
  };
  state.users.push(user);
  return user;
}

function addSampleBid(listing, mode) {
  const book = bookOf(listing);
  const remaining = listing.quantity - book.units;
  if (remaining <= 0 || phaseOf(listing) !== "live") return;
  const upcoming = nextStep(listing.schedule, book.units);
  let quantity = 1;
  let maxPrice = book.clockPrice;
  if (mode === "floor") {
    quantity = remaining;
    maxPrice = listing.floorPrice;
  } else if (!listing.example && upcoming) {
    quantity = Math.min(remaining, Math.max(1, upcoming.unitsNeeded));
  }
  const user = makeSimUser(listing);
  state.bids.push({
    id: `sim-bid-${state.simSerial}-${nowMs().toString(36)}`,
    listingId: listing.id,
    userId: user.id,
    quantity,
    maxPrice,
    time: nowMs(),
    shippingMethodId: listing.shipping[0].id,
    extendedWarranty: false,
    simulated: true,
  });
  persist();
}

function startPlay(listingId) {
  stopPlay();
  ui.playing = true;
  const step = () => {
    const listing = findListing(listingId);
    if (!ui.playing || !listing || phaseOf(listing) !== "live") {
      stopPlay();
      render({ keepScroll: true });
      return;
    }
    addSampleBid(listing, "step");
    render({ keepScroll: true });
    playTimer = window.setTimeout(step, 1100);
  };
  step();
}

function ordersFor(listing) {
  if (phaseOf(listing) !== "closed") return [];
  const book = bookOf(listing);
  const call = lastCallOf(listing, nowMs(), book);
  const awarded = new Map(call.awards.map((row) => [row.bidId, row.quantity]));
  const reward = firstBidderReward({ bonus: listing.bonus, floorPrice: listing.floorPrice, quantity: listing.quantity, book });
  const make = (fill, lastCallQty) => {
    const bid = state.bids.find((row) => row.id === fill.bidId);
    const buyer = userById(bid.userId);
    const method = listing.shipping.find((row) => row.id === bid.shippingMethodId) || listing.shipping[0];
    const bonusOff = reward && reward.bidId === fill.bidId ? reward.amountOff : 0;
    const warranty = bid.extendedWarranty && listing.extended ? listing.extended.perUnit : 0;
    const bill = orderMoney({
      unitPrice: book.clockPrice, quantity: fill.quantity, bonusOff,
      shippingCost: method.cost, insuranceRate: listing.insuranceRate, insuranceMin: listing.insuranceMin, warrantyPerUnit: warranty,
    });
    const asked = (call.statuses.find((row) => row.bidId === fill.bidId) || {}).qtyClaimed || 0;
    return { fill, bid, buyer, method, reward: bonusOff ? reward : null, bill, lastCallQty, lastCallAsked: asked };
  };
  const rows = book.fills.map((fill) => {
    const extra = awarded.get(fill.bidId) || 0;
    return make({ ...fill, quantity: fill.quantity + extra }, extra);
  });
  const filledIds = new Set(book.fills.map((fill) => fill.bidId));
  for (const award of call.awards) {
    if (filledIds.has(award.bidId)) continue;
    const bid = state.bids.find((row) => row.id === award.bidId);
    rows.push(make({ bidId: bid.id, userId: bid.userId, quantity: award.quantity, maxPrice: bid.maxPrice, time: bid.time }, award.quantity));
  }
  return rows;
}

function notifyMatches(listing) {
  for (const wish of state.wishes) {
    if (!wish.notify || wish.userId === listing.sellerId || !wishMatches(listing, wish)) continue;
    state.notifications.unshift({
      id: `n-${nowMs().toString(36)}-${wish.id}`,
      userId: wish.userId,
      listingId: listing.id,
      title: `${listing.brand} ${listing.model} is listed`,
      body: `${listing.title} is on the catalogue. You asked for ${wish.quantity}.`,
      createdAt: nowMs(),
      read: false,
    });
  }
}

function routeOf() {
  const parts = (location.hash.replace(/^#/, "") || "/").split("/").filter(Boolean).map(decodeURIComponent);
  const head = parts[0] || "catalogue";
  if (head === "listing" && parts[1]) return { name: "listing", id: parts[1] };
  if (head === "label" && parts[1] && parts[2]) return { name: "label", listingId: parts[1], userId: parts[2] };
  if (head === "calculator") return { name: "calculator", id: parts[1] || "" };
  if (head === "products") return { name: "products", id: parts[1] || "" };
  if (["wishlist", "sell", "orders", "how", "lab", "dashboard", "fees"].includes(head)) return { name: head };
  return { name: "catalogue" };
}

function navOn(name) {
  if (name === "catalogue") return route.name === "catalogue" || route.name === "listing";
  if (name === "orders") return route.name === "orders" || route.name === "label";
  return route.name === name;
}

function developerSiteLink() {
  const external = isNativeApp() ? "" : ` target="_blank" rel="noopener noreferrer"`;
  return `<a class="developer-link" href="https://rangeroadtech.com/"${external} data-action="developer-site">Range Road Technologies</a>`;
}

function openDeveloperSite() {
  const url = "https://rangeroadtech.com/";
  if (window.RamAndroid && typeof window.RamAndroid.openExternal === "function") {
    window.RamAndroid.openExternal(url);
    return;
  }
  window.location.assign(url);
}

function suggestEntrant(listing) {
  const audience = audienceById(listing.audienceId);
  return state.users.find((user) => user.switchable && user.role === "buyer" && audience?.buyers.includes(user.buyerType) && buyerInGeo(listing.geo, user)) || null;
}

function personLine(user) {
  if (!user) return "someone who can buy this lot";
  return `${user.name} · ${user.company} · ${typeLabel(user)}`;
}

function applyTourStep() {
  const step = TOUR[ui.tour.step];
  if (step.user && state.activeUserId !== step.user) {
    state.activeUserId = step.user;
    ui.sell = null;
    ui.calc = null;
    persist();
  }
  if (step.sellStep != null) { const draft = ensureSell(); draft.step = step.sellStep; draft.errors = []; }
  const hash = step.hash || "#/";
  if (location.hash !== hash) {
    location.hash = hash;
    return;
  }
  render({ tour: true, top: true });
}

function startTour() {
  markTourSeen();
  ui.welcome = false;
  ui.about = false;
  ui.menu = null;
  ui.tour = { step: 0, returnUser: me().id };
  applyTourStep();
}

function endTour() {
  const back = ui.tour && ui.tour.returnUser;
  ui.tour = null;
  ui.welcome = false;
  markTourSeen();
  if (back) {
    state.activeUserId = back;
    ui.sell = null;
    ui.calc = null;
    persist();
  }
  if ((location.hash || "#/") !== "#/") location.hash = "#/";
  else render({ top: true, restore: "start-open" });
}

function dismissWelcome() {
  ui.welcome = false;
  markTourSeen();
  render({ keepScroll: true, restore: "start-open" });
}

function aboutCopy() {
  const pages = {
    catalogue: ["About the catalogue", "Each card is one lot of the same item. A live card shows the price now, how many are left, the time left, and the next lower price. Search hides lots that do not match. Manufacturer, brand, and model are how buyers look things up. Seller type matters because the audience rules depend on who is selling. Only a live lot has a moving price."],
    listing: ["About this lot", "The price starts high and can only step down. Everyone who is filled pays the same final price. A bid at the current price is taken now. A lower bid waits. Shipping and insurance are added after the unit price, and you see them before you bid. Your maximum is the most you will pay per unit. You may pay less. You will not pay more."],
    how: ["About this guide", "Read this once, then open Shop towel cases and press Play the price clock. You can replay the tour from the More menu."],
    sell: ["About listing a lot", "There are four short steps: the goods, the price clock, who may buy and how it ships, then your private cost. Buyers never see the unit cost. There is no fee to list. Example: 10 units, start at $100, floor at $70, drops at 2, 5, and 9."],
    wishlist: ["About the wish list", "A match uses the brand and model when you fill them in. Example: MedPro and GL-200 matches the glove lot. Leave the alert on if you want a notice under the bell. Sellers see the same demand counts. Share buttons point friends at a matching lot."],
    orders: ["About orders", "Nothing here is a real shipment. The copy-paper lot is already closed, so the seller can open a sample mailing label and both sides can leave a rating. A live bid stays in the list until the lot ends."],
    label: ["About this label", "This is a sample mailing label. It does not book a shipment. Check the ship-to address, the quantity, and the total with shipping and insurance."],
    lab: ["About the Test Lab", "A sandbox. Pick a scenario, play as anyone, and move the simulated clock. Everything is sample data in this browser. Load the classic demo to put it all back."],
    dashboard: ["About the dashboard", "How your finished lots did, plus autopilot. Autopilot never prices below your floor or your cost plus margin, and by default waits for your okay on each batch. The clock is simulated here."],
    calculator: ["About the calculator", "Only the seller sees this. Compare up to three setups. Your unit cost stays in this browser. There is no fee to list. The fee in the result is a sample percent of the goods, higher on small prices. Shipping is charged to the buyer and is not in this profit."],
  };
  return pages[route.name] || pages.catalogue;
}

function shell(title, body) {
  document.title = `${title} · Reverse Auction Marketing`;
  const user = me();
  const notes = alertsFor(user);
  const unread = notes.filter((note) => !note.read);
  const seller = user.role === "seller";
  const nav = [
    ["how", "#/how", "How it works"],
    ["catalogue", "#/", "Catalogue"],
    ["wishlist", "#/wishlist", "Wish list"],
    seller ? ["dashboard", "#/dashboard", "Dashboard"] : null,
    seller ? ["products", "#/products", "Products"] : null,
    seller ? ["sell", "#/sell", "Sell"] : null,
    ["orders", "#/orders", "Orders"],
    ["fees", "#/fees", "Fees"],
    seller ? ["calculator", "#/calculator", "Forecast"] : null,
  ].filter(Boolean);
  const groups = [
    ["Sellers", state.users.filter((row) => row.switchable && row.role === "seller")],
    ["Buyers", state.users.filter((row) => row.switchable && row.role === "buyer")],
  ];
  const open = (name) => ui.menu === name;
  const panel = (name) => open(name) ? "" : " hidden";
  return `<div class="shell" id="shell">
    <header class="topbar">
      <div class="bar">
        <a class="brand" href="#/">${mark()}<span class="brand-lockup"><span class="brand-ram">RAM</span><span class="brand-name">Reverse Auction Marketing</span></span></a>
        <div class="tools">
          <div class="pop">
            <button type="button" class="icon-btn" data-tour="bell" data-menu="alerts" aria-expanded="${open("alerts") ? "true" : "false"}" aria-label="Alerts">${icon("bell")}${unread.length ? `<span class="count">${unread.length}</span>` : ""}</button>
            <div class="pop-panel notif-list" data-panel="alerts"${panel("alerts")}>
              ${notes.length ? notes.map((note) => `<a class="${note.read ? "" : "unread"}" href="#/listing/${esc(note.listingId)}" data-action="read-note" data-id="${esc(note.id)}"><strong>${esc(note.title)}</strong><span class="menu-note">${esc(note.body)}</span></a>`).join("") : `<p class="menu-note">No alerts yet. You are told when a wish matches a new lot, and when last call opens on a lot you bid on.</p>`}
              ${notes.some((note) => !note.read) ? `<button type="button" class="btn" data-action="read-all">Mark all read</button>` : ""}
            </div>
          </div>
          <div class="pop">
            <button type="button" class="icon-btn" data-menu="more" aria-expanded="${open("more") || open("reset") ? "true" : "false"}" aria-label="More">${icon("more")}</button>
            <div class="pop-panel" data-panel="more"${panel("more")}>
              <button type="button" class="menu-item" data-action="tour-start">Take the tour</button>
              <button type="button" class="menu-item" data-action="presenter" role="menuitemcheckbox" aria-checked="${ui.presenter ? "true" : "false"}">Presenter tools</button>
              <p class="menu-note">Turns sample bids on for every live lot. The shop-towel lesson stays available either way.</p>
              <button type="button" class="menu-item" data-action="lab-open">Test Lab (sandbox)</button>
              <button type="button" class="menu-item" data-action="about">About this screen</button>
              <button type="button" class="menu-item" data-action="reset-arm">Reset demo</button>
            </div>
            <div class="pop-panel" data-panel="reset"${panel("reset")}>
              <p>Restore the original sample lots and bids?</p>
              <div class="btn-row"><button type="button" class="btn primary" data-action="reset-confirm">Reset demo</button><button type="button" class="btn" data-action="menu-close">Cancel</button></div>
            </div>
          </div>
        </div>
        <div class="role" data-tour="role">
          <span id="role-caption" class="visually-hidden">You are viewing as</span>
          <button type="button" id="role-switch" class="role-btn" data-menu="role" aria-haspopup="listbox" aria-expanded="${open("role") ? "true" : "false"}" aria-labelledby="role-caption role-value" title="${esc(user.company)}">
            <span id="role-value" class="role-line">${esc(user.name)} · ${esc(typeLabel(user))}</span>${icon("chevron")}
          </button>
          <div class="role-list" id="role-list" role="listbox" aria-labelledby="role-caption" data-panel="role"${panel("role")}>
            ${groups.map(([label, rows]) => `<p class="role-group">${label}</p>${rows.map((row) => `<button type="button" class="role-opt" role="option" data-action="switch-user" data-user="${esc(row.id)}" aria-selected="${row.id === user.id ? "true" : "false"}"><span>${esc(row.name)}</span><span class="role-meta">${esc(row.company)} · ${esc(typeLabel(row))}</span></button>`).join("")}`).join("")}
          </div>
        </div>
      </div>
      <p class="prototype">Sample data · invented names · no real payments${clockOffset() > 0 ? `<span class="clock-note"><a href="#/lab">Demo clock: ${esc(offsetText())}</a></span>` : ""}</p>
      <div class="nav-wrap"><nav class="nav" aria-label="Demo">${nav.map(([name, href, label]) => `<a href="${href}"${navOn(name) ? ' aria-current="page"' : ""}>${label}</a>`).join("")}</nav>
        <button type="button" class="nav-arrow left" data-action="nav-scroll" data-dir="-1" aria-label="Show earlier menu items" hidden>‹</button>
        <button type="button" class="nav-arrow right" data-action="nav-scroll" data-dir="1" aria-label="Show more menu items" hidden>›</button></div>
    </header>
    <main id="main">${body}</main>
    <footer class="foot">
      <p class="credit">Platform developed by ${developerSiteLink()}.</p>
      <p>Illustrative fees and profit figures are not a quote. Nothing on this demo charges a card or books a shipment.</p>
    </footer>
  </div>
  <div id="toast" class="toast" role="status">${esc(ui.toast)}</div>
  ${ui.welcome ? welcomeDialog() : ""}
  ${ui.about ? aboutDialog() : ""}
  ${ui.lightbox ? lightboxDialog() : ""}
  ${ui.tour ? tourDialog() : ""}`;
}

function welcomeDialog() {
  return `<div class="modal-root" data-dialog="welcome">
    <div class="welcome" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
      <p class="kicker">First visit</p>
      <h2 id="welcome-title">See how a lot gets cheaper</h2>
      <p>The price starts high. It drops as more units are claimed. Everyone who gets one pays that same final price. Nothing here is a real payment.</p>
      <div class="btn-row">
        <button type="button" class="btn primary" data-autofocus data-action="tour-start">Take the tour</button>
        <button type="button" class="btn" data-action="tour-dismiss">Skip for now</button>
        <button type="button" class="btn" data-action="tour-read">Read how it works</button>
      </div>
    </div>
  </div>`;
}

function aboutDialog() {
  const [heading, text] = aboutCopy();
  return `<div class="modal-root" data-dialog="about">
    <div class="about-card" role="dialog" aria-modal="true" aria-labelledby="about-title">
      <h2 id="about-title">${esc(heading)}</h2>
      <p>${esc(text)}</p>
      <button type="button" class="btn primary" data-autofocus data-action="about-close">Close</button>
    </div>
  </div>`;
}

function tourDialog() {
  const step = TOUR[ui.tour.step];
  return `<div id="tour-ring" class="tour-ring" hidden></div>
    <div class="tour-card" data-dialog="tour" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      <p class="kicker">Step ${ui.tour.step + 1} of ${TOUR.length}</p>
      <h2 id="tour-title">${esc(step.title)}</h2>
      <p>${esc(step.body)}</p>
      <div class="btn-row">
        <button type="button" class="btn" data-action="tour-back"${ui.tour.step === 0 ? " disabled" : ""}>Back</button>
        <button type="button" class="btn primary" data-autofocus data-action="tour-next">${ui.tour.step === TOUR.length - 1 ? "Done" : "Next"}</button>
        <button type="button" class="btn" data-action="tour-skip">Close tour</button>
      </div>
    </div>`;
}

function pageHead(title) {
  return `<div class="page-head"><h1 class="page-title">${esc(title)}</h1><button type="button" class="text-btn" id="about-open" data-action="about">About</button></div>`;
}

function howView() {
  return `${pageHead("How it works")}
    <p class="screen-hint">The price starts high, drops as more units are claimed, and everyone pays the final price.</p>
    <div class="guide">
      <section class="panel"><h2>The price falls as the lot fills</h2><p>Reverse Auction Marketing offers a set of the same item. The price starts at the top. Each time more units are claimed, the price can step down. When the sale ends, everyone who got units pays that one lowest price. You never pay more than the most you offered.</p></section>
      <section class="panel"><h2>The clock and the price range</h2><p>Every lot shows a big clock: the price right now, the next price and how many units it takes to get there, the units left at this price, and the time left. Beside it is the range: <strong>Start</strong> is the top price and <strong>floor</strong> is the lowest the price will go.</p></section>
      <section class="panel"><h2>Early bids and Pending</h2><p>A bid anywhere inside the range is never turned away while the lot is open. At or above the clock price it is <strong>Accepted</strong> at once. Below the clock it is <strong>Pending</strong> and is accepted on its own as the price falls, which can set off a chain of accepted bids. Everyone pays the final price. Bidding at the clock guarantees units; bidding low may save money, but other buyers can fill the lot first. Only a bid the clock never reached ends as <strong>Not filled</strong>, after the lot closes. <a href="#/listing/lot-earbuds">Replay the earbuds example</a>.</p></section>
      <section class="panel"><h2>Leftovers</h2><p>Only buyers who bid on this lot are offered leftovers.</p></section>
      <section class="panel"><h2>About the item</h2><p>Each lot has a details section like a store page: brand, model, description, key points, a spec table, what is in the box and a link to the maker.</p></section>
      <section class="panel"><h2>Fees</h2><p>No fee to list. The platform takes a percent of what sells. <a href="#/fees">See the fees</a>, a demo schedule for discussion.</p></section>
      <section class="panel">
        <h2>Ten units, from $100 down to $70</h2>
        <p>This is the sample used on the shop-towel lot. The price depends on how many units are claimed.</p>
        <ol class="bands" aria-label="Price for each quantity">
          <li class="band on"><span class="price">$100</span><span class="seller-line">1 unit</span></li>
          <li class="band"><span class="price">$90</span><span class="seller-line">2 to 4</span></li>
          <li class="band"><span class="price">$80</span><span class="seller-line">5 to 8</span></li>
          <li class="band"><span class="price">$70</span><span class="seller-line">9 or 10</span></li>
        </ol>
        <p>If 5 units sell, everyone who got one pays $80. If all 10 sell, everyone pays $70. Press play on the live lot to watch it happen.</p>
        <p><a class="btn primary" href="#/listing/lot-example">Open the shop-towel lot</a></p>
      </section>
      <section class="panel">
        <h2>A bid now, or a bid that waits</h2>
        <p><strong>Immediate.</strong> Your top price is at least the price on the clock. You are in right away. If the price later falls, you pay the lower price too.</p>
        <p><strong>Pending.</strong> Your top price is lower than the clock. You wait. If enough waiting bids together reach that price, they are all taken and the price drops. One buyer can even take the whole lot at the lowest price and end it at once. If the sale ends before the price falls that far, a waiting bid does not get the item, unless last call is on (below).</p>
        <p>Higher offers are filled first. If two offers match, the earlier one is first.</p>
      </section>
      <section class="panel">
        <h2>Last call for unsold units</h2>
        <p><strong>Only buyers who bid on this lot are offered leftovers.</strong></p>
        <p>Sometimes time runs out with units left. With last call on, <strong>everyone who bid on the lot</strong> is offered what is left at the <strong>final price</strong>, the same price filled buyers already pay. That includes buyers who filled and want more, and buyers whose maximum was below that price. The price never goes below the seller’s floor.</p>
        <p>It is a <strong>new, optional offer at a price you choose to take</strong>, separate from your bid. In the auction itself you still never pay more than the most you offered. Tap <strong>Claim</strong> and pick how many, from 1 up to the units left. Nothing is charged without that tap, and passing costs nothing.</p>
        <p>When last call ends, or once everyone has answered, claims are filled in the order of the original bids: highest maximum first, then earliest. If the units run out before your turn you may get fewer than you asked for, or none, and the page says so. Whatever is not claimed goes back to the seller. A claim is a normal order with a <em>Last call</em> tag.</p>
        <p>New lots have last call on for 2 hours. <a href="#/listing/lot-lastcall">Try it on the headphone lot</a>: press Jump to close, switch to Jordan Blake, and claim.</p>
      </section>
      <section class="panel"><h2>Products and SKUs</h2><p>A seller keeps a list of products. Each has a <strong>SKU</strong>, which is your own code for it, like TOW-12. It also has a title, brand, model, how it is packed, a private unit cost, a reference price and how many you have. Under each product you see what is on hand, what is in live lots, what has sold, and what is <strong>left to list</strong>. Units that do not sell when a lot ends come back to your stock.</p><p>Start a lot from a product and the details, photos and suggested prices fill in. Buyers see the SKU on the lot. Your cost stays private. <a href="#/products">Open Products</a> as Morgan.</p></section>
      <section class="panel"><h2>Adding many products with a CSV</h2><p>Save your spreadsheet as a CSV file. The first row is the column names: sku, title, brand, manufacturer, model, packaging, qty_on_hand, unit_cost, reference_price, image_file_or_url and category. Only sku and title are needed. Choose the file on the Import page and check the preview. Rows with a problem say what to fix and are skipped, and the good rows still import. There is a template to download and a sample file to try. The file is read on your device and never uploaded.</p></section>
      <section class="panel"><h2>Photos</h2><p>Add up to five photos to a product or a lot. They are shrunk and kept only in this browser, never uploaded. Buyers swipe through them on the lot page and tap one to see it larger. Clearing your browser data, or using Reset demo, removes them.</p></section>
      <section class="panel"><h2>The forecast</h2><p>While you set prices, the forecast tries your plan against a crowd of sample buyers, each with their own top price, hundreds of times. It shows a typical result and a range: units sold, final price, profit, and the chance of selling out. It also shows how long to run the lot and what happens if you move the start price or the floor by 10%. It is a model with sample buyers, <strong>not a prediction</strong>. Real demand will differ. The Forecast page does the same for a lot you have already listed.</p></section>
      <section class="panel"><h2>The demo world</h2><p>The demo comes with about 30 sample shops and 80 sample buyers, with invented names; any match with a real business is a coincidence. Their lots sit next to the classic ones. Each buyer is one of four kinds: a bargain hunter, a stock-up buyer, an impulse buyer, or a group bidder. They behave differently, so lots fill in different ways. Prices are estimates for the demo, not real market prices.</p></section>
      <section class="panel"><h2>The Test Lab</h2><p>Open <a href="#/lab">Test Lab</a> from the More menu. Load a ready-made scenario in one tap, play as any seller or buyer, add more buyers, make your own test store, and move the clock forward an hour, a day, or a whole week. The clock is simulated. In a real store a server would run it around the clock. Reset demo, or load the classic demo, puts everything back.</p></section>
      <section class="panel"><h2>Autopilot</h2><p>Autopilot is a store that sells by itself. When a lot ends it lists more of the same product from your stock, using simple rules you set: how long a lot runs, how many units, how high to start, and how low to go. It never prices below your floor or your cost plus your minimum margin, never lists more than you have, and never opens more lots than you allow. It lowers its start price after two weak lots and raises it after a quick sell-out. By default it asks you to approve each batch. You can stop it at any time. You see what it did in the <a href="#/dashboard">Dashboard</a>.</p></section>
      <section class="panel"><h2>The seller dashboard</h2><p>Units sold, how much of each lot sold, revenue, profit after fees, the average price compared with your start and floor, units recovered at last call, how long it takes to sell out, and a chart of revenue by day. Only the seller sees it.</p></section>
      <section class="panel"><h2>What a seller sets</h2><p>How many units, how they are packed, the high price, the lowest price they will take, and the steps in between. Also when it starts, how long it runs, who may buy, where it ships, the shipping choices, the warranty, and an optional thank-you for the first bidder if the lot sells out at the lowest price. Last call is on or off, with how long it stays open and an optional limit on units. The seller’s own cost is private. There is no fee to list.</p></section>
      <section class="panel"><h2>What a buyer does</h2><p>Look through the catalogue. Check the lowest price before you bid. Enter a quantity and the most you will pay. Shipping and insurance are shown first, then added to the final price. You can also list what you want. Sellers see how many people asked, and you can be told when a match is listed.</p></section>
      <section class="panel"><h2>Why both sides use it</h2><p>Buyers pool their orders and are not afraid of overpaying: the price only goes down, and never above the max they set. Sellers move a group of units at once, choose who they sell to, and can check the profit before they publish.</p><p><button type="button" class="btn" data-action="tour-start">Take the tour</button></p></section>
    </div>`;
}

function unique(key) {
  return [...new Set(state.listings.map((listing) => listing[key]))].sort((a, b) => a.localeCompare(b));
}
function selectOptions(values, current, anyLabel) {
  return [`<option value="">${esc(anyLabel)}</option>`].concat(values.map((value) => `<option value="${esc(value)}"${value === current ? " selected" : ""}>${esc(value)}</option>`)).join("");
}
function filtered() {
  const q = ui.q.trim().toLowerCase();
  return state.listings.filter((listing) => {
    const seller = userById(listing.sellerId);
    const phase = phaseOf(listing);
    if (ui.manufacturer && listing.manufacturer !== ui.manufacturer) return false;
    if (ui.brand && listing.brand !== ui.brand) return false;
    if (ui.model && listing.model !== ui.model) return false;
    if (ui.sellerType && seller?.sellerType !== ui.sellerType) return false;
    if (ui.status && phase !== ui.status) return false;
    if (!q) return true;
    return [listing.title, listing.brand, listing.manufacturer, listing.model, listing.sku, listing.description, seller?.company].join(" ").toLowerCase().includes(q);
  }).sort((a, b) => {
    const diff = rank(a) - rank(b);
    if (diff) return diff;
    if (a.example !== b.example) return a.example ? -1 : 1;
    return a.start - b.start;
  });
}
function rank(listing) {
  const phase = phaseOf(listing);
  return (phase === "live" || phase === "closeout" ? 0 : phase === "upcoming" ? 1 : 2) * 2 + (listing.audienceId === "wh-retail" ? 0 : 1);
}
function catalogueHint() {
  const rows = filtered();
  const filtersOn = Boolean(ui.q.trim() || ui.manufacturer || ui.brand || ui.model || ui.sellerType || ui.status);
  if (!rows.length) return "No lots match these filters.";
  const wholesale = rows.filter((listing) => listing.audienceId === "wh-retail").length;
  if (!filtersOn) return `${state.listings.length} lots, ${wholesale} of them wholesale to shops.`;
  return `${rows.length} ${rows.length === 1 ? "lot matches" : "lots match"} these filters, ${wholesale} wholesale to shops.`;
}
function catalogueResults() {
  const rows = filtered();
  if (!rows.length) {
    return `<div class="empty" data-tour="catalogue"><p>No lots match. Clear the search and filters, or <a href="#/listing/lot-example">open the shop-towel lot</a> and press Play the price clock.</p><button type="button" class="btn" data-action="filters-clear">Clear filters</button></div>`;
  }
  const shown = rows.slice(0, ui.shown);
  const more = rows.length - shown.length;
  return `<div class="grid">${shown.map((listing, index) => card(listing, index === 0)).join("")}</div>${more > 0 ? `<p class="more-row"><button type="button" class="btn" data-action="more-lots">Show ${Math.min(24, more)} more (${more} left)</button></p>` : ""}`;
}
function catalogue() {
  const filtersOn = Boolean(ui.manufacturer || ui.brand || ui.model || ui.sellerType);
  return `${pageHead("Catalogue")}
    <p class="screen-hint" id="screen-hint">${esc(catalogueHint())}</p>
    <div class="finder">
      <div class="grow"><label class="visually-hidden" for="filter-q">Search</label><input id="filter-q" data-filter="q" value="${esc(ui.q)}" placeholder="Search" /></div>
      <label class="visually-hidden" for="filter-status">Status</label>
      <select id="filter-status" data-filter="status" aria-label="Status"><option value="">All</option>${[["live", "Live"], ["closeout", "Last call"], ["upcoming", "Upcoming"], ["closed", "Closed"]].map(([key, label]) => `<option value="${key}"${ui.status === key ? " selected" : ""}>${label}</option>`).join("")}</select>
      <button type="button" class="icon-btn" id="filter-toggle" data-action="filters-toggle" aria-expanded="${ui.filtersOpen ? "true" : "false"}" aria-controls="filter-extra" aria-label="Filter lots">${icon("filter")}${filtersOn ? `<span class="count">•</span>` : ""}</button>
    </div>
    <div id="filter-extra" class="filter-extra"${ui.filtersOpen ? "" : " hidden"}>
      ${fieldBlock({ id: "filter-manufacturer", label: "Manufacturer", hint: "The company that made the goods.", control: `<select id="filter-manufacturer" data-filter="manufacturer">${selectOptions(unique("manufacturer"), ui.manufacturer, "All")}</select>` })}
      ${fieldBlock({ id: "filter-brand", label: "Brand", hint: "The name printed on the goods.", control: `<select id="filter-brand" data-filter="brand">${selectOptions(unique("brand"), ui.brand, "All")}</select>` })}
      ${fieldBlock({ id: "filter-model", label: "Model", hint: "The model code.", control: `<select id="filter-model" data-filter="model">${selectOptions(unique("model"), ui.model, "All")}</select>` })}
      ${fieldBlock({ id: "filter-sellerType", label: "Seller type", hint: "Who is selling.", control: `<select id="filter-sellerType" data-filter="sellerType"><option value="">All</option>${Object.entries(SELLER_LABEL).map(([key, label]) => `<option value="${key}"${ui.sellerType === key ? " selected" : ""}>${label}</option>`).join("")}</select>` })}
      <div class="wide"><button type="button" class="btn" data-action="filters-clear">Clear filters</button></div>
    </div>
    <aside class="start-here" data-tour="start">
      <p><strong>Start here.</strong> Open the shop-towel lot and press Play the price clock. The price starts at $100 and steps down toward $70.</p>
      <div class="btn-row"><a class="btn primary" id="start-open" href="#/listing/lot-example">Open shop towels</a><a class="btn" href="#/how">How it works</a></div>
    </aside>
    <div id="catalogue-results">${catalogueResults()}</div>`;
}

function card(listing, first) {
  const seller = userById(listing.sellerId);
  const phase = phaseOf(listing);
  const book = bookOf(listing);
  const upcoming = nextStep(listing.schedule, book.units);
  const rating = averageStars(listing.sellerId);
  const left = listing.quantity - book.units;
  const shown = phase === "closed" || phase === "closeout" || phase === "live" ? book.clockPrice : listing.schedule[0].price;
  const facts = phase === "live"
    ? `<div><dt>Left</dt><dd>${left} of ${listing.quantity}</dd></div><div><dt>Time left</dt><dd><time data-clock data-phase="live" data-start="${listing.start}" data-end="${listing.end}">${esc(clockText("live", listing.start, listing.end))}</time></dd></div><div><dt>Now</dt><dd>${money(book.clockPrice)}</dd></div><div><dt>Next step</dt><dd>${upcoming ? `${money(upcoming.price)} at ${upcoming.qty}` : "Floor"}</dd></div>`
    : phase === "upcoming"
      ? `<div><dt>Opens</dt><dd>${esc(stamp(listing.start))}</dd></div><div><dt>Closes</dt><dd>${esc(stamp(listing.end))}</dd></div><div><dt>Quantity</dt><dd>${listing.quantity}</dd></div><div><dt>Start / floor</dt><dd>${money(listing.schedule[0].price)} / ${money(listing.floorPrice)}</dd></div>`
      : `<div><dt>Cleared</dt><dd>${money(book.clockPrice)}</dd></div><div><dt>Filled</dt><dd>${book.units} of ${listing.quantity}</dd></div><div><dt>Closed</dt><dd>${esc(stamp(listing.end))}</dd></div><div><dt>Floor</dt><dd>${money(listing.floorPrice)}</dd></div>`;
  return `<a class="card" href="#/listing/${esc(listing.id)}"${first ? ' data-tour="catalogue"' : ""}>
    ${picture(listing, "(min-width: 1100px) 360px, (min-width: 700px) 46vw, 100vw", first, "card-photo")}
    <div class="card-body">
      <div class="card-top"><p class="kicker">${esc(AUDIENCE_SHORT[listing.audienceId] || "")}</p><span class="pill ${phase}">${phase === "closeout" ? "last call" : phase}</span></div>
      <h2>${esc(listing.title)}</h2>
      ${phase === "closeout" ? `<p class="seller-line"><strong>Last call:</strong> anyone who bid can claim what is left at ${money(book.clockPrice)}</p>` : ""}
      <p class="model">${esc(listing.brand)} · ${esc(listing.model)}${listing.sku ? ` · SKU ${esc(listing.sku)}` : ""}</p>
      <p class="price">${money(shown)}</p>
      <p class="range-line">Start ${money(listing.schedule[0].price)} · floor ${money(listing.floorPrice)}${phase === "live" && upcoming ? `<span> · next ${money(upcoming.price)} in ${upcoming.unitsNeeded} more${upcoming.unitsNeeded === 1 ? "" : ""}</span>` : ""}</p>
      ${phase === "upcoming" ? "" : `<div class="meter card-meter" role="img" aria-label="${book.units} of ${listing.quantity} claimed"><span style="width:${Math.max(0, Math.min(100, (book.units / listing.quantity) * 100))}%"></span></div>`}
      <p class="seller-line">${esc(seller.company)} · ${esc(SELLER_LABEL[seller.sellerType])}${rating ? ` · <span class="stars" aria-label="${rating.toFixed(1)} stars">${stars(rating)}</span>` : ""}</p>
      <dl class="meta">${facts}</dl>
      ${phase === "live" && canSeePending(listing) && pendingUnits(listing, book) ? `<p class="seller-line">${countUnits(pendingUnits(listing, book))} waiting below the clock</p>` : ""}
    </div>
  </a>`;
}

/** The big clock: price now, the next price, units left at this price, and time left. */
function clockHero(listing, phase, book, call, upcoming, left, priceLabel, priceValue) {
  const claimed = book.units + (phase === "closed" ? call.awardedUnits : 0);
  const pctDone = Math.max(0, Math.min(100, (book.units / listing.quantity) * 100));
  const range = `Start ${money(listing.schedule[0].price)} · floor ${money(listing.floorPrice)}`;
  const time = phase === "live" ? `<time data-clock data-phase="live" data-start="${listing.start}" data-end="${listing.end}">${esc(clockText("live", listing.start, listing.end))}</time>`
    : phase === "upcoming" ? `<time data-clock data-phase="upcoming" data-start="${listing.start}" data-end="${listing.end}">${esc(clockText("upcoming", listing.start, listing.end))}</time>`
    : phase === "closeout" ? `<time data-clock data-phase="closeout" data-start="${listing.start}" data-end="${call.windowEnd}">${esc(clockText("closeout", listing.start, call.windowEnd))}</time>` : "Closed";
  const timeLabel = phase === "upcoming" ? "Opens in" : phase === "closeout" ? "Last call ends in" : "Time left";
  const tiles = phase === "live"
    ? `<div><span>Next price</span><b id="next-step">${upcoming ? money(upcoming.price) : "At the floor"}</b><small>${upcoming ? `when ${book.units + upcoming.unitsNeeded} are claimed` : "it cannot go lower"}</small></div>
      <div><span>Units left</span><b id="qty-left">${left}</b><small>of ${listing.quantity}${upcoming ? (upcoming.unitsNeeded > 1 ? `, ${upcoming.unitsNeeded - 1} more at this price` : ", the next unit drops it") : ""}</small></div>
      <div><span>${timeLabel}</span><b>${time}</b><small>${esc(stamp(listing.end))}</small></div>`
    : `<div><span>Claimed</span><b>${claimed}</b><small>of ${listing.quantity}</small></div>
      <div><span>Floor</span><b>${money(listing.floorPrice)}</b><small>lowest it goes</small></div>
      <div><span>${timeLabel}</span><b>${time}</b><small>${phase === "closed" ? (book.soldOut ? "sold out" : "time expired") : ""}</small></div>`;
  return `<section class="clock-hero ${phase}" data-tour="clock" aria-label="Price clock">
    <div class="ch-top"><span class="pill ${phase}">${phase === "live" ? "Live" : phase === "upcoming" ? "Upcoming" : phase === "closeout" ? "Last call" : "Closed"}</span><span class="ch-range">${range}</span></div>
    <p class="kicker">${priceLabel}</p>
    <p class="now-price" id="clock-price">${money(priceValue)}</p>
    <div class="ch-tiles">${tiles}</div>
    <div class="stock-row"><b>${claimed} of ${listing.quantity} claimed</b><span>${phase === "live" ? `${left} left` : phase === "closeout" ? "last call open" : phase === "upcoming" ? "not open yet" : "finished"}</span></div>
    <div class="meter" role="img" aria-label="${book.units} of ${listing.quantity} claimed"><span style="width:${pctDone}%"></span></div>
  </section>`;
}

function listingView(id) {
  const listing = findListing(id);
  if (!listing) {
    return `${pageHead("Lot not found")}<p class="screen-hint">This link is not in the sample catalogue.</p><p class="empty">Start here: <a href="#/listing/lot-example">open the shop-towel lot</a>.</p>`;
  }
  const seller = userById(listing.sellerId);
  const audience = audienceById(listing.audienceId);
  const phase = phaseOf(listing);
  const book = bookOf(listing);
  const bands = priceBands(listing.schedule, listing.quantity);
  const probe = Math.max(book.units, 1);
  const upcoming = nextStep(listing.schedule, book.units);
  const rating = averageStars(listing.sellerId);
  const comments = state.ratings.filter((row) => row.toUserId === listing.sellerId && row.listingId === listing.id);
  const left = listing.quantity - book.units;
  const bandHtml = bands.map((band) => {
    const on = probe >= band.from && probe <= band.to;
    return `<li class="band${on ? " on" : ""}"><span class="price">${money(band.price)}</span><span class="seller-line">${unitSpan(band.from, band.to)}</span></li>`;
  }).join("");
  const priceLabel = phase === "live" ? "Current price" : phase === "upcoming" ? "Opens at" : phase === "closeout" ? "Final price on offer" : "Clearing price";
  const call = lastCallOf(listing, nowMs(), book);
  const callSet = listing.lastCall && listing.lastCall.enabled ? listing.lastCall : null;
  const priceValue = phase === "upcoming" ? listing.schedule[0].price : book.clockPrice;
  return `<nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Catalogue</a><span aria-hidden="true">·</span><span>${esc(audience.label)}</span></nav>
    ${pageHead(listing.title)}
    <p class="screen-hint">${listing.example ? "This is the $100 to $70 example. Press Play the price clock." : "The big price is what a filled buyer would pay right now."}</p>
    <p class="lede">${esc(listing.manufacturer)} · ${listing.brand && listing.brand !== listing.manufacturer ? `${esc(listing.brand)} · ` : ""}<span class="model">${esc(listing.model)}</span> · ${esc(listing.packaging)}</p>
    ${clockHero(listing, phase, book, call, upcoming, left, priceLabel, priceValue)}
    ${listing.replay ? replayPanel(listing, book) : ""}
    ${picture(listing, "(min-width: 800px) 720px, 100vw", true, "listing-hero")}
    <div class="listing-layout">
      <section class="clock-card">
        <div class="card-top"><span class="pill ${phase}">${phase === "live" ? "Live" : phase === "upcoming" ? "Upcoming" : phase === "closeout" ? "Last call" : "Closed"}</span><span class="seller-line">${esc(seller.company)}</span></div>
        <dl class="meta">
          <div><dt>Start</dt><dd>${esc(stamp(listing.start))}</dd></div>
          <div><dt>End</dt><dd>${esc(stamp(listing.end))}</dd></div>
          <div><dt>Quantity</dt><dd>${listing.quantity} · ${esc(listing.packaging)}</dd></div>
          <div><dt>Start price</dt><dd>${money(listing.schedule[0].price)}</dd></div>
          <div><dt>Floor</dt><dd>${money(listing.floorPrice)}</dd></div>
          ${phase === "upcoming" ? `<div><dt>Opens in</dt><dd><time data-clock data-phase="upcoming" data-start="${listing.start}" data-end="${listing.end}">${esc(clockText("upcoming", listing.start, listing.end))}</time></dd></div>` : ""}
          ${phase === "closeout" ? `<div><dt>Filled</dt><dd>${book.units} of ${listing.quantity}</dd></div><div><dt>Last call</dt><dd><time data-clock data-phase="closeout" data-start="${listing.start}" data-end="${call.windowEnd}">${esc(clockText("closeout", listing.start, call.windowEnd))}</time></dd></div>` : ""}
          ${phase === "closed" ? `<div><dt>Filled</dt><dd>${book.units + call.awardedUnits} of ${listing.quantity}${call.awardedUnits ? ` (${call.awardedUnits} at last call)` : ""}</dd></div><div><dt>Reason</dt><dd>${book.soldOut ? "Sold out" : "Time expired"}</dd></div>` : ""}
        </dl>
        <ol class="bands">${bandHtml}</ol>
        <p id="clock-status" class="seller-line" aria-live="polite">${phase === "live" ? `${countUnits(book.units)} filled · ${canSeePending(listing) ? `${countUnits(pendingUnits(listing, book))} pending` : "Pending count hidden by the seller"}` : ""}</p>
        ${phase === "live" && callSet ? lastCallNote(listing) : ""}
        ${phase === "live" && showDemo(listing) ? demoBar(listing, book) : ""}
        ${shareRow(publicUrl(`#/listing/${listing.id}`), `${listing.brand} ${listing.model} — ${listing.title} on Reverse Auction Marketing`)}
      </section>
      <aside class="bid-card">${bidBox(listing, phase, book)}</aside>
      <section class="detail-card">
        <h2 class="section-title">Lot details</h2>
        <p class="measure">${esc(listing.description)}</p>
        <dl class="meta">
          <div><dt>Seller</dt><dd>${esc(seller.company)} · ${esc(SELLER_LABEL[seller.sellerType])}${rating ? ` · ${rating.toFixed(1)}` : ""}</dd></div>
          <div><dt>Audience</dt><dd>${esc(audience.label)}</dd></div>
          <div><dt>Ships to</dt><dd>${esc(geoText(listing.geo))}</dd></div>
          <div><dt>Warranty</dt><dd>${esc(listing.warranty)}</dd></div>
          <div><dt>Shipping</dt><dd>${listing.shipping.map((method) => `${esc(method.name)} ${money(method.cost)} (${esc(method.eta)})`).join("<br />")}</dd></div>
          <div><dt>Insurance</dt><dd>${pct(listing.insuranceRate)} of the goods, minimum ${money(listing.insuranceMin)}</dd></div>
          <div><dt>First bidder</dt><dd>${esc(bonusText(listing.bonus))}</dd></div>
          <div><dt>Last call</dt><dd>${esc(lastCallText(listing))}</dd></div>
          <div><dt>SKU</dt><dd>${esc(listing.sku || "—")}</dd></div>
          ${listing.extended ? `<div><dt>Extended warranty</dt><dd>${esc(listing.extended.label)} · ${money(listing.extended.perUnit)} / unit</dd></div>` : ""}
        </dl>
        ${isOwnListing(listing) ? `<p class="private">Your private unit cost is ${money(listing.unitCost)}. Buyers do not see this. <a href="#/calculator/${esc(listing.id)}">Open the profit calculator</a>.</p>` : ""}
        ${productInfo(listing)}
        ${listing.example ? exampleTable(listing, book, isOwnListing(listing)) : ""}
        <div>
          <h2 class="section-title">Bids</h2>
          <p class="field-hint">Every bid inside the price range stays open until the lot ends. Waiting bids are accepted on their own as the clock falls. Higher offers fill first; the same offer goes to whoever bid earlier.</p>
          ${bidHistory(listing, book, phase)}
        </div>
        ${isOwnListing(listing) ? lotStats(listing) : ""}
        ${comments.length ? `<h2 class="section-title">Comments</h2>${comments.map((row) => `<p class="comment"><span class="stars">${stars(row.stars)}</span> ${esc(userById(row.fromUserId)?.name || "Buyer")} — ${esc(row.comment)}</p>`).join("")}` : ""}
        ${phase === "closed" ? orderBlock(listing) : ""}
      </section>
    </div>`;
}

function exampleTable(listing, book, sellerView) {
  const rows = [];
  for (let units = 1; units <= listing.quantity; units += 1) {
    const price = priceAtQuantity(listing.schedule, units);
    rows.push(`<tr class="${book.units === units ? "on" : ""}"><td>${units}</td><td>${money(price)}</td><td>${money(price * units)}</td></tr>`);
  }
  return `<h2 class="section-title">Worked example</h2>
    <p>Ten units, drops at 2, 5, and 9. One price for every filled unit. A full clear at the $70 floor is $700.</p>
    ${sellerView ? `<p class="private">Your unit cost on this lot is $50. Ten units at $70 is a $200 yield before the platform fee — the figure from the concept sheet. Open the calculator for the fee and the 20% volume case.</p>` : ""}
    <table class="preview-table" id="example-table"><thead><tr><th>Units</th><th>Clearing price</th><th>Gross</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

/** Manufacturer details, like the section under a store listing. */
function productInfo(listing) {
  const d = detailsFor(listing);
  const link = safeLinkText(d);
  return `<section class="product-info" data-tour="details" aria-label="Product details">
    <h2 class="section-title">Product details</h2>
    <p class="seller-line">Brand <b>${esc(listing.brand || "—")}</b> · Model / part number <b>${esc(listing.model || "—")}</b>${listing.sku ? ` · SKU <b>${esc(listing.sku)}</b>` : ""}</p>
    ${d.bullets.length ? `<h3>About this item</h3><ul class="about-list">${d.bullets.map((row) => `<li>${esc(row)}</li>`).join("")}</ul>` : ""}
    ${d.specs.length ? `<h3>Specifications</h3><div class="table-wrap"><table class="spec-table"><tbody>${d.specs.map(([name, value]) => `<tr><th scope="row">${esc(name)}</th><td>${esc(value)}</td></tr>`).join("")}</tbody></table></div>` : ""}
    ${d.inBox.length ? `<h3>What is in the box</h3><ul class="about-list">${d.inBox.map((row) => `<li>${esc(row)}</li>`).join("")}</ul>` : ""}
    ${link}
    ${d.sample ? `<p class="field-hint">Sample details, made up for this demo.</p>` : ""}
  </section>`;
}

function safeLinkText(d) {
  if (!d.link) return "";
  if (d.sample) return `<p>Manufacturer page: <span class="link-text">${esc(d.link)}</span> <span class="field-hint">(a sample address, not a live site)</span></p>`;
  return `<p>Manufacturer page: <a href="${esc(d.link)}" target="_blank" rel="noopener noreferrer nofollow">${esc(d.link)}</a></p>`;
}

/** Seller view: how earlier lots of the same product sold, by price step. */
function lotStats(listing) {
  const key = listing.productId || listing.sku || listing.title;
  const group = salesByStep(state, listing.sellerId, nowMs()).find((row) => row.key === key);
  return `<section class="stats-lot" data-tour="stats"><h2 class="section-title">Your sales stats for this product</h2>${group ? statsCard(labHelpers(), group) : `<p class="empty">No finished lots of this product yet. When one closes, its sales by price step appear here.</p>`}</section>`;
}

/** The client's early-bid example, played one bid at a time on the earbuds lot. */
function replayPanel(listing, book) {
  const plan = replayPlan(listing);
  if (!plan.length) return "";
  const phase = phaseOf(listing);
  const sims = bidsFor(listing).filter((bid) => bid.simulated);
  const done = sims.length;
  const note = ui.replayNote && ui.replayNote[listing.id];
  const finished = done >= plan.length;
  const rows = plan.map((row, index) => {
    const state_ = index < done ? "done" : index === done ? "next" : "";
    return `<li class="${state_}"><b>${countUnits(row.quantity)}</b> at ${money(row.maxPrice)}<span>${row.kind === "floor" ? "the lowest price" : "the price for this many units"}${index < done ? " · added" : index === done ? " · next" : ""}</span></li>`;
  }).join("");
  return `<section class="replay-panel" data-tour="replay" aria-label="Early bids example">
    <h2 class="section-title">Watch early bids fill</h2>
    <p class="field-hint">Bids at the lowest price wait as Pending. When a bigger bid pulls the clock down, they are accepted on their own. Everyone pays the final clock price.</p>
    <ol class="replay-steps">${rows}</ol>
    <p class="replay-note" id="replay-note" aria-live="polite">${note ? esc(note) : "Press Add the next bid to start. These are sample shoppers, not you."}</p>
    <div class="btn-row">
      ${finished || phase === "closed" ? "" : `<button type="button" class="btn primary" data-action="replay-next" data-id="${esc(listing.id)}">Add the next bid</button>`}
      ${done ? `<button type="button" class="btn" data-action="replay-reset" data-id="${esc(listing.id)}">Start over</button>` : ""}
    </div>
  </section>`;
}

function replayNext(listing) {
  const plan = replayPlan(listing);
  const sims = bidsFor(listing).filter((bid) => bid.simulated);
  const step = plan[sims.length];
  if (reopenReplay(listing, state.bids, nowMs())) viewMemo = null;
  if (!step || phaseOf(listing) !== "live") return;
  const before = bookOfBids(listing, bidsFor(listing));
  const user = makeSimUser(listing);
  const bid = {
    id: `sim-bid-${state.simSerial}-${nowMs().toString(36)}`,
    listingId: listing.id, userId: user.id, quantity: step.quantity, maxPrice: step.maxPrice,
    time: nowMs() + sims.length, shippingMethodId: listing.shipping[0].id, extendedWarranty: false, simulated: true,
  };
  state.bids.push(bid);
  const after = bookOfBids(listing, bidsFor(listing));
  ui.replayNote = { ...(ui.replayNote || {}), [listing.id]: narrate({ listing, before, after, bid, number: sims.length + 1, total: plan.length }) };
  persist();
}

function replayReset(listing) {
  const ids = new Set(bidsFor(listing).filter((bid) => bid.simulated).map((bid) => bid.id));
  state.bids = state.bids.filter((bid) => !ids.has(bid.id));
  reopenReplay(listing, state.bids, nowMs(), true);
  viewMemo = null;
  ui.replayNote = { ...(ui.replayNote || {}), [listing.id]: "" };
  persist();
}

function showDemo(listing) {
  if (listing.replay) return false;
  if (phaseOf(listing) !== "live") return false;
  if (listing.example || ui.presenter) return true;
  return bidsFor(listing).some((bid) => bid.simulated);
}

function demoBar(listing, book) {
  const playing = ui.playing;
  const upcoming = nextStep(listing.schedule, book.units);
  const stepQty = listing.example || !upcoming ? 1 : Math.min(listing.quantity - book.units, Math.max(1, upcoming.unitsNeeded));
  const stopped = !playing && bidsFor(listing).some((bid) => bid.simulated);
  const line = `These bids are pretend shoppers, not you. Each step adds ${countUnits(stepQty)} so you can see the price fall.`;
  return `<div class="demo-bar">
    <p><strong>Watch a sample sale.</strong> ${line}</p>
    ${stopped ? `<p id="playback-note">Playback stopped. Press Play to continue from here.</p>` : ""}
    <div class="btn-row">
      ${playing ? `<button type="button" class="btn primary" id="play-toggle" data-action="sim-stop">Stop</button>` : `<button type="button" class="btn primary" id="play-toggle" data-action="sim-play" data-id="${esc(listing.id)}">Play the price clock</button>`}
      <button type="button" class="btn" data-action="sim-one" data-id="${esc(listing.id)}">Add a sample bid</button>
      <button type="button" class="btn" data-action="sim-floor" data-id="${esc(listing.id)}">Group bid at the floor</button>
      <button type="button" class="btn" data-action="sim-end" data-id="${esc(listing.id)}">Jump to close</button>
    </div>
  </div>`;
}

function bidDraft(listing) {
  if (!ui.bid[listing.id]) {
    ui.bid[listing.id] = { quantity: 1, maxPrice: bookOf(listing).clockPrice, shippingMethodId: listing.shipping[0].id, extendedWarranty: false };
  }
  return ui.bid[listing.id];
}

function bidProblems(listing, draft) {
  const problems = [];
  const quantity = Math.floor(Number(draft.quantity));
  const maxPrice = Number(draft.maxPrice);
  const start = listing.schedule[0].price;
  if (!(quantity >= 1)) problems.push("Enter at least 1 unit.");
  else if (Number(draft.quantity) !== quantity) problems.push("Enter a whole number of units, like 1 or 2.");
  else if (quantity > listing.quantity) problems.push(`This lot has only ${listing.quantity} units. Enter ${listing.quantity} or fewer.`);
  if (!Number.isFinite(maxPrice) || roundMoney(maxPrice) < listing.floorPrice || roundMoney(maxPrice) > start) {
    problems.push(`Your maximum has to sit between ${money(listing.floorPrice)} and ${money(start)}.`);
  }
  return problems;
}

function bidQuoteInner(listing, phase, book) {
  const draft = bidDraft(listing);
  const problems = bidProblems(listing, draft);
  const quantity = Math.max(0, Math.floor(Number(draft.quantity) || 0));
  const maxPrice = roundMoney(draft.maxPrice);
  const method = listing.shipping.find((row) => row.id === draft.shippingMethodId) || listing.shipping[0];
  const warranty = draft.extendedWarranty && listing.extended ? listing.extended.perUnit : 0;
  if (problems.length) {
    return `${problems.map((line) => `<p class="field-error" role="alert">${esc(line)}</p>`).join("")}
      <p>The most the goods can cost: ${money(0)}</p>
      <p>Shipping ${money(0)} · insurance ${money(0)}</p>
      <p><strong>Highest total ${money(0)}</strong></p>`;
  }
  const atMax = orderMoney({ unitPrice: maxPrice, quantity, shippingCost: method.cost, insuranceRate: listing.insuranceRate, insuranceMin: listing.insuranceMin, warrantyPerUnit: warranty });
  const atClock = orderMoney({ unitPrice: book.clockPrice, quantity, shippingCost: method.cost, insuranceRate: listing.insuranceRate, insuranceMin: listing.insuranceMin, warrantyPerUnit: warranty });
  const immediate = maxPrice + 0.001 >= book.clockPrice && maxPrice <= listing.schedule[0].price + 0.001;
  return `<p>${immediate ? `<span class="ok">Immediate bid.</span> Your maximum meets the current ${money(book.clockPrice)}.` : `<span class="pend">Pending bid.</span> It stays open and is accepted on its own when the clock falls to ${money(maxPrice)}.`}</p>
    <p>The most the goods can cost: ${money(atMax.gross)} at your maximum.</p>
    <p>Shipping ${money(atMax.shipping)} · insurance ${money(atMax.insurance)}${warranty ? ` · warranty ${money(atMax.warranty)}` : ""}</p>
    <p><strong>Highest total ${money(atMax.total)}</strong>${immediate ? ` · about ${money(atClock.total)} if it cleared right now` : ""}</p>
    <p class="seller-line">You pay the final clearing price, never more than your maximum, plus shipping and insurance. ${esc(bonusText(listing.bonus))}</p>`;
}

function lastCallText(listing) {
  const lc = listing.lastCall;
  if (!lc || !lc.enabled) return "Off. Units left at the close are not offered again.";
  const win = LAST_CALL_WINDOWS.find((row) => row.ms === lc.windowMs);
  const cap = Number(lc.maxUnits) >= 1 ? ` Up to ${lc.maxUnits} units.` : "";
  return `On. If units are left, everyone who bid can claim them at the final price for ${win ? win.label : "a set time"}.${cap}`;
}

function lastCallNote() {
  return `<p class="callout" data-tour="lastcall"><strong>Last call is on.</strong> Only buyers who bid on this lot are offered leftovers. If time runs out with units left, everyone who bid on this lot is offered what is left at the final price. It is a new, optional offer: they tap Claim and pick how many. Your bid itself never pays more than your maximum.</p>`;
}

/** One plain sentence for how many units are left, saying so when the seller's cap offers fewer. */
function leftoverLine(call) {
  const unsold = call.unsold || call.capacity;
  if (unsold > call.capacity) return `Time ran out with ${countUnits(unsold)} unsold. ${call.capacity} of the ${unsold} leftover units ${call.capacity === 1 ? "is" : "are"} offered (the seller's limit); ${unsold - call.capacity} go back to the seller.`;
  return `Time ran out with ${countUnits(call.capacity)} left.`;
}

function lastCallBox(listing, book) {
  const user = me();
  const call = lastCallOf(listing, nowMs(), book);
  const ends = `<time data-clock data-phase="closeout" data-start="${listing.start}" data-end="${call.windowEnd}">${esc(clockText("closeout", listing.start, call.windowEnd))}</time>`;
  const head = `<h2 class="section-title">Last call</h2>
    <p class="field-hint">${leftoverLine(call)} Only buyers who bid on this lot are offered leftovers. They can claim them at the final price, ${money(call.price)}, the same price filled buyers already pay. ${ends}.</p>`;
  const shortcut = `<p><button type="button" class="btn" data-action="lc-end" data-id="${esc(listing.id)}">Demo shortcut: end last call now</button></p>`;
  if (isOwnListing(listing)) {
    // Sample buyers answer on their own, so only the other bidders count as having answered.
    const people = call.offers.filter((row) => !userById(row.userId)?.simulated);
    const ids = new Set(people.map((row) => row.bidId));
    const answered = call.statuses.filter((row) => ids.has(row.bidId) && row.status !== "offered").length;
    const samples = call.offers.length - people.length;
    const who = `${call.offers.length === 1 ? "1 bidder was" : `${call.offers.length} bidders were`} offered the leftover units.${samples ? ` ${samples} of them ${samples === 1 ? "is a sample buyer who answers" : "are sample buyers who answer"} on their own.` : ""}`;
    const tally = people.length ? `${answered} of the ${samples ? "other " : ""}${people.length} ${answered === 1 && people.length === 1 ? "has" : "have"} answered.` : "No one else needs to answer.";
    return `${head}<p>${who} ${tally} ${countUnits(call.awardedUnits)} claimed so far at ${money(call.price)}.</p>
      <p class="private">Anything not claimed when last call ends goes back to your stock. The price never drops below your floor of ${money(listing.floorPrice)}.</p>${shortcut}`;
  }
  const offer = call.offers.find((row) => row.userId === user.id);
  if (!offer) return `${head}<p>Only buyers who bid on this lot are offered the leftover units. You did not bid, so there is nothing to do here.</p>${shortcut}`;
  const mine = call.statuses.find((row) => row.bidId === offer.bidId);
  const bid = state.bids.find((row) => row.id === offer.bidId);
  const method = listing.shipping.find((row) => row.id === bid.shippingMethodId) || listing.shipping[0];
  const money1 = (n) => orderMoney({ unitPrice: call.price, quantity: n, shippingCost: method.cost, insuranceRate: listing.insuranceRate, insuranceMin: listing.insuranceMin });
  const chosen = mine && mine.qtyClaimed > 0 ? mine.qtyClaimed : Math.min(offer.qtyOffered, Math.max(1, offer.wanted - offer.filled));
  const options = Array.from({ length: offer.qtyOffered }, (_, i) => i + 1).map((n) => `<option value="${n}"${n === chosen ? " selected" : ""}>${n}</option>`).join("");
  const picker = offer.qtyOffered > 1
    ? `<div class="field"><label for="lc-qty">How many? (1 to ${offer.qtyOffered})</label><select id="lc-qty">${options}</select></div>`
    : `<input type="hidden" id="lc-qty" value="1" />`;
  let state2 = "";
  if (mine && mine.status === "declined") state2 = `<p class="ok">You passed. Nothing is charged.</p>`;
  else if (mine && mine.qtyClaimed > 0) {
    const short = mine.qtyAwarded < mine.qtyClaimed
      ? ` As it stands you would get ${mine.qtyAwarded === 0 ? "none" : mine.qtyAwarded}, because buyers ahead of you in the bid order are claiming first.`
      : "";
    state2 = `<p class="ok">You asked for ${countUnits(mine.qtyClaimed)}.${short} It is settled when last call ends, or once everyone offered has answered. You can change your answer until then.</p>`;
  }
  const where = offer.filled
    ? `You already won ${countUnits(offer.filled)} of the ${countUnits(offer.wanted)} you bid for at ${money(call.price)}.`
    : `Your bid was ${countUnits(offer.wanted)} at up to ${money(offer.maxPrice)}, so you did not fill.`;
  const price = offer.aboveBid
    ? `The final price ${money(offer.price)} is ${money(offer.price - offer.maxPrice)} above your maximum of ${money(offer.maxPrice)}.`
    : `The final price ${money(offer.price)} is within your maximum of ${money(offer.maxPrice)}.`;
  return `${head}
    <div class="lastcall-card" data-tour="lastcall-claim">
      <p><strong>${where} ${countUnits(offer.qtyOffered)} ${offer.qtyOffered === 1 ? "is" : "are"} available to claim.</strong></p>
      <p class="callout"><strong>This is a new offer at a new price, and it is your choice.</strong> ${price} Your bid itself is unchanged and never pays more than your maximum. You pay the last-call price only for units you tap Claim on.</p>
      <p class="seller-line">1 unit: ${money(money1(1).total)} with shipping and insurance${offer.qtyOffered > 1 ? ` · all ${offer.qtyOffered}: ${money(money1(offer.qtyOffered).total)}` : ""}</p>
      ${state2}
      <div class="claim-bar">
        ${picker}
        <button type="button" class="btn primary" data-action="lc-claim" data-id="${esc(listing.id)}">${mine && mine.qtyClaimed > 0 ? "Update my claim" : `Claim · ${money(offer.price)} each`}</button>
      </div>
      <div class="btn-row"><button type="button" class="btn" data-action="lc-pass" data-id="${esc(listing.id)}">No thanks</button></div>
      <p class="seller-line">Claims are filled in the order of the original bids: highest maximum first, then earliest. If the units run out before your turn you may get fewer than you asked for, or none, and the page will say so.</p>
    </div>${shortcut}`;
}

function bidBox(listing, phase, book) {
  const user = me();
  if (phase === "upcoming") return `<h2 class="section-title">Bidding opens later</h2><p class="field-hint">You can read the lowest price now. Bids open when the start time arrives.</p><p>The lowest price is ${money(listing.floorPrice)}. Shipping is quoted once the lot is live.</p>`;
  if (phase === "closeout") return lastCallBox(listing, book);
  if (phase === "closed") {
    const call = lastCallOf(listing, nowMs(), book);
    const more = call.awardedUnits ? ` ${countUnits(call.awardedUnits)} more were claimed at last call, at the same price.` : "";
    const mineRow = call.applies ? call.statuses.find((row) => row.userId === me().id) : null;
    const mineLine = mineRow && mineRow.qtyClaimed > 0
      ? `<p class="ok">Last call: you asked for ${countUnits(mineRow.qtyClaimed)} and got ${mineRow.qtyAwarded === 0 ? "none" : countUnits(mineRow.qtyAwarded)}${mineRow.qtyAwarded < mineRow.qtyClaimed ? ", because the units ran out before your turn in the bid order" : ""}.</p>`
      : "";
    return `<h2 class="section-title">This lot has closed</h2><p class="field-hint">No more bids. Filled buyers all pay the final price.</p><p>${book.units ? `${countUnits(book.units)} sold at ${money(book.clockPrice)}.` : "No bids were filled."}${more} ${book.soldOut ? "It sold out." : "Time ran out."}</p>${mineLine}<p><a href="#/orders">See the orders</a></p>`;
  }
  if (user.role !== "buyer") {
    const who = suggestEntrant(listing);
    return `<h2 class="section-title">You are viewing as the seller</h2><p>Sellers do not bid on their own lot. Switch to ${esc(personLine(who))}. ${listing.replay ? "Or press Add the next bid in Watch early bids fill and watch the example play." : "Or press Play the price clock and watch sample bids move the price."}</p>`;
  }
  const audienceOk = buyerMayEnter(listing.audienceId, user.buyerType);
  const geoOk = buyerInGeo(listing.geo, user);
  if (!audienceOk || !geoOk) {
    const who = suggestEntrant(listing);
    const why = !audienceOk
      ? `This audience is ${audienceById(listing.audienceId).label}. A ${BUYER_LABEL[user.buyerType].toLowerCase()} can't enter it.`
      : `The seller limited this lot to ${geoText(listing.geo)}. Your profile is ${user.city}, ${user.region}, ${user.country}.`;
    return `<div class="blocked"><h2 class="section-title">You can't bid on this lot</h2><p>${esc(why)}</p><p>Switch to ${esc(personLine(who))}.</p>${who ? `<button type="button" class="btn primary" data-action="switch-user" data-user="${esc(who.id)}">Switch to ${esc(who.name)}</button>` : ""}</div>`;
  }
  const draft = bidDraft(listing);
  const problems = bidProblems(listing, draft);
  const immediate = !problems.length && roundMoney(draft.maxPrice) + 0.001 >= book.clockPrice;
  const existing = state.bids.find((row) => row.listingId === listing.id && row.userId === user.id);
  const label = problems.length ? (existing ? "Update bid" : "Place a bid") : existing ? "Update bid" : immediate ? "Place immediate bid" : "Place pending bid";
  return `<h2 class="section-title">${existing ? "Update your bid" : "Place a bid"}</h2>
    <p class="seller-line">${esc(user.company)} · ${esc(BUYER_LABEL[user.buyerType])} · ${esc(user.city)}, ${esc(user.region)}</p>
    <p class="bid-tip"><strong>Tip:</strong> bid at the clock price and your units are guaranteed. Bid lower and you may pay less, but other buyers can fill the lot first.</p>
    ${user.approved ? `<p class="ok">Approved buyer for this demo.</p>` : ""}
    <form data-form="bid" data-listing="${esc(listing.id)}" class="stack" autocomplete="off" novalidate>
      <div id="bid-fields" data-tour="bid">
        ${fieldBlock({ id: "bid-qty", label: "Quantity", hint: "How many units you want. At least 1.", control: `<input id="bid-qty" data-bid="${esc(listing.id)}" data-field="quantity" inputmode="numeric" type="number" min="1" step="1" value="${esc(draft.quantity)}" aria-describedby="bid-qty-hint" />` })}
        ${fieldBlock({ id: "bid-max", label: "Your maximum, per unit", hint: `Between ${money(listing.floorPrice)} and ${money(listing.schedule[0].price)}. A bid at the price now is taken immediately. A lower bid waits.`, control: `<input id="bid-max" data-bid="${esc(listing.id)}" data-field="maxPrice" inputmode="decimal" type="number" min="${listing.floorPrice}" max="${listing.schedule[0].price}" step="0.01" value="${esc(draft.maxPrice)}" aria-describedby="bid-max-hint" />` })}
      </div>
      ${fieldBlock({ id: "bid-ship", label: "Shipping", hint: "Added to the goods. Shown before you bid.", control: `<select id="bid-ship" data-bid="${esc(listing.id)}" data-field="shippingMethodId">${listing.shipping.map((method) => `<option value="${esc(method.id)}"${method.id === draft.shippingMethodId ? " selected" : ""}>${esc(method.name)} · ${money(method.cost)} · ${esc(method.eta)}</option>`).join("")}</select>` })}
      ${listing.extended ? `<label class="check" for="bid-warranty"><input id="bid-warranty" data-bid="${esc(listing.id)}" data-field="extendedWarranty" type="checkbox"${draft.extendedWarranty ? " checked" : ""} /><span>Add ${esc(listing.extended.label)} (${money(listing.extended.perUnit)} / unit)</span></label><p class="field-hint">Optional. Added only if you are filled.</p>` : ""}
      <div class="quote" id="bid-quote">${bidQuoteInner(listing, phase, book)}</div>
      <button class="btn primary" id="bid-submit" type="submit"${problems.length ? " disabled" : ""}>${label}</button>
    </form>`;
}

const STATUS_TEXT = {
  pending: "Pending",
  accepted: "Accepted",
  partial: "Partly accepted",
  "not-filled": "Not filled",
  offered: "last call offered",
  claimed: "last call claimed",
  declined: "last call declined",
  "last-call": "got units at last call",
};

function bidHistory(listing, book, phase) {
  const rows = settlement({ closed: phase === "closed", book, bids: bidsFor(listing), lastCall: lastCallOf(listing, nowMs(), book) });
  const visible = rows.filter((row) => {
    const bid = state.bids.find((item) => item.id === row.bidId);
    if (row.status === "pending" && !canSeePending(listing) && bid.userId !== me().id) return false;
    return true;
  });
  if (!visible.length) {
    const hidden = rows.some((row) => row.status === "pending") && !canSeePending(listing);
    return `<p class="empty" data-tour="pending">${hidden ? "The seller hid the waiting bids. Your own waiting bid still shows here." : ("No bids yet. If this lot is live, " + (listing.replay ? "press Add the next bid in Watch early bids fill" : "press Play the price clock") + ", or place a bid if you are viewing as a buyer.")}</p>`;
  }
  return `<ul class="bid-list">${visible.map((row, index) => {
    const bid = state.bids.find((item) => item.id === row.bidId);
    const buyer = userById(bid.userId);
    const showPrice = row.status !== "pending" || isOwnListing(listing) || bid.userId === me().id;
    const pendingMark = index === 0 || row.status === "pending" ? ' data-tour="pending"' : "";
    const useMark = row.status === "pending" && !visible.slice(0, index).some((item) => item.status === "pending");
    return `<li${useMark || (index === 0 && !visible.some((item) => item.status === "pending")) ? pendingMark : ""}><strong>${esc(buyer?.name || "Buyer")}</strong>${buyer?.company && buyer.company !== buyer.name ? ` · ${esc(buyer.company)}` : ""}<br />${countUnits(row.quantity || bid.quantity)} · <span class="bid-status ${esc(row.status)}">${esc(STATUS_TEXT[row.status] || row.status)}</span>${showPrice ? ` · max ${money(bid.maxPrice)}` : ""} · ${esc(stamp(bid.time))}${bid.simulated ? " · sample" : ""}<br /><span class="bid-why">${esc(bidReason(listing, row, bid, book, showPrice))}</span></li>`;
  }).join("")}</ul>`;
}

/** One plain line on why a bid is Pending, Accepted or Not filled. Never "rejected": the bid was inside the range. */
function bidReason(listing, row, bid, book, showPrice) {
  const clock = book.clockPrice;
  if (row.status === "accepted" || row.status === "partial") return `Accepted. It pays the clock price, ${money(clock)}${showPrice && bid.maxPrice > clock + 0.004 ? `, not the ${money(bid.maxPrice)} offered` : ""}.`;
  if (row.status === "pending") {
    const need = unitsUntilPrice(listing.schedule, bid.maxPrice, book.units);
    return `Waiting. It is accepted on its own when the clock falls to ${showPrice ? money(bid.maxPrice) : "its price"}${need ? `, which happens once ${book.units + need} of the ${listing.quantity} units are claimed` : ""}.`;
  }
  if (row.status === "not-filled") return `The lot ended before the clock fell to ${showPrice ? money(bid.maxPrice) : "this bid's price"}, so it was not filled. Nothing is charged.`;
  return "";
}

function orderBlock(listing) {
  const orders = ordersFor(listing);
  if (!orders.length) return `<h2 class="section-title">Orders</h2><p class="empty">Nothing was filled, so there is nothing to ship. Open a live lot, such as the shop towels, if you want to see a sale finish.</p>`;
  const mine = isOwnListing(listing) ? orders : orders.filter((order) => order.buyer.id === me().id);
  if (!mine.length) return "";
  return `<h2 class="section-title">${isOwnListing(listing) ? "Orders to ship" : "Your order"}</h2>${mine.map((order) => orderCard(listing, order)).join("")}`;
}

function orderCard(listing, order) {
  const seller = isOwnListing(listing);
  return `<article class="panel" style="margin-top:10px">
    <div class="spread"><strong>${esc(order.buyer.company)}</strong><span>${money(order.bill.total)}</span></div>
    ${order.lastCallQty ? `<p><span class="tag">Last call</span> ${order.lastCallQty === order.fill.quantity ? "All of these units were" : `${order.lastCallQty} of these units were`} claimed at last call, at the final price.${order.lastCallAsked > order.lastCallQty ? ` Asked for ${order.lastCallAsked}, got ${order.lastCallQty}: the units ran out before their turn in the bid order.` : ""}</p>` : ""}
    <p>${order.fill.quantity} × ${money(order.bill.gross / order.fill.quantity)} = ${money(order.bill.gross)}${order.reward ? ` · bonus −${money(order.reward.amountOff)}` : ""}</p>
    <p>Shipping ${esc(order.method.name)} ${money(order.bill.shipping)} · insurance ${money(order.bill.insurance)}${order.bill.warranty ? ` · warranty ${money(order.bill.warranty)}` : ""}</p>
    ${seller ? feeLine(order) : ""}
    <p class="seller-line">${esc(order.buyer.address1)}, ${esc(order.buyer.city)} ${esc(order.buyer.region)} ${esc(order.buyer.postal)}</p>
    ${order.reward ? `<p class="ok">${esc(order.reward.note)}</p>` : ""}
    ${seller ? `<p><a class="btn" href="#/label/${esc(listing.id)}/${esc(order.buyer.id)}">Mailing label</a></p>` : ""}
    ${ratingForm(listing, order)}
  </article>`;
}

function feeLine(order) {
  const sale = saleFee({ unitPrice: order.bill.gross / Math.max(1, order.fill.quantity), quantity: order.fill.quantity });
  return `<p class="fee-line">Platform fee (demo): ${money(sale.fee)} (${pct(sale.rate)} of ${money(sale.gross)}). ${order.reward ? `Less the ${money(order.reward.amountOff)} first-bidder bonus, you keep ${money(sale.net - order.reward.amountOff)}.` : `You keep ${money(sale.net)}.`} <a href="#/fees">How fees work</a></p>`;
}

function feesView() {
  const rows = feeTable();
  const seller = me().role === "seller";
  const a = saleFee({ unitPrice: 70, quantity: 10 });
  const b = saleFee({ unitPrice: 19.99, quantity: 3 });
  return `${pageHead("Fees")}
    <p class="screen-hint">A demo fee schedule, shown for discussion. The rates are not final.</p>
    <div class="guide">
      <section class="panel" data-tour="fees">
        <h2>What a seller pays</h2>
        <p>No fee to list and no sign-up fee. The platform takes a percent of the goods that sell, charged at the final clock price. Buyers pay no fee. The percent is higher when the unit price is small.</p>
        <div class="table-wrap"><table class="fee-table">
          <thead><tr><th scope="col">Unit price</th><th scope="col">Fee</th><th scope="col">Example: 10 units</th></tr></thead>
          <tbody>${rows.map((row) => `<tr><th scope="row">${esc(row.label)}</th><td>${pct(row.rate)}</td><td>${money(row.example.gross)} sold at ${money(row.example.unitPrice)}: fee ${money(row.example.fee)}, you keep ${money(row.example.net)}</td></tr>`).join("")}</tbody>
        </table></div>
      </section>
      <section class="panel">
        <h2>A sample calculation</h2>
        <p>${a.quantity} units sell at ${money(a.unitPrice)}. The goods come to ${money(a.gross)}. At ${pct(a.rate)} the fee is ${money(a.fee)}. The seller keeps ${money(a.net)} before their own costs.</p>
        <p>${b.quantity} units sell at ${money(b.unitPrice)}. The goods come to ${money(b.gross)}. At ${pct(b.rate)} the fee is ${money(b.fee)}. The seller keeps ${money(b.net)}.</p>
        <p class="field-hint">Shipping and insurance are paid by the buyer and are not part of the fee.</p>
      </section>
      <section class="panel">
        <h2>Where you see fees</h2>
        <p>On each sale in <a href="#/orders">Orders</a>, in the sales stats on the <a href="#/dashboard">dashboard</a>${seller ? `, and in the <a href="#/calculator">Forecast</a>` : ""}. Planning a lot? <a href="#/how">How it works</a>.</p>
      </section>
    </div>`;
}

function ratingForm(listing, order) {
  const user = me();
  const seller = userById(listing.sellerId);
  const pairs = [];
  if (user.id === order.buyer.id) pairs.push([seller, "Rate the seller"]);
  if (user.id === seller.id) pairs.push([order.buyer, "Rate the buyer"]);
  return pairs.map(([target, label]) => {
    const existing = state.ratings.find((row) => row.listingId === listing.id && row.fromUserId === user.id && row.toUserId === target.id);
    if (existing) return `<p class="comment">Your rating: <span class="stars">${stars(existing.stars)}</span> ${esc(existing.comment)}</p>`;
    return `<form data-form="rate" data-listing="${esc(listing.id)}" data-to="${esc(target.id)}" class="stack" style="margin-top:8px">
      ${fieldBlock({ id: `stars-${listing.id}-${target.id}`, label, hint: "1 is poor, 5 is excellent.", control: `<select id="stars-${listing.id}-${target.id}" name="stars">${[5, 4, 3, 2, 1].map((n) => `<option value="${n}">${n} star${n > 1 ? "s" : ""}</option>`).join("")}</select>` })}
      ${fieldBlock({ id: `comment-${listing.id}-${target.id}`, label: "Comment", hint: "A sentence the other person will see.", control: `<textarea id="comment-${listing.id}-${target.id}" name="comment" maxlength="280" placeholder="e.g. The cases arrived sealed."></textarea>` })}
      <button class="btn primary" type="submit">Save rating</button>
    </form>`;
  }).join("");
}

function blankSell() {
  const seller = me();
  const choices = audiencesForSeller(seller.sellerType);
  const startPrice = 100;
  const floorPrice = 70;
  const quantity = 10;
  const stepCount = 3;
  return {
    title: "", manufacturer: seller.sellerType === "manufacturer" ? seller.company : "", brand: "", model: "", packaging: "", description: "",
    quantity, startPrice, floorPrice, stepMode: "linear", stepCount,
    schedule: buildLinearSchedule({ startPrice, floorPrice, stepCount, quantity }),
    start: toLocalInput(nowMs() + 15 * 60 * 1000), hours: 24, audienceId: choices[0]?.id || "",
    countries: ["Canada"], regions: "", cities: "",
    shipping: [{ id: "ground", name: "Ground", cost: 12, eta: "4–7 days" }],
    insuranceRate: 2, insuranceMin: 1.5, warranty: "Manufacturer warranty, 1 year, on new sealed goods.",
    extendedLabel: "", extendedPerUnit: "", bonusType: "none", bonusAmount: 10, bonusPercent: 10,
    showPending: true, unitCost: "", productId: "", photos: [],
    lcEnabled: LAST_CALL_DEFAULTS.enabled, lcWindow: LAST_CALL_DEFAULTS.windowMs, lcMax: "", errors: [], step: 0,
  };
}

function toLocalInput(ms) {
  const date = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function ensureSell() {
  if (!ui.sell || ui.sell.sellerId !== me().id) ui.sell = { ...blankSell(), sellerId: me().id };
  if (ui.sell.step == null) ui.sell.step = 0;
  return ui.sell;
}
function currentSchedule(draft) {
  const quantity = Math.floor(Number(draft.quantity));
  if (draft.stepMode === "linear") {
    return buildLinearSchedule({ startPrice: Number(draft.startPrice), floorPrice: Number(draft.floorPrice), stepCount: Number(draft.stepCount), quantity });
  }
  const schedule = draft.schedule.map((row) => ({ qty: Math.floor(Number(row.qty)), price: roundMoney(row.price) }));
  if (schedule.length) {
    schedule[0] = { qty: 0, price: roundMoney(draft.startPrice) };
    schedule[schedule.length - 1] = { ...schedule[schedule.length - 1], price: roundMoney(draft.floorPrice) };
  }
  return schedule;
}
function goodsErrors(draft) {
  const errors = [];
  if (!String(draft.title).trim()) errors.push("Add a title.");
  const missing = [["brand", draft.brand], ["manufacturer", draft.manufacturer], ["model", draft.model], ["packaging", draft.packaging]].filter(([, value]) => !String(value ?? "").trim()).map(([name]) => name);
  if (missing.length) errors.push(`Add the ${missing.join(", ")} for this lot. ${NEEDS_RULE}`);
  if (!(Math.floor(Number(draft.quantity)) >= 1)) errors.push("Quantity has to be at least 1.");
  const product = productOf(draft.productId);
  if (product) {
    const left = ledgerFor(product).available;
    if (Math.floor(Number(draft.quantity)) > left) errors.push(`You have ${left} of ${product.sku} left to list. Lower the quantity, or add stock on the Products page.`);
  }
  return errors;
}
function priceErrors(draft) {
  const quantity = Math.floor(Number(draft.quantity));
  const errors = [...validateSchedule(currentSchedule(draft), { startPrice: Number(draft.startPrice), floorPrice: Number(draft.floorPrice), quantity })];
  if (!Number.isFinite(new Date(draft.start).getTime())) errors.push("Choose a start time.");
  const hours = Number(draft.hours);
  if (!(hours >= 0.5) || hours > 336) errors.push("Duration has to be between 30 minutes and 14 days.");
  return errors;
}
function buyerErrors(draft) {
  const errors = [];
  const audience = audienceById(draft.audienceId);
  if (!audience || audience.sellerType !== me().sellerType) errors.push("Choose an audience that matches your seller type.");
  if (!draft.shipping.length || draft.shipping.some((method) => !String(method.name).trim() || !(Number(method.cost) >= 0))) errors.push("Each shipping method needs a name and a cost.");
  if (!String(draft.warranty).trim()) errors.push("State the warranty.");
  if (draft.lcEnabled && String(draft.lcMax).trim() !== "" && !(Number.isInteger(Number(draft.lcMax)) && Number(draft.lcMax) >= 1)) errors.push("The last call limit has to be a whole number of units, 1 or more. Leave it blank for no limit.");
  return errors;
}
function costErrors(draft) {
  if (draft.unitCost === "" || !(Number(draft.unitCost) >= 0)) return ["Enter your private unit cost. Buyers never see it."];
  return [];
}
function errorsForStep(draft, step) {
  if (step === 0) return goodsErrors(draft);
  if (step === 1) return priceErrors(draft);
  if (step === 2) return buyerErrors(draft);
  return costErrors(draft);
}

function sellView() {
  if (me().role !== "seller") {
    return `${pageHead("Sell")}<p class="screen-hint">Only a seller can list a lot.</p><p class="empty">Switch to Morgan Hale. Morgan is the sample wholesaler. Elena lists as a manufacturer, Pat as a person, and Rene as a shop.</p>`;
  }
  const draft = ensureSell();
  const steps = ["Goods", "Price", "Buyers", "Cost"];
  return `${pageHead("List a lot")}
    <p class="screen-hint">Four short steps. There is no fee to list, and buyers never see your cost. <a href="#/fees">See the fees</a>.</p>
    <ol class="stepper">${steps.map((label, index) => `<li><button type="button" data-action="sell-goto" data-step="${index}"${draft.step === index ? ' aria-current="step"' : ""}>${index + 1} ${label}</button></li>`).join("")}</ol>
    ${draft.errors.length ? `<div class="errors" id="sell-errors">${draft.errors.map((error) => `<p>${esc(error)}</p>`).join("")}</div>` : ""}
    <form data-form="sell" id="sell-pane" class="stack" autocomplete="off" novalidate>${sellPane(draft)}</form>`;
}

function sellPane(draft) {
  const choices = audiencesForSeller(me().sellerType);
  if (draft.step === 0) {
    return `<p class="field-hint">What you are selling. Buyers see this on the card.</p>
      ${productPicker(draft)}
      <div class="form-grid" data-tour="sell">
        ${fieldBlock({ id: "sell-title", label: "Title", hint: "The name on the catalogue card.", control: `<input id="sell-title" data-sell="title" value="${esc(draft.title)}" placeholder="e.g. Shop towel cases" />` })}
        ${fieldBlock({ id: "sell-packaging", label: "Packaging", hint: "How one unit is packed.", control: `<input id="sell-packaging" data-sell="packaging" value="${esc(draft.packaging)}" placeholder="e.g. Case of 12 rolls" />` })}
        ${fieldBlock({ id: "sell-manufacturer", label: "Manufacturer", hint: "Who made it.", control: `<input id="sell-manufacturer" data-sell="manufacturer" value="${esc(draft.manufacturer)}" placeholder="e.g. Millhouse Paper" />` })}
        ${fieldBlock({ id: "sell-brand", label: "Brand", hint: "The brand on the package.", control: `<input id="sell-brand" data-sell="brand" value="${esc(draft.brand)}" placeholder="e.g. Millhouse" />` })}
        ${fieldBlock({ id: "sell-model", label: "Model", hint: "The model code.", control: `<input id="sell-model" data-sell="model" value="${esc(draft.model)}" placeholder="e.g. ST-12" />` })}
        ${fieldBlock({ id: "sell-quantity", label: "Quantity", hint: "How many units are for sale.", control: `<input id="sell-quantity" data-sell="quantity" type="number" min="1" step="1" value="${esc(draft.quantity)}" />` })}
        ${fieldBlock({ id: "sell-description", label: "Description", hint: "A sentence or two. Say if it is new and sealed.", wide: true, control: `<textarea id="sell-description" data-sell="description" placeholder="e.g. Bleached shop towels in sealed cases.">${esc(draft.description)}</textarea>` })}
        ${photoEditor(draft.photos, "sell", draft.productId ? "These start as the product's photos. Changes here only affect this lot." : "")}
      </div>
      <div class="btn-row"><button class="btn primary" type="button" data-action="sell-next">Continue</button></div>`;
  }
  if (draft.step === 1) {
    return `<p class="field-hint">The price starts high and steps down as units are claimed.</p>
      <div class="form-grid">
        ${fieldBlock({ id: "sell-start", label: "Start price", hint: "The high price, before any units are claimed.", control: `<input id="sell-start" data-sell="startPrice" type="number" min="0" step="0.01" value="${esc(draft.startPrice)}" />` })}
        ${fieldBlock({ id: "sell-floor", label: "Floor price", hint: "The lowest price you will take.", control: `<input id="sell-floor" data-sell="floorPrice" type="number" min="0" step="0.01" value="${esc(draft.floorPrice)}" />` })}
        <fieldset class="wide" style="border:0;padding:0;margin:0">
          <legend class="kicker">Price steps</legend>
          <p class="field-hint">Even steps, or your own quantities. Example: drop to $90 at 2 units, $80 at 5, and $70 at 9.</p>
          <label class="check"><input type="radio" name="stepMode" data-sell="stepMode" value="linear"${draft.stepMode === "linear" ? " checked" : ""} /> Even steps</label>
          <label class="check"><input type="radio" name="stepMode" data-sell="stepMode" value="custom"${draft.stepMode === "custom" ? " checked" : ""} /> My own quantity thresholds</label>
          <div id="step-extra">${draft.stepMode === "linear" ? fieldBlock({ id: "sell-steps", label: "Number of downward steps", hint: "How many times the price drops.", control: `<input id="sell-steps" data-sell="stepCount" type="number" min="1" max="12" step="1" value="${esc(draft.stepCount)}" />` }) : stepEditor(draft)}</div>
        </fieldset>
        <div class="wide" id="schedule-preview">${schedulePreview(draft)}</div>
        <div class="wide" data-tour="forecast">
          <h2 class="section-title">Forecast</h2>
          <p class="field-hint">What these prices and this run time might do, from sample buyers. It updates as you type.</p>
          ${fcControls(fcFromDraft(draft))}
          <div id="forecast-out" aria-live="polite">${forecastOut(fcFromDraft(draft), false)}</div>
        </div>
        ${fieldBlock({ id: "sell-start-time", label: "Start time", hint: "When bids can begin.", control: `<input id="sell-start-time" data-sell="start" type="datetime-local" value="${esc(draft.start)}" />` })}
        ${fieldBlock({ id: "sell-hours", label: "Duration in hours", hint: "How long the sale stays open. Example: 24 for one day.", control: `<input id="sell-hours" data-sell="hours" type="number" min="0.5" max="336" step="0.5" value="${esc(draft.hours)}" />` })}
      </div>
      <div class="btn-row"><button class="btn" type="button" data-action="sell-back">Back</button><button class="btn primary" type="button" data-action="sell-next">Continue</button></div>`;
  }
  if (draft.step === 2) {
    return `<p class="field-hint">Who may bid, and the shipping they will see before they bid.</p>
      <fieldset style="border:0;padding:0">
        <legend class="kicker">Who can buy</legend>
        <p class="field-hint">The choices depend on your seller type. Switch person in the header to see the others.</p>
        ${choices.map((choice) => `<label class="check"><input type="radio" name="audience" data-sell="audienceId" value="${esc(choice.id)}"${draft.audienceId === choice.id ? " checked" : ""} /> ${esc(choice.label)}</label>`).join("")}
      </fieldset>
      <fieldset style="border:0;padding:0" data-tour="lc-settings">
        <legend class="kicker">Last call</legend>
        <p class="field-hint">If time runs out with units left, everyone who bid on the lot is offered what is left at the final price. It is a new offer they can take or pass on, so nobody pays more than their maximum in the auction itself. Units nobody claims come back to you.</p>
        <label class="check"><input type="checkbox" data-sell="lcEnabled"${draft.lcEnabled ? " checked" : ""} /> Offer leftover units at last call</label>
        <p class="field-hint">Only buyers who bid on this lot are offered leftovers.</p>
        ${draft.lcEnabled ? `<div class="form-grid">
          ${fieldBlock({ id: "sell-lc-window", label: "How long last call stays open", hint: "Buyers can claim until then, or until everyone has answered.", control: `<select id="sell-lc-window" data-sell="lcWindow">${LAST_CALL_WINDOWS.map((row) => `<option value="${row.ms}"${Number(draft.lcWindow) === row.ms ? " selected" : ""}>${esc(row.label)}</option>`).join("")}</select>` })}
          ${fieldBlock({ id: "sell-lc-max", label: "Most units to offer", hint: "Optional. Leave blank to offer everything that is left.", control: `<input id="sell-lc-max" data-sell="lcMax" type="number" min="1" step="1" inputmode="numeric" value="${esc(draft.lcMax)}" placeholder="No limit" />` })}
        </div>` : `<p class="field-hint">Off. Units left at the close stay with you and are not offered again.</p>`}
      </fieldset>
      <fieldset style="border:0;padding:0">
        <legend class="kicker">Where it can ship</legend>
        <p class="field-hint">Leave both countries unchecked for no country limit.</p>
        ${["Canada", "United States"].map((country) => `<label class="check"><input type="checkbox" data-sell="country" value="${esc(country)}"${draft.countries.includes(country) ? " checked" : ""} /> ${esc(country)}</label>`).join("")}
        <div class="form-grid">
          ${fieldBlock({ id: "sell-regions", label: "Provinces or states", hint: "Optional. Separate with commas.", control: `<input id="sell-regions" data-sell="regions" value="${esc(draft.regions)}" placeholder="e.g. Alberta" />` })}
          ${fieldBlock({ id: "sell-cities", label: "Cities", hint: "Optional. Separate with commas.", control: `<input id="sell-cities" data-sell="cities" value="${esc(draft.cities)}" placeholder="e.g. Calgary" />` })}
        </div>
      </fieldset>
      <div class="stack" id="ship-list">
        <p class="kicker">Shipping methods</p>
        <p class="field-hint">At least one method. The buyer picks one before bidding.</p>
        ${draft.shipping.map((method, index) => `<div class="ship-row">
          ${fieldBlock({ id: `ship-${index}-name`, label: "Method", hint: "A name the buyer will recognize.", control: `<input id="ship-${index}-name" data-ship="${index}" data-ship-field="name" value="${esc(method.name)}" />` })}
          ${fieldBlock({ id: `ship-${index}-cost`, label: "Cost", hint: "What the buyer pays to ship.", control: `<input id="ship-${index}-cost" data-ship="${index}" data-ship-field="cost" type="number" min="0" step="0.01" value="${esc(method.cost)}" />` })}
          ${fieldBlock({ id: `ship-${index}-eta`, label: "Timing", hint: "How long delivery usually takes.", control: `<input id="ship-${index}-eta" data-ship="${index}" data-ship-field="eta" value="${esc(method.eta)}" />` })}
          <button type="button" class="btn" data-action="remove-ship" data-index="${index}"${draft.shipping.length === 1 ? " disabled" : ""}>Remove</button>
        </div>`).join("")}
        <button type="button" class="btn" data-action="add-ship">Add a method</button>
      </div>
      <div class="form-grid">
        ${fieldBlock({ id: "sell-insure", label: "Insurance percent", hint: "A percent of the goods, paid by the buyer.", control: `<input id="sell-insure" data-sell="insuranceRate" type="number" min="0" step="0.1" value="${esc(draft.insuranceRate)}" />` })}
        ${fieldBlock({ id: "sell-insure-min", label: "Insurance minimum", hint: "The least the buyer pays for insurance.", control: `<input id="sell-insure-min" data-sell="insuranceMin" type="number" min="0" step="0.01" value="${esc(draft.insuranceMin)}" />` })}
        ${fieldBlock({ id: "sell-warranty", label: "Warranty", hint: "The maker’s warranty, in plain words.", wide: true, control: `<textarea id="sell-warranty" data-sell="warranty">${esc(draft.warranty)}</textarea>` })}
        ${fieldBlock({ id: "sell-ext-name", label: "Optional extra warranty", hint: "Leave blank if you do not offer one.", control: `<input id="sell-ext-name" data-sell="extendedLabel" value="${esc(draft.extendedLabel)}" placeholder="e.g. Third-party 1-year extension" />` })}
        ${fieldBlock({ id: "sell-ext-price", label: "Extra warranty price per unit", hint: "Charged only if the buyer adds it.", control: `<input id="sell-ext-price" data-sell="extendedPerUnit" type="number" min="0" step="0.01" value="${esc(draft.extendedPerUnit)}" />` })}
      </div>
      <div class="btn-row"><button class="btn" type="button" data-action="sell-back">Back</button><button class="btn primary" type="button" data-action="sell-next">Continue</button></div>`;
  }
  return `<p class="field-hint">Your cost stays private. It feeds the profit snapshot.</p>
    <div class="form-grid">
      ${fieldBlock({ id: "sell-bonus", label: "First-bidder bonus", hint: "Pays only if the lot sells out at the floor.", control: `<select id="sell-bonus" data-sell="bonusType"><option value="none"${draft.bonusType === "none" ? " selected" : ""}>None</option><option value="free-unit"${draft.bonusType === "free-unit" ? " selected" : ""}>First unit free if it sells out at the floor</option><option value="amount"${draft.bonusType === "amount" ? " selected" : ""}>Fixed amount off</option><option value="percent"${draft.bonusType === "percent" ? " selected" : ""}>Extra percent off</option></select>` })}
      ${draft.bonusType === "amount" ? fieldBlock({ id: "sell-bonus-amt", label: "Bonus amount", hint: "Dollars off the first bidder’s goods.", control: `<input id="sell-bonus-amt" data-sell="bonusAmount" type="number" min="0" step="0.01" value="${esc(draft.bonusAmount)}" />` }) : ""}
      ${draft.bonusType === "percent" ? fieldBlock({ id: "sell-bonus-pct", label: "Bonus percent", hint: "Extra percent off the first bidder’s goods.", control: `<input id="sell-bonus-pct" data-sell="bonusPercent" type="number" min="0" step="1" value="${esc(draft.bonusPercent)}" />` }) : ""}
      <div class="field wide"><label class="check" for="sell-pending"><input id="sell-pending" data-sell="showPending" type="checkbox"${draft.showPending ? " checked" : ""} /><span>Show buyers how many units are waiting</span></label><p class="field-hint">You always see the count. Buyers see it only if this is on.</p></div>
      ${fieldBlock({ id: "sell-cost", label: "Private unit cost", hint: "Only you see this. Buyers never do.", control: `<input id="sell-cost" data-sell="unitCost" type="number" min="0" step="0.01" value="${esc(draft.unitCost)}" placeholder="e.g. 50" />` })}
    </div>
    <div data-tour="forecast-profit">
      ${fcControls(fcFromDraft(draft))}
      <div id="forecast-out" aria-live="polite">${forecastOut(fcFromDraft(draft), true)}</div>
    </div>
    <div class="btn-row"><button class="btn" type="button" data-action="sell-back">Back</button><button class="btn primary" type="submit">Publish listing</button></div>`;
}

function stepEditor(draft) {
  return `<div class="stack"><p class="field-hint">The first row is the start price, at zero units. The last row is the floor.</p>${draft.schedule.map((row, index) => `<div class="step-row">
      ${fieldBlock({ id: `step-${index}-qty`, label: index === 0 ? "Starting quantity" : "At quantity", hint: index === 0 ? "Stays at 0." : "Units claimed before this price applies.", control: `<input id="step-${index}-qty" data-step="${index}" data-step-field="qty" type="number" min="0" step="1" value="${esc(row.qty)}"${index === 0 ? " disabled" : ""} />` })}
      ${fieldBlock({ id: `step-${index}-price`, label: "Price", hint: "Lower than the row above.", control: `<input id="step-${index}-price" data-step="${index}" data-step-field="price" type="number" min="0" step="0.01" value="${esc(row.price)}" />` })}
      ${index > 0 && index < draft.schedule.length - 1 ? `<button type="button" class="btn" data-action="remove-step" data-index="${index}">Remove</button>` : `<span></span>`}
    </div>`).join("")}
    <button type="button" class="btn" data-action="add-step">Add a threshold</button></div>`;
}

function schedulePreview(draft) {
  const quantity = Math.floor(Number(draft.quantity)) || 0;
  const schedule = currentSchedule(draft);
  const errors = validateSchedule(schedule, { startPrice: Number(draft.startPrice), floorPrice: Number(draft.floorPrice), quantity });
  if (errors.length || quantity < 1) return `<p class="warn">${esc(errors[0] || "Set a quantity and a price range to preview the clock.")}</p>`;
  const bands = priceBands(schedule, quantity);
  return `<table class="preview-table"><thead><tr><th>Units filled</th><th>Clock price</th></tr></thead><tbody>${bands.map((band) => `<tr><td>${unitSpan(band.from, band.to)}</td><td>${money(band.price)}</td></tr>`).join("")}</tbody></table>`;
}

function syncLinear(draft) {
  const start = Number(draft.startPrice);
  const floor = Number(draft.floorPrice);
  const quantity = Math.floor(Number(draft.quantity));
  const stepCount = Math.max(1, Math.floor(Number(draft.stepCount) || 1));
  draft.stepCount = stepCount;
  if (start > floor && quantity >= 1) draft.schedule = buildLinearSchedule({ startPrice: start, floorPrice: floor, stepCount, quantity });
}

function nextSku() {
  state.skuSerial = (state.skuSerial || state.listings.length) + 1;
  return skuFor(state.skuSerial);
}

function publish() {
  const draft = ensureSell();
  const quantity = Math.floor(Number(draft.quantity));
  const schedule = currentSchedule(draft);
  draft.schedule = schedule;
  const bundles = [goodsErrors(draft), priceErrors(draft), buyerErrors(draft), costErrors(draft)];
  const first = bundles.findIndex((rows) => rows.length);
  const errors = bundles.flat();
  draft.errors = errors;
  if (errors.length) {
    if (first >= 0) draft.step = first;
    render({ keepScroll: true });
    document.getElementById("sell-errors")?.scrollIntoView({ block: "center" });
    return;
  }
  let bonus = { type: "none" };
  if (draft.bonusType === "free-unit") bonus = { type: "free-unit" };
  if (draft.bonusType === "amount") bonus = { type: "amount", amount: roundMoney(draft.bonusAmount) };
  if (draft.bonusType === "percent") bonus = { type: "percent", percent: Number(draft.bonusPercent) || 0 };
  const startMs = new Date(draft.start).getTime();
  const listing = {
    id: `lot-${nowMs().toString(36)}`,
    sellerId: me().id,
    title: draft.title.trim(),
    manufacturer: draft.manufacturer.trim(),
    brand: draft.brand.trim(),
    model: draft.model.trim(),
    packaging: draft.packaging.trim(),
    description: draft.description.trim() || draft.title.trim(),
    ...(draft.details ? { details: draft.details } : {}),
    quantity,
    floorPrice: roundMoney(draft.floorPrice),
    schedule,
    stepMode: draft.stepMode,
    start: startMs,
    end: startMs + Number(draft.hours) * 60 * 60 * 1000,
    audienceId: draft.audienceId,
    unitCost: roundMoney(draft.unitCost),
    geo: { countries: [...draft.countries], regions: splitList(draft.regions), cities: splitList(draft.cities) },
    shipping: draft.shipping.map((method) => ({ id: method.id || `ship-${nowMs().toString(36)}`, name: String(method.name).trim(), cost: roundMoney(method.cost), eta: String(method.eta).trim() || "See seller" })),
    insuranceRate: Math.max(0, Number(draft.insuranceRate) || 0) / 100,
    insuranceMin: roundMoney(draft.insuranceMin),
    warranty: draft.warranty.trim(),
    extended: draft.extendedLabel.trim() && Number(draft.extendedPerUnit) > 0 ? { label: draft.extendedLabel.trim(), perUnit: roundMoney(draft.extendedPerUnit) } : null,
    bonus,
    showPending: !!draft.showPending,
    sku: productOf(draft.productId) ? productOf(draft.productId).sku : nextSku(),
    ...(productOf(draft.productId) ? { productId: draft.productId } : {}),
    photos: [...(draft.photos || [])],
    lastCall: { enabled: !!draft.lcEnabled, windowMs: Number(draft.lcWindow) || LAST_CALL_DEFAULTS.windowMs, maxUnits: Number(draft.lcMax) >= 1 ? Math.floor(Number(draft.lcMax)) : null },
  };
  state.listings.unshift(listing);
  const beforeNotes = state.notifications.length;
  notifyMatches(listing);
  const noted = state.notifications.length - beforeNotes;
  ui.sell = null;
  persist();
  location.hash = `#/listing/${listing.id}`;
  toast(noted ? "Listing published. Matching wishes just got an alert." : "Listing published.");
}

function splitList(value) {
  return String(value || "").split(",").map((part) => part.trim()).filter(Boolean);
}

function listingColumn(listing, tweak = {}) {
  const start0 = listing.schedule[0].price;
  const floor0 = listing.floorPrice;
  let start = roundMoney(start0 * (tweak.startMul || 1));
  let floor = roundMoney(floor0 + (tweak.floorLift || 0) * (start0 - floor0));
  if (!(floor < start)) floor = roundMoney(start - 0.01);
  const stepCount = Math.max(1, listing.schedule.length - 1);
  const schedule = tweak.keep ? listing.schedule.map((row) => ({ ...row })) : buildLinearSchedule({ startPrice: start, floorPrice: floor, stepCount, quantity: listing.quantity });
  if (tweak.keep) { start = schedule[0].price; floor = schedule[schedule.length - 1].price; }
  const durationDays = Math.max(0.5, (listing.end - listing.start) / 86400000);
  return {
    name: tweak.name, blurb: tweak.blurb || "", startPrice: start, floorPrice: floor, stepCount, quantity: listing.quantity,
    unitCost: listing.unitCost, expectedUnits: Math.max(0, Math.round(listing.quantity * (tweak.fill ?? 1))),
    expectedDays: tweak.days != null ? tweak.days : (listing.example ? 1 : Math.round(durationDays * 10) / 10),
    schedule, unsold: false,
  };
}

function makeCalc(listingId, source) {
  const listing = findListing(listingId);
  const columns = source === "addendum"
    ? ADDENDUM_STRATEGIES.map((strategy) => ({
      name: strategy.name, blurb: strategy.blurb, startPrice: strategy.schedule[0].price,
      floorPrice: strategy.schedule[strategy.schedule.length - 1].price, stepCount: strategy.schedule.length - 1,
      quantity: strategy.quantity, unitCost: strategy.unitCost, expectedUnits: strategy.expectedUnits,
      expectedDays: strategy.expectedDays, schedule: strategy.schedule.map((row) => ({ ...row })), unsold: false,
    }))
    : [
      listingColumn(listing, { name: "This listing", keep: true, fill: 1, blurb: "The lot as you configured it, including your private cost." }),
      listingColumn(listing, { name: "Faster turnover", startMul: 0.94, fill: 0.9, days: listing.example ? 1 : undefined, blurb: "A lower start and a high fill, on even steps." }),
      listingColumn(listing, { name: "Higher floor", startMul: 1.06, floorLift: 0.45, fill: 0.5, days: listing.example ? 4 : undefined, blurb: "Wait for a higher price. Volume is thinner." }),
    ];
  return { listingId, source: source || "listing", annual: 8, columns, routeStamp: listingId };
}

function ensureCalc() {
  if (me().role !== "seller") return null;
  const mine = state.listings.filter((listing) => listing.sellerId === me().id);
  if (!mine.length) return null;
  const routePick = mine.some((listing) => listing.id === route.id) ? route.id : "";
  if (!ui.calc || !mine.some((listing) => listing.id === ui.calc.listingId)) ui.calc = makeCalc(routePick || (mine.find((listing) => listing.id === "lot-lastcall") || mine[0]).id);
  else if (routePick && ui.calc.routeStamp !== routePick) ui.calc = makeCalc(routePick);
  return ui.calc;
}

function rebuildColumn(column) {
  const start = Number(column.startPrice);
  const floor = Number(column.floorPrice);
  const quantity = Math.floor(Number(column.quantity));
  const stepCount = Math.max(1, Math.floor(Number(column.stepCount) || 1));
  column.stepCount = stepCount;
  column.quantity = quantity;
  if (start > floor && quantity >= 1) {
    column.schedule = buildLinearSchedule({ startPrice: start, floorPrice: floor, stepCount, quantity });
    column.startPrice = column.schedule[0].price;
    column.floorPrice = column.schedule[column.schedule.length - 1].price;
  }
}

function calculatorView() {
  if (me().role !== "seller") return `${pageHead("Profit calculator")}<p class="screen-hint">Only the seller of a lot can open this.</p><p class="empty">Switch to Morgan Hale, then open the shop-towel calculator.</p>`;
  const calc = ensureCalc();
  if (!calc) return `${pageHead("Profit calculator")}<p class="screen-hint">The calculator needs a lot you listed.</p><p class="empty">No lot yet. <a href="#/sell">List one</a>, or switch to Morgan Hale.</p>`;
  const mine = state.listings.filter((listing) => listing.sellerId === me().id);
  const fcCtx = fcFromLot(findListing(calc.listingId));
  return `${pageHead("Forecast and profit")}
    <p class="screen-hint">First the forecast: what to expect and how long to run. Under it, set up your own comparisons by hand. Sample figures, not a promise.</p>
    <div class="calc-head">
      ${fieldBlock({ id: "calc-listing", label: "Lot", hint: "One of your listings.", control: `<select id="calc-listing">${mine.map((listing) => `<option value="${esc(listing.id)}"${listing.id === calc.listingId ? " selected" : ""}>${esc(listing.title)}</option>`).join("")}</select>` })}
      ${fieldBlock({ id: "calc-annual", label: "If this money earned something else, % per year", hint: "What this money could earn somewhere else, as a yearly percent.", control: `<input id="calc-annual" data-calc-global="annual" type="number" min="0" step="0.5" value="${esc(calc.annual)}" />` })}
      <div class="btn-row wide">
        <button type="button" class="btn" data-action="calc-listing">Compare two other setups</button>
        <button type="button" class="btn" data-action="calc-paper">Load the three sample strategies used in How it works</button>
      </div>
    </div>
    <section class="panel" data-tour="calc" style="margin-top:12px">
      <h2 class="section-title">Forecast for this lot</h2>
      <p class="field-hint">Sample buyers bid on your price steps hundreds of times. You see a typical result and a range. It tests your plan, not the bids already on the lot.</p>
      ${fcControls(fcCtx)}
      <div id="forecast-out" aria-live="polite">${forecastOut(fcCtx, false)}</div>
    </section>
    <h2 class="section-title" style="margin-top:16px">Compare setups by hand</h2>
    <div class="private" style="margin-top:12px">No listing fee and no registration fee. The sample fee is a percent of the goods only, higher on small unit prices: ${FEE_TIERS.map((tier) => `${esc(tier.label)} ${pct(tier.rate)}`).join(" · ")}. Shipping is charged to the buyer and is not in this profit.</div>
    <div class="calc-grid">${calc.columns.map((column, index) => calcCard(column, index, Number(calc.annual) || 0)).join("")}</div>`;
}

function calcResult(column, annual) {
  const quantity = Math.floor(Number(column.quantity)) || 0;
  const broken = !(Number(column.startPrice) > Number(column.floorPrice)) || quantity < 1;
  let body = `<p class="warn">Start price has to stay above the floor, and quantity has to be at least 1.</p>`;
  if (!broken) {
    const units = column.unsold ? 0 : Math.floor(Number(column.expectedUnits) || 0);
    const check = sensitivityCheck({ unitCost: Number(column.unitCost) || 0, schedule: column.schedule, quantity, expectedUnits: units, expectedDays: Number(column.expectedDays) || 0 });
    const base = check.base;
    const alt = (base.capitalTiedUp * (annual / 100)) / 365;
    const paper = ADDENDUM_STRATEGIES.find((strategy) => strategy.paperPerUnitPerDay === base.profitPerUnitPerDay);
    const concept = base.profitBeforeFees === 200 && base.clearingPrice === 70 && base.units === 10;
    body = `${column.blurb ? `<p class="seller-line">${esc(column.blurb)}</p>` : ""}
      <div class="stat"><span>Expected clearing price</span><b>${units ? money(base.clearingPrice) : "—"}</b></div>
      <div class="stat"><span>Expected units</span><b>${base.units} of ${quantity}</b></div>
      <div class="stat"><span>Profit before fees</span><b>${money(base.profitBeforeFees)}</b></div>
      <div class="stat"><span>Platform fee</span><b>${money(base.fees)} · ${pct(base.feeRate)}</b></div>
      <div class="stat"><span>Profit after fee</span><b>${money(base.profit)}</b></div>
      <div class="stat"><span>Profit per day</span><b>${money(base.profitPerDay)}</b></div>
      <div class="stat"><span>Per unit per day, before fees</span><b>${money(base.profitPerUnitPerDay)}</b></div>
      <div class="stat"><span>Capital tied up</span><b>${money(base.capitalTiedUp)}</b></div>
      <div class="stat"><span>Daily return on that capital</span><b>${(base.dailyReturn * 100).toFixed(2)}%</b></div>
      <div class="stat"><span>Alternative at ${annual}% a year</span><b>${money(alt)} / day</b></div>
      <p>${base.profitPerDay >= alt ? `This configuration earns ${money(base.profitPerDay - alt)} more per day than parking the capital at ${annual}%.` : `The alternative earns ${money(alt - base.profitPerDay)} more per day than this configuration.`}</p>
      ${concept ? `<p class="ok">This is the concept sheet's case: $50 cost, 10 units, $70 clear, $200 before fees in a day.</p>` : ""}
      ${paper ? `<p class="ok">Matches the discussion paper's ${money(paper.paperPerUnitPerDay)} per unit per day, before fees.</p>` : ""}
      <div class="sens">${column.unsold || units === 0 ? "Treated as unsold: profit is zero, and the capital is still tied up." : check.priceStepped ? `If volume is 20% lower (${countUnits(check.lower.units)}), the price steps to the next level, ${money(check.lower.clearingPrice)}. Profit per day becomes ${money(check.lower.profitPerDay)}.` : `If volume is 20% lower (${countUnits(check.lower.units)}), the clock stays ${money(check.lower.clearingPrice)}. Profit per day becomes ${money(check.lower.profitPerDay)}.`}
      </div>
      <p class="seller-line">${scheduleLine(column.schedule, quantity)}</p>`;
  }
  return body;
}

function calcCard(column, index, annual) {
  return `<article class="calc-card panel">
    ${fieldBlock({ id: `calc-${index}-name`, label: "Configuration", hint: "A name for this column.", control: `<input id="calc-${index}-name" data-calc="${index}" data-field="name" value="${esc(column.name)}" />` })}
    <div class="form-grid">
      ${fieldBlock({ id: `calc-${index}-start`, label: "Start", hint: "High price.", control: `<input id="calc-${index}-start" data-calc="${index}" data-field="startPrice" type="number" step="0.01" value="${esc(column.startPrice)}" />` })}
      ${fieldBlock({ id: `calc-${index}-floor`, label: "Floor", hint: "Lowest price.", control: `<input id="calc-${index}-floor" data-calc="${index}" data-field="floorPrice" type="number" step="0.01" value="${esc(column.floorPrice)}" />` })}
      ${fieldBlock({ id: `calc-${index}-steps`, label: "Steps", hint: "How many drops.", control: `<input id="calc-${index}-steps" data-calc="${index}" data-field="stepCount" type="number" min="1" max="12" step="1" value="${esc(column.stepCount)}" />` })}
      ${fieldBlock({ id: `calc-${index}-qty`, label: "Quantity", hint: "Units in the lot.", control: `<input id="calc-${index}-qty" data-calc="${index}" data-field="quantity" type="number" min="1" step="1" value="${esc(column.quantity)}" />` })}
      ${fieldBlock({ id: `calc-${index}-cost`, label: "Unit cost", hint: "Private. Only you see it.", control: `<input id="calc-${index}-cost" data-calc="${index}" data-field="unitCost" type="number" min="0" step="0.01" value="${esc(column.unitCost)}" />` })}
      ${fieldBlock({ id: `calc-${index}-units`, label: "Expected units", hint: "How many you think will sell.", control: `<input id="calc-${index}-units" data-calc="${index}" data-field="expectedUnits" type="number" min="0" step="1" value="${esc(column.expectedUnits)}" />` })}
      ${fieldBlock({ id: `calc-${index}-days`, label: "Days", hint: "How long until it sells.", control: `<input id="calc-${index}-days" data-calc="${index}" data-field="expectedDays" type="number" min="0.25" step="0.25" value="${esc(column.expectedDays)}" />` })}
    </div>
    <label class="check" for="calc-${index}-unsold"><input id="calc-${index}-unsold" data-calc="${index}" data-field="unsold" type="checkbox"${column.unsold ? " checked" : ""} /><span>Assume it does not sell</span></label>
    <p class="field-hint">Turn this on if you want the “nothing sold” case.</p>
    <div id="calc-out-${index}" class="calc-out">${calcResult(column, annual)}</div>
  </article>`;
}

function scheduleLine(schedule, quantity) {
  try { return priceBands(schedule, quantity).map((band) => `${unitSpan(band.from, band.to)} @ ${money(band.price)}`).join(" · "); }
  catch (err) { return ""; }
}

function wishlistView() {
  const user = me();
  const groups = demandGroups();
  return `${pageHead("Wish list")}
    <p class="screen-hint">${user.role === "buyer" ? "Write what you want and how many. Sellers see the same count." : "Buyers and sellers see the same demand counts."}</p>
    ${user.role === "buyer" ? `<form id="wish-form" data-form="wish" data-tour="wishlist" class="form-grid panel" autocomplete="off" style="padding:14px;margin-bottom:16px">
      ${fieldBlock({ id: "wish-name", label: "Item", hint: "What you want to buy.", control: `<input id="wish-name" name="name" required placeholder="e.g. Nitrile exam gloves" />` })}
      ${fieldBlock({ id: "wish-qty", label: "Quantity", hint: "How many you would buy.", control: `<input id="wish-qty" name="quantity" type="number" min="1" step="1" value="1" required />` })}
      ${fieldBlock({ id: "wish-mfr", label: "Manufacturer", hint: "Optional.", control: `<input id="wish-mfr" name="manufacturer" />` })}
      ${fieldBlock({ id: "wish-brand", label: "Brand", hint: "Optional, but better for a match.", control: `<input id="wish-brand" name="brand" placeholder="e.g. MedPro" />` })}
      ${fieldBlock({ id: "wish-model", label: "Model", hint: "Optional model code.", control: `<input id="wish-model" name="model" placeholder="e.g. GL-200" />` })}
      <div class="field wide"><label class="check" for="wish-notify"><input id="wish-notify" name="notify" type="checkbox" checked /><span>Notify me when a match is listed</span></label><p class="field-hint">The alert shows under the bell for your sample person.</p></div>
      <div class="wide"><button class="btn primary" type="submit">Add to wish list</button></div>
    </form>` : `<p class="private">You are a seller, so this page is the demand board. Switch to a buyer, such as Jordan Blake, to add a wish.</p>`}
    <div class="orders">${groups.length ? groups.map((group, index) => {
      const match = state.listings.find((listing) => phaseOf(listing) !== "closed" && group.wishes.some((wish) => wishMatches(listing, wish)));
      const shareTarget = match ? publicUrl(`#/listing/${match.id}`) : publicUrl("#/");
      const text = match ? `${match.title} on Reverse Auction Marketing` : `Looking for ${group.units} × ${group.sample.name} on Reverse Auction Marketing`;
      return `<article class="panel"${user.role !== "buyer" && index === 0 ? ' data-tour="wishlist"' : ""}>
        <div class="spread"><h2 class="section-title">${esc(group.sample.brand || group.sample.name)} ${esc(group.sample.model || "")}</h2><strong>${group.wishes.length === 1 ? "1 buyer" : `${group.wishes.length} buyers`} · ${countUnits(group.units)}</strong></div>
        <p>${esc(group.sample.name)}</p>
        <ul class="bid-list">${group.wishes.map((wish) => `<li>${esc(userById(wish.userId)?.company || "Buyer")} · ${countUnits(wish.quantity)}${wish.userId === user.id ? ` <button type="button" class="btn" data-action="remove-wish" data-id="${esc(wish.id)}">Remove</button>` : ""}</li>`).join("")}</ul>
        ${match ? `<p class="ok"><a href="#/listing/${esc(match.id)}">Open the matching lot</a></p>` : `<p class="seller-line">No open lot matches this yet.</p>`}
        <p class="field-hint">Share so more people can bid. Facebook, X, or copy the link.</p>
        ${shareRow(shareTarget, text)}
      </article>`;
    }).join("") : `<p class="empty">No wishes yet. If you are a buyer, add an item and a quantity above. Sellers will see the count here.</p>`}</div>`;
}

function demandGroups() {
  const groups = new Map();
  for (const wish of state.wishes) {
    const key = [wish.brand, wish.model, wish.name].map((part) => (part || "").trim().toLowerCase()).join("|");
    if (!groups.has(key)) groups.set(key, { sample: wish, wishes: [], units: 0 });
    const group = groups.get(key);
    group.wishes.push(wish);
    group.units += Number(wish.quantity) || 0;
  }
  return [...groups.values()].sort((a, b) => b.units - a.units);
}

function ordersView() {
  const user = me();
  const closed = state.listings.filter((listing) => phaseOf(listing) === "closed");
  const sellerOrders = user.role === "seller" ? closed.filter((listing) => listing.sellerId === user.id).flatMap((listing) => ordersFor(listing).map((order) => ({ listing, order }))) : [];
  const buyerOrders = closed.flatMap((listing) => ordersFor(listing).filter((order) => order.buyer.id === user.id).map((order) => ({ listing, order })));
  const liveBids = state.bids.filter((bid) => bid.userId === user.id && ["live", "closeout"].includes(phaseOf(findListing(bid.listingId))));
  const orderCount = (user.role === "seller" ? sellerOrders : buyerOrders).length;
  const ordersLeft = orderCount - Math.min(orderCount, ui.ordersShown);
  const ordersMore = ordersLeft > 0 ? `<p class="more-row"><button type="button" class="btn" data-action="more-orders">Show ${Math.min(24, ordersLeft)} more (${ordersLeft} left)</button></p>` : "";
  return `${pageHead("Orders")}
    <p class="screen-hint">${user.role === "seller" ? "Finished sales, with shipping and insurance, and a sample mailing label." : "Your filled bids, with shipping and insurance added to the final price."}</p>
    ${liveBids.length ? `<h2 class="section-title">Live bids</h2><ul class="bid-list">${liveBids.map((bid) => {
      const listing = findListing(bid.listingId);
      const book = bookOf(listing);
      const row = settlement({ closed: false, book, bids: [bid], lastCall: lastCallOf(listing, nowMs(), book) })[0];
      return `<li><a href="#/listing/${esc(listing.id)}">${esc(listing.title)}</a> · ${countUnits(bid.quantity)} · ${esc(STATUS_TEXT[row.status] || row.status)} · max ${money(bid.maxPrice)}</li>`;
    }).join("")}</ul>` : ""}
    <div class="orders" id="orders-list" style="margin-top:12px">${(user.role === "seller" ? sellerOrders : buyerOrders).slice(0, ui.ordersShown).map(({ listing, order }) => `<div><p class="kicker">${esc(listing.title)}${listing.sku ? ` · SKU ${esc(listing.sku)}` : ""}</p>${orderCard(listing, order)}</div>`).join("") || `<p class="empty">No filled orders yet. ${user.role === "seller" ? "The copy-paper lot is already closed if you want a label and a rating." : "Bid on a live lot, or switch to Jordan Blake to see the finished copy-paper order."}</p>`}</div>${ordersMore}`;
}

function labelView() {
  const listing = findListing(route.listingId);
  if (!listing) return `${pageHead("Label")}<p class="empty">That lot is not in the sample. Go back to <a href="#/orders">Orders</a>.</p>`;
  if (me().id !== listing.sellerId) return `${pageHead("Label")}<p class="screen-hint">Only the seller of this lot can open the label.</p><p class="empty">For the copy-paper lot, switch to Morgan Hale.</p>`;
  const order = ordersFor(listing).find((row) => row.buyer.id === route.userId);
  if (!order) return `${pageHead("Label")}<p class="empty">That buyer was not filled on this lot, so there is no address to print.</p>`;
  const seller = userById(listing.sellerId);
  const ref = `${listing.id}-${order.buyer.id}`.toUpperCase();
  return `${pageHead("Mailing label")}<p class="screen-hint">A sample mailing label. It does not book a shipment.</p>
    <p class="no-print"><a class="btn" href="#/orders">Orders</a> <button type="button" class="btn primary" data-action="print">Print</button></p>
    <article class="label-sheet">
      <div class="label-banner"><div><span class="label-ram">RAM</span><strong>Reverse Auction Marketing</strong></div><span>SAMPLE — not a shipment</span></div>
      <div class="label-cols">
        <div><p class="kicker">From</p><p><strong>${esc(seller.company)}</strong><br />${esc(seller.name)}<br />${esc(seller.address1)}<br />${esc(seller.city)} ${esc(seller.region)} ${esc(seller.postal)}<br />${esc(seller.country)}</p></div>
        <div><p class="kicker">To</p><p><strong>${esc(order.buyer.company)}</strong><br />${esc(order.buyer.name)}<br />${esc(order.buyer.address1)}<br />${esc(order.buyer.city)} ${esc(order.buyer.region)} ${esc(order.buyer.postal)}<br />${esc(order.buyer.country)}</p></div>
      </div>
      <p style="margin-top:16px"><strong>${esc(listing.title)}</strong><br />${order.fill.quantity} × ${esc(listing.packaging)} · ${esc(order.method.name)} · ${money(order.bill.total)} including shipping and insurance</p>
      <div class="barcode" aria-hidden="true"></div>
      <p class="model">${esc(ref)}</p>
    </article>`;
}

function placeBid(listingId) {
  const listing = findListing(listingId);
  const user = me();
  const draft = bidDraft(listing);
  if (phaseOf(listing) !== "live") return toast("This lot isn't open for bids.");
  if (user.role !== "buyer") return toast("Switch to a buyer to bid.");
  if (!buyerMayEnter(listing.audienceId, user.buyerType)) return toast("This lot isn't offered to your buyer type.");
  if (!buyerInGeo(listing.geo, user)) return toast("This lot isn't offered in your area.");
  const problems = bidProblems(listing, draft);
  if (problems.length) return toast(problems[0]);
  const quantity = Math.floor(Number(draft.quantity));
  const maxPrice = roundMoney(draft.maxPrice);
  const before = bookOf(listing).clockPrice;
  const immediate = maxPrice + 0.001 >= before;
  const existing = state.bids.find((bid) => bid.listingId === listing.id && bid.userId === user.id);
  if (existing) {
    existing.quantity = quantity;
    existing.maxPrice = maxPrice;
    existing.shippingMethodId = draft.shippingMethodId;
    existing.extendedWarranty = !!draft.extendedWarranty;
  } else {
    state.bids.push({
      id: `bid-${nowMs().toString(36)}`, listingId: listing.id, userId: user.id, quantity, maxPrice, time: nowMs(),
      shippingMethodId: draft.shippingMethodId, extendedWarranty: !!draft.extendedWarranty,
    });
  }
  persist();
  const closed = phaseOf(listing) === "closed";
  if (closed) toast("The lot sold out. Everyone filled pays the final price.");
  else if (existing) toast("Bid updated. Your original time still stands.");
  else if (immediate) toast("Immediate bid placed at the current price.");
  else toast("Pending bid placed. It is accepted on its own when the clock falls to your price.");
  render({ keepScroll: true });
}

function saveRating(form) {
  const comment = String(new FormData(form).get("comment") || "").trim();
  const starsValue = Math.max(1, Math.min(5, Math.round(Number(new FormData(form).get("stars")) || 5)));
  if (comment.length < 3) return toast("Add a short comment with the rating.");
  const listingId = form.dataset.listing;
  const to = form.dataset.to;
  const existing = state.ratings.find((row) => row.listingId === listingId && row.fromUserId === me().id && row.toUserId === to);
  if (existing) { existing.stars = starsValue; existing.comment = comment; }
  else state.ratings.push({ id: `r-${nowMs().toString(36)}`, listingId, fromUserId: me().id, toUserId: to, stars: starsValue, comment, createdAt: nowMs() });
  persist();
  toast("Rating saved");
  render({ keepScroll: true });
}

function addWish(form) {
  if (me().role !== "buyer") return toast("Switch to a buyer to add a wish.");
  const data = new FormData(form);
  const name = String(data.get("name") || "").trim();
  const quantity = Math.floor(Number(data.get("quantity")));
  if (!name || !(quantity >= 1)) return toast("Name the item and a quantity.");
  state.wishes.push({
    id: `w-${nowMs().toString(36)}`, userId: me().id, name,
    manufacturer: String(data.get("manufacturer") || "").trim(),
    brand: String(data.get("brand") || "").trim(),
    model: String(data.get("model") || "").trim(),
    quantity, notify: !!form.querySelector("[name=notify]")?.checked,
  });
  persist();
  toast("Saved. Sellers can see the demand count.");
  render({ keepScroll: true });
}

function focusables(root) {
  return [...root.querySelectorAll("a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])")]
    .filter((node) => !node.hidden && node.getAttribute("aria-hidden") !== "true");
}

function settleDialog(focusPrimary) {
  const shell = document.getElementById("shell");
  const dialog = document.querySelector("[data-dialog]");
  document.body.classList.toggle("modal-open", Boolean(dialog));
  if (!dialog) {
    if (shell) { shell.inert = false; shell.removeAttribute("aria-hidden"); }
    return;
  }
  if (shell) { shell.inert = true; shell.setAttribute("aria-hidden", "true"); }
  if (focusPrimary) {
    const target = dialog.querySelector("[data-autofocus]") || focusables(dialog)[0];
    target?.focus();
  }
}

function placeTour(shouldScroll) {
  const ring = document.getElementById("tour-ring");
  const card = document.querySelector(".tour-card");
  if (!ui.tour || !ring || !card) return;
  const step = TOUR[ui.tour.step];
  let target = document.querySelector(`[data-tour="${step.target}"]`);
  if (!target) { ring.hidden = true; return; }
  const vh = window.innerHeight;
  const vw = window.innerWidth;
  const gap = 8;
  const headerH = document.querySelector(".topbar")?.getBoundingClientRect().height || 0;
  card.style.top = "auto";
  card.style.bottom = `${gap}px`;
  card.style.left = vw >= 800 ? "auto" : "8px";
  card.style.right = "8px";
  card.style.width = vw >= 800 ? "380px" : "auto";
  card.style.maxHeight = `${Math.round(vh * 0.42)}px`;
  const cardH = card.getBoundingClientRect().height;
  const bandTop = headerH + gap;
  const bandBottom = vh - cardH - gap * 2;
  const limit = Math.min(Math.max(44, bandBottom - bandTop), vh * 0.4);
  const fits = (el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 16 && rect.height <= limit;
  };
  if (!fits(target)) {
    const kids = [...target.querySelectorAll("h2, .price, .now-price, a.btn, button, input, p, .card-photo")];
    target = kids.find(fits) || kids.find((el) => el.getBoundingClientRect().height > 16) || target;
  }
  if (shouldScroll) {
    let rect = target.getBoundingClientRect();
    if (rect.bottom > bandBottom) window.scrollBy(0, rect.bottom - bandBottom);
    rect = target.getBoundingClientRect();
    if (rect.top < bandTop) window.scrollBy(0, rect.top - bandTop);
  }
  const rect = target.getBoundingClientRect();
  const pad = 6;
  const top = Math.max(4, Math.min(rect.top, bandBottom - 36) - pad);
  const height = Math.max(28, Math.min(rect.height + pad * 2, bandBottom - top, vh * 0.4));
  ring.hidden = false;
  ring.style.top = `${top}px`;
  ring.style.left = `${Math.max(4, rect.left - pad)}px`;
  ring.style.width = `${Math.max(28, Math.min(vw - 8, rect.width + pad * 2))}px`;
  ring.style.height = `${height}px`;
}

function syncMenus() {
  document.querySelectorAll("[data-panel]").forEach((node) => { node.hidden = node.dataset.panel !== ui.menu; });
  document.querySelectorAll("[data-menu]").forEach((node) => {
    node.setAttribute("aria-expanded", node.dataset.menu === ui.menu ? "true" : "false");
  });
}

function onClick(event) {
  viewMemo = null;
  const menuBtn = event.target.closest("[data-menu]");
  if (menuBtn && !event.target.closest("[data-panel]")) {
    const name = menuBtn.dataset.menu;
    ui.menu = ui.menu === name ? null : name;
    menuStamp = performance.now();
    syncMenus();
    return;
  }
  const el = event.target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action;
  if (action === "developer-site") {
    if (!isNativeApp()) return;
    event.preventDefault();
    openDeveloperSite();
    return;
  }
  if (action === "nav-scroll") {
    const navEl = document.querySelector(".nav");
    if (navEl) navEl.scrollBy({ left: Number(el.dataset.dir) * Math.max(120, navEl.clientWidth * 0.6), behavior: "smooth" });
    return;
  }
  if (action === "tour-start") { startTour(); return; }
  if (action === "tour-dismiss") { dismissWelcome(); return; }
  if (action === "tour-skip") { endTour(); return; }
  if (action === "tour-read") {
    ui.welcome = false;
    ui.tour = null;
    markTourSeen();
    if (location.hash !== "#/how") location.hash = "#/how";
    else render();
    return;
  }
  if (action === "tour-next") {
    if (!ui.tour) return;
    if (ui.tour.step >= TOUR.length - 1) endTour();
    else { ui.tour.step += 1; applyTourStep(); }
    return;
  }
  if (action === "tour-back") {
    if (!ui.tour || ui.tour.step === 0) return;
    ui.tour.step -= 1;
    applyTourStep();
    return;
  }
  if (action === "about") { ui.about = true; ui.menu = null; render({ keepScroll: true, focusDialog: true }); return; }
  if (action === "about-close") { ui.about = false; render({ keepScroll: true, restore: "about-open" }); return; }
  if (action === "read-note") {
    const note = state.notifications.find((row) => row.id === el.dataset.id);
    if (note) note.read = true;
    else markAlertRead([el.dataset.id]);
    ui.menu = null;
    persist();
    window.setTimeout(() => render({ keepScroll: true }), 0);
    return;
  }
  if (action === "read-all") {
    state.notifications.forEach((note) => { if (note.userId === me().id) note.read = true; });
    markAlertRead(alertsFor(me()).map((row) => row.id));
    persist();
    render({ keepScroll: true });
    return;
  }
  if (action === "reset-arm") { ui.menu = "reset"; menuStamp = performance.now(); syncMenus(); return; }
  if (action === "menu-close") { ui.menu = null; syncMenus(); return; }
  if (action === "reset-confirm") { resetDemo(); return; }
  if (action.startsWith("lab-") || action.startsWith("ap-") || action === "more-lots" || action === "more-orders") { if (labAction(action, el)) return; }
  if (action === "presenter") {
    ui.presenter = !ui.presenter;
    try { localStorage.setItem(PRESENTER_KEY, ui.presenter ? "1" : "0"); } catch (err) { /* ignore */ }
    render({ keepScroll: true });
    return;
  }
  if (action === "switch-user") {
    state.activeUserId = el.dataset.user;
    ui.sell = null;
    ui.calc = null;
    ui.menu = null;
    persist();
    render({ keepScroll: true });
    return;
  }
  if (action === "filters-toggle") { ui.filtersOpen = !ui.filtersOpen; render({ keepScroll: true, restore: "filter-toggle" }); return; }
  if (action === "filters-clear") {
    ui.q = ""; ui.manufacturer = ""; ui.brand = ""; ui.model = ""; ui.sellerType = ""; ui.status = "";
    render({ keepScroll: true, restore: "filter-q" });
    return;
  }
  if (action === "copy") {
    const url = el.dataset.url;
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(() => toast("Link copied")).catch(() => toast(url));
    else toast(url);
    return;
  }
  if (action === "native-share") { navigator.share?.({ title: "Reverse Auction Marketing", text: el.dataset.text, url: el.dataset.url }).catch(() => {}); return; }
  if (action === "print") { window.print(); return; }
  if (action === "replay-next" || action === "replay-reset") {
    const listing = findListing(el.dataset.id);
    if (listing) { if (action === "replay-next") replayNext(listing); else replayReset(listing); }
    render({ keepScroll: true });
    return;
  }
  if (action === "sim-play") { startPlay(el.dataset.id); return; }
  if (action === "sim-stop") { stopPlay(); render({ keepScroll: true }); return; }
  if (action === "sim-one" || action === "sim-floor") {
    const listing = findListing(el.dataset.id);
    addSampleBid(listing, action === "sim-floor" ? "floor" : "step");
    toast(phaseOf(listing) === "closed" ? "The group bid cleared the lot." : "Sample bid added.");
    render({ keepScroll: true });
    return;
  }
  if (action === "sim-end") {
    const listing = findListing(el.dataset.id);
    listing.end = nowMs() - 1000;
    stopPlay();
    persist();
    const callNow = lastCallOf(listing);
    toast(callNow.open ? "Jumped to the close. Last call is open: anyone who bid can claim what is left." : "Jumped to the close. Bids the clock never reached end as Not filled.");
    render({ keepScroll: true });
    return;
  }
  if (action === "lc-claim" || action === "lc-pass") {
    const listing = findListing(el.dataset.id);
    const offer = listing && lastCallOf(listing).offers.find((row) => row.userId === me().id);
    if (!listing || phaseOf(listing) !== "closeout" || !offer) { toast("Last call is not open for you."); render({ keepScroll: true }); return; }
    const picked = Math.floor(Number(document.getElementById("lc-qty")?.value));
    const quantity = action === "lc-pass" ? 0 : Math.max(1, Math.min(offer.qtyOffered, picked || offer.qtyOffered));
    listing.lastCall.claims = { ...(listing.lastCall.claims || {}), [offer.bidId]: { quantity, at: nowMs() } };
    persist();
    const done = phaseOf(listing) === "closed";
    toast(quantity === 0 ? "No problem. Nothing is charged." : done ? "Claimed. Everyone offered has answered, so it is settled and your order is ready." : "Claimed. It is settled when last call ends, in the order of the original bids.");
    render({ keepScroll: true });
    return;
  }
  if (action === "lc-end") {
    const listing = findListing(el.dataset.id);
    if (listing && phaseOf(listing) === "closeout") {
      listing.lastCall.endedAt = nowMs();
      persist();
      toast("Last call ended. Unclaimed units go back to the seller.");
      render({ keepScroll: true });
    }
    return;
  }
  if (action === "remove-wish") { state.wishes = state.wishes.filter((wish) => wish.id !== el.dataset.id); persist(); render({ keepScroll: true }); return; }
  if (action === "add-ship") { ensureSell().shipping.push({ id: `ship-${nowMs().toString(36)}`, name: "Freight", cost: 20, eta: "5–8 days" }); render({ keepScroll: true }); return; }
  if (action === "remove-ship") {
    const draft = ensureSell();
    if (draft.shipping.length > 1) draft.shipping.splice(Number(el.dataset.index), 1);
    render({ keepScroll: true });
    return;
  }
  if (action === "add-step") {
    const draft = ensureSell();
    const schedule = draft.schedule.map((row) => ({ ...row }));
    const last = schedule[schedule.length - 1];
    const prev = schedule[schedule.length - 2];
    const quantity = Math.floor(Number(draft.quantity)) || last.qty;
    if (last.qty - prev.qty >= 2) schedule.splice(schedule.length - 1, 0, { qty: Math.floor((prev.qty + last.qty) / 2), price: roundMoney((prev.price + last.price) / 2) });
    else if (last.qty < quantity) {
      const qty = last.qty;
      last.qty = Math.min(quantity, last.qty + 1);
      schedule.splice(schedule.length - 1, 0, { qty, price: roundMoney((prev.price + last.price) / 2) });
    }
    draft.schedule = schedule;
    draft.stepMode = "custom";
    render({ keepScroll: true });
    return;
  }
  if (action === "remove-step") {
    const draft = ensureSell();
    const index = Number(el.dataset.index);
    if (index > 0 && index < draft.schedule.length - 1) draft.schedule.splice(index, 1);
    render({ keepScroll: true });
    return;
  }
  if (action === "sell-next") {
    const draft = ensureSell();
    const errors = errorsForStep(draft, draft.step);
    draft.errors = errors;
    if (errors.length) { render({ keepScroll: true }); document.getElementById("sell-errors")?.focus?.(); return; }
    draft.step = Math.min(3, draft.step + 1);
    render({ keepScroll: true, top: true });
    return;
  }
  if (action === "sell-back") { const draft = ensureSell(); draft.step = Math.max(0, draft.step - 1); draft.errors = []; render({ keepScroll: true }); return; }
  if (action === "sell-goto") {
    const draft = ensureSell();
    const next = Number(el.dataset.step);
    if (next > draft.step) {
      for (let step = draft.step; step < next; step += 1) {
        const errors = errorsForStep(draft, step);
        if (errors.length) { draft.errors = errors; draft.step = step; render({ keepScroll: true }); return; }
      }
    }
    draft.errors = [];
    draft.step = next;
    render({ keepScroll: true });
    return;
  }
  if (action === "photo-open") {
    ui.lightbox = { id: el.dataset.id, index: Number(el.dataset.index) || 0 };
    render({ keepScroll: true, focusDialog: true });
    return;
  }
  if (action === "photo-close") { ui.lightbox = null; render({ keepScroll: true }); return; }
  if (action === "photo-step") {
    const listing = ui.lightbox && findListing(ui.lightbox.id);
    const last = ((listing && listing.photos) || []).length - 1;
    ui.lightbox.index = Math.max(0, Math.min(last, ui.lightbox.index + Number(el.dataset.dir)));
    render({ keepScroll: true, focusDialog: true });
    return;
  }
  if (action === "photo-go") {
    const track = el.closest("[data-gallery]")?.querySelector("[data-track]");
    if (track) track.scrollTo({ left: Number(el.dataset.index) * track.clientWidth, behavior: "smooth" });
    return;
  }
  if (action === "photo-first" || action === "photo-remove") {
    const holderOf = photoHolder(el.dataset.scope);
    const i = Number(el.dataset.index);
    if (!holderOf || !holderOf.photos[i]) return;
    const [ref] = holderOf.photos.splice(i, 1);
    if (action === "photo-first") holderOf.photos.unshift(ref);
    else if (!savedPhotoRefs().has(ref)) photos.removePhoto(ref);
    ui.photoMsg = "";
    render({ keepScroll: true });
    return;
  }
  if (action === "product-list") { startLotFrom(el.dataset.id); return; }
  if (action === "product-delete") { deleteProduct(); return; }
  if (action === "products-export") { exportProducts(); return; }
  if (action === "csv-template") { downloadBlob(new Blob([templateCsv()], { type: "text/csv" }), "products-template.csv"); return; }
  if (action === "csv-sample") {
    fetch("sample/products.csv").then((reply) => { if (!reply.ok) throw new Error("missing"); return reply.text(); }).then((text) => {
      ui.csv = { text, name: "sample/products.csv", previewed: true, note: "" };
      render({ keepScroll: true, restore: "csv-preview" });
    }).catch(() => {
      ui.csv = { text: "", name: "", previewed: false, note: "The sample file could not be loaded here. Use the template instead." };
      render({ keepScroll: true });
    });
    return;
  }
  if (action === "csv-preview") {
    ui.csv.previewed = true;
    render({ keepScroll: true });
    return;
  }
  if (action === "csv-import") { importCsv(); return; }
  if (action === "calc-paper") {
    const calc = ensureCalc();
    ui.calc = makeCalc(calc.listingId, "addendum");
    ui.calc.routeStamp = route.id || calc.listingId;
    render({ keepScroll: true });
    return;
  }
  if (action === "calc-listing") {
    const calc = ensureCalc();
    ui.calc = makeCalc(calc.listingId, "listing");
    ui.calc.routeStamp = route.id || calc.listingId;
    render({ keepScroll: true });
  }
}

function patchCatalogue() {
  const hint = document.getElementById("screen-hint");
  const results = document.getElementById("catalogue-results");
  if (!hint || !results) return render({ keepScroll: true });
  hint.textContent = catalogueHint();
  results.innerHTML = catalogueResults();
  if (ui.tour) placeTour(false);
}

function patchBid(listingId) {
  const listing = findListing(listingId);
  const quote = document.getElementById("bid-quote");
  const button = document.getElementById("bid-submit");
  if (!listing || !quote || !button) return render({ keepScroll: true });
  const book = bookOf(listing);
  const draft = bidDraft(listing);
  const problems = bidProblems(listing, draft);
  quote.innerHTML = bidQuoteInner(listing, phaseOf(listing), book);
  const existing = state.bids.find((row) => row.listingId === listing.id && row.userId === me().id);
  const immediate = !problems.length && roundMoney(draft.maxPrice) + 0.001 >= book.clockPrice;
  button.disabled = problems.length > 0;
  button.textContent = problems.length ? (existing ? "Update bid" : "Place a bid") : existing ? "Update bid" : immediate ? "Place immediate bid" : "Place pending bid";
}

function patchSell() {
  const draft = ensureSell();
  const preview = document.getElementById("schedule-preview");
  if (preview) preview.innerHTML = schedulePreview(draft);
  patchForecast();
  if (!draft.errors.length) document.getElementById("sell-errors")?.remove();
}

function patchCalc() {
  const calc = ensureCalc();
  if (!calc) return;
  const annual = Number(calc.annual) || 0;
  calc.columns.forEach((column, index) => {
    const node = document.getElementById(`calc-out-${index}`);
    if (node) node.innerHTML = calcResult(column, annual);
  });
}

function onField(event) {
  viewMemo = null;
  const el = event.target;
  if (!(el instanceof HTMLElement)) return;
  if (el.dataset.photoInput) {
    if (event.type === "change" && el.files && el.files.length) { const files = [...el.files]; el.value = ""; addPhotos(el.dataset.photoInput, files); }
    return;
  }
  if (el.dataset.csvFile != null) {
    const file = el.files && el.files[0];
    if (event.type === "change" && file) {
      file.text().then((text) => { ui.csv = { text, name: file.name, previewed: true, note: "" }; render({ keepScroll: true, restore: "csv-preview" }); })
        .catch(() => { ui.csv = { text: "", name: "", previewed: false, note: "That file could not be read." }; render({ keepScroll: true }); });
    }
    return;
  }
  if (el.dataset.csvText != null) { if (ui.csv) ui.csv.text = el.value; else ui.csv = { text: el.value, name: "", previewed: false, note: "" }; return; }
  if (el.dataset.pf) { if (ui.pform) { ui.pform.form[el.dataset.pf] = el.value; if (ui.pform.errors.length) { ui.pform.errors = []; document.getElementById("pf-errors")?.remove(); } } return; }
  if (el.dataset.pq != null) {
    ui.pq = el.value;
    const results = document.getElementById("product-results");
    if (results) results.innerHTML = productCards();
    return;
  }
  if (el.dataset.sellProduct != null) { if (event.type === "change") pickProduct(el.value); return; }
  if (el.dataset.fc) {
    ui.fc[el.dataset.fc] = el.value;
    patchForecast();
    return;
  }
  if (el.dataset.ap) { setRule(el, event.type); return; }
  if (el.dataset.lab === "demand") { ensureLab(state).demand = Number(el.value); persist(); return; }
  if (el.dataset.filter) {
    ui[el.dataset.filter] = el.value;
    ui.shown = 24;
    patchCatalogue();
    return;
  }
  if (el.dataset.bid) {
    const draft = ui.bid[el.dataset.bid];
    if (!draft) return;
    draft[el.dataset.field] = el.type === "checkbox" ? el.checked : el.value;
    patchBid(el.dataset.bid);
    return;
  }
  if (el.dataset.sell === "country") {
    const draft = ensureSell();
    const set = new Set(draft.countries);
    if (el.checked) set.add(el.value); else set.delete(el.value);
    draft.countries = [...set];
    return;
  }
  if (el.dataset.sell) {
    const draft = ensureSell();
    draft.errors = [];
    draft[el.dataset.sell] = el.type === "checkbox" ? el.checked : el.type === "radio" ? el.value : el.value;
    const structural = el.dataset.sell === "stepMode" || el.dataset.sell === "bonusType" || el.dataset.sell === "lcEnabled";
    if (draft.stepMode === "linear" && ["startPrice", "floorPrice", "quantity", "stepCount", "stepMode"].includes(el.dataset.sell)) syncLinear(draft);
    if (draft.stepMode === "custom" && el.dataset.sell === "startPrice" && draft.schedule[0]) draft.schedule[0].price = roundMoney(el.value);
    if (draft.stepMode === "custom" && el.dataset.sell === "floorPrice") draft.schedule[draft.schedule.length - 1].price = roundMoney(el.value);
    if (el.dataset.sell === "stepMode" && el.value === "linear") syncLinear(draft);
    patchSell();
    if (structural && event.type !== "input") render({ keepScroll: true, restore: el.id });
    return;
  }
  if (el.dataset.step != null) {
    const draft = ensureSell();
    const row = draft.schedule[Number(el.dataset.step)];
    row[el.dataset.stepField] = Number(el.value);
    if (Number(el.dataset.step) === 0 && el.dataset.stepField === "price") draft.startPrice = row.price;
    if (Number(el.dataset.step) === draft.schedule.length - 1 && el.dataset.stepField === "price") draft.floorPrice = row.price;
    draft.stepMode = "custom";
    patchSell();
    return;
  }
  if (el.dataset.ship != null) {
    const method = ensureSell().shipping[Number(el.dataset.ship)];
    method[el.dataset.shipField] = el.value;
    return;
  }
  if (el.id === "calc-listing") {
    ui.calc = makeCalc(el.value);
    const next = `#/calculator/${el.value}`;
    if (location.hash !== next) location.hash = next;
    else render({ keepScroll: true });
    return;
  }
  if (el.dataset.calcGlobal) {
    ensureCalc().annual = el.value;
    patchCalc();
    return;
  }
  if (el.dataset.calc != null) {
    const column = ensureCalc().columns[Number(el.dataset.calc)];
    if (el.type === "checkbox") column[el.dataset.field] = el.checked;
    else column[el.dataset.field] = el.value;
    if (["startPrice", "floorPrice", "stepCount", "quantity"].includes(el.dataset.field)) rebuildColumn(column);
    patchCalc();
  }
}

function onSubmit(event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  event.preventDefault();
  if (form.dataset.form === "bid") placeBid(form.dataset.listing);
  if (form.dataset.form === "sell") publish();
  if (form.dataset.form === "product") saveProduct();
  if (form.dataset.form === "wish") addWish(form);
  if (form.dataset.form === "rate") saveRating(form);
}

function updateClocks() {
  const now = nowMs();
  document.querySelectorAll("[data-clock]").forEach((node) => {
    node.textContent = clockText(node.dataset.phase, Number(node.dataset.start), Number(node.dataset.end), now);
  });
}


// ---------- M2: alerts, products, photos, forecast ----------
let pidSerial = 0;
let fcCache = { key: "", result: null };
let fcTimer = 0;

function markAlertRead(ids) {
  state.alertsRead = [...new Set([...(state.alertsRead || []), ...ids])];
  persist();
}

/** Last-call alerts are worked out from the lots, so they are always true to the clock. Reading one is remembered. */
function lastCallAlerts(user) {
  if (user.role !== "buyer") return [];
  const read = new Set(state.alertsRead || []);
  const out = [];
  for (const listing of state.listings) {
    if (!bidsFor(listing).some((bid) => bid.userId === user.id)) continue;
    const call = lastCallOf(listing);
    if (!call.applies) continue;
    const mine = call.statuses.filter((row) => row.userId === user.id);
    if (call.open && mine.some((row) => row.status === "offered")) {
      const id = `lc-open:${listing.id}`;
      out.push({ id, listingId: listing.id, createdAt: listing.end, read: read.has(id), title: call.unsold > call.capacity ? `Last call: ${call.capacity} of ${call.unsold} leftover units offered` : `Last call: ${countUnits(call.capacity)} left`, body: `${listing.title}. Claim them at ${money(call.price)} each if you want them. Closes ${stamp(call.windowEnd)}` });
    } else if (call.settled) {
      const asked = mine.reduce((sum, row) => sum + row.qtyClaimed, 0);
      const got = mine.reduce((sum, row) => sum + row.qtyAwarded, 0);
      if (!asked) continue;
      const id = `lc-done:${listing.id}`;
      out.push({ id, listingId: listing.id, createdAt: call.windowEnd, read: read.has(id), title: got >= asked ? "Last call: you got your units" : got > 0 ? "Last call: you got some" : "Last call: you missed out",
        body: `${listing.title}. You asked for ${asked}, got ${got} at ${money(call.price)}.` });
    }
  }
  return out;
}

function alertsFor(user) {
  const stored = state.notifications.filter((note) => note.userId === user.id);
  return [...lastCallAlerts(user), ...stored].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

// ----- products -----
function sellerProducts() { return (state.products || []).filter((row) => row.sellerId === me().id); }
function productOf(id) { return id ? (state.products || []).find((row) => row.id === id) : null; }
function ledgerFor(product) {
  return stockLedger({
    product,
    listings: state.listings.filter((row) => row.productId === product.id),
    soldOf: (listing) => { const book = bookOf(listing); return book.units + lastCallOf(listing, nowMs(), book).awardedUnits; },
    isClosed: (listing) => phaseOf(listing) === "closed",
  });
}
function savedPhotoRefs() {
  const refs = new Set();
  for (const row of [...(state.products || []), ...state.listings]) for (const ref of row.photos || []) refs.add(ref);
  return refs;
}
function stockLine(ledger) {
  return `On hand ${ledger.received} · In live lots ${ledger.inLots} · Sold ${ledger.sold} · Left to list ${ledger.available}`;
}

function thumbOf(product) {
  const ref = (product.photos || [])[0];
  return ref ? photoFrame(ref, `${product.title}`, "96px", false, "thumb-photo") : holder(product.title, "thumb-photo", initialsOf(product));
}

function productCards() {
  const q = ui.pq.trim().toLowerCase();
  const rows = sellerProducts().filter((row) => !q || `${row.sku} ${row.title} ${row.brand} ${row.model}`.toLowerCase().includes(q));
  if (!rows.length) return `<p class="empty">${sellerProducts().length ? "No product matches that." : "No products yet. Add one, or import a CSV."}</p>`;
  return `<ul class="products">${rows.map((product) => {
    const ledger = ledgerFor(product);
    const status = ledger.inLots > 0 ? ["live", "In a live lot"] : ledger.available < 1 ? ["closed", "None left"] : ledger.available <= 3 ? ["upcoming", "Low stock"] : ["closed", "Ready to list"];
    return `<li class="product">
      <span class="thumb">${thumbOf(product)}</span>
      <div class="product-qty"><b>${ledger.available}</b><span>left to list</span><span class="pill ${status[0]}">${status[1]}</span></div>
      <div class="product-body">
        <p class="product-title"><strong>${esc(product.title)}</strong> <span class="model">${esc(product.sku)}</span></p>
        <p class="seller-line">${esc([product.brand, product.model, product.packaging].filter(Boolean).join(" · "))}</p>
        <p class="stock">${esc(stockLine(ledger))}</p>
        <div class="btn-row"><a class="btn" href="#/products/${encodeURIComponent(product.id)}">Edit</a><button type="button" class="btn primary" data-action="product-list" data-id="${esc(product.id)}"${ledger.available < 1 ? " disabled" : ""}>List a lot</button></div>
      </div>
    </li>`;
  }).join("")}</ul>`;
}

function productsView() {
  if (me().role !== "seller") {
    return `${pageHead("Products")}<p class="screen-hint">Only a seller keeps products.</p><p class="empty">Switch to Morgan Hale. Morgan is the sample wholesaler with products ready.</p>`;
  }
  if (route.id === "import") return csvView();
  if (route.id === "new") return productFormView(null);
  if (route.id) {
    const product = productOf(route.id);
    if (product && product.sellerId === me().id) return productFormView(product);
    return `${pageHead("Product not found")}<p class="empty"><a href="#/products">Back to your products</a></p>`;
  }
  const all = sellerProducts();
  return `${pageHead("Products")}
    <p class="screen-hint">What you sell, one row for each SKU. A SKU is your own code for a product. List a lot straight from a product.</p>
    <div class="btn-row" data-tour="products"><a class="btn primary" href="#/products/new">Add a product</a><a class="btn" href="#/products/import">Import a CSV</a><button type="button" class="btn" data-action="products-export"${all.length ? "" : " disabled"}>Export a CSV</button></div>
    ${all.length > 4 ? fieldBlock({ id: "product-q", label: "Find a product", hint: "Search by SKU, title, brand or model.", control: `<input id="product-q" type="search" data-pq value="${esc(ui.pq)}" placeholder="e.g. TOW-12" />` }) : ""}
    <div id="product-results">${productCards()}</div>
    <p class="field-hint">Left to list is what you have on hand, minus units in live lots, minus units already sold. Units that did not sell when a lot ends come back to your stock.</p>`;
}

function ensurePform(product) {
  const key = product ? product.id : "new";
  if (ui.pform && ui.pform.key === key) return ui.pform;
  discardPform();
  const base = product || { sku: "", title: "", brand: "", manufacturer: me().sellerType === "manufacturer" ? me().company : "", model: "", packaging: "", category: "", description: "", onHand: "", unitCost: "", referencePrice: "", photos: [] };
  const form = {};
  for (const name of ["sku", "title", "brand", "manufacturer", "model", "packaging", "category", "description", "onHand", "unitCost", "referencePrice"]) form[name] = base[name] ?? "";
  const info = detailsFor(base);
  form.detBullets = info.bullets.join("\n");
  form.detSpecs = specsToLines(info.specs);
  form.detInBox = info.inBox.join("\n");
  form.detLink = info.link || "";
  ui.pform = { key, id: product ? product.id : null, form, photos: [...(base.photos || [])], added: [], errors: [], confirmDelete: false };
  return ui.pform;
}

function discardPform() {
  const pf = ui.pform;
  ui.pform = null;
  if (!pf) return;
  const keep = savedPhotoRefs();
  for (const ref of pf.added) if (!keep.has(ref)) photos.removePhoto(ref);
}

function photoEditor(list, scope, note) {
  const full = list.length >= photos.MAX_PHOTOS_PER_PRODUCT;
  return `<div class="field wide" data-tour="photos">
    <span class="kicker">Photos</span>
    <p class="field-hint">${esc(note || "Up to 5 photos from your phone or computer. They are shrunk and kept only in this browser. Nothing is uploaded. The first one is the cover.")}</p>
    ${list.length ? `<ul class="thumbs">${list.map((ref, i) => `<li><span class="thumb">${photoFrame(ref, `Photo ${i + 1} of ${list.length}`, "96px", false, "thumb-photo")}</span><span class="thumb-btns">${i === 0 ? `<span class="tag">Cover</span>` : `<button type="button" class="btn" data-action="photo-first" data-scope="${scope}" data-index="${i}">Make cover</button>`}<button type="button" class="btn" data-action="photo-remove" data-scope="${scope}" data-index="${i}" aria-label="Remove photo ${i + 1}">Remove</button></span></li>`).join("")}</ul>` : `<p class="empty">No photos yet.</p>`}
    <label class="btn file-btn${full ? " is-off" : ""}">${full ? "Photo limit reached (5)" : "Add a photo"}<input type="file" accept="image/*" multiple data-photo-input="${scope}"${full ? " disabled" : ""} /></label>
    <p id="photo-msg" class="field-hint" role="status">${esc(ui.photoMsg)}</p>
  </div>`;
}

function productFormView(product) {
  const pf = ensurePform(product);
  const f = pf.form;
  const ledger = product ? ledgerFor(product) : null;
  const input = (name, label, hint, extra = "") => fieldBlock({ id: `pf-${name}`, label, hint, control: `<input id="pf-${name}" data-pf="${name}" value="${esc(f[name])}" ${extra} />` });
  return `${pageHead(product ? "Edit product" : "Add a product")}
    <p class="screen-hint">${product ? `SKU ${esc(product.sku)}. ${esc(stockLine(ledger))}.` : "Fill in the first two boxes at least. You can add the rest later."} ${esc(NEEDS_RULE)}</p>
    <p class="crumbs"><a href="#/products">Back to products</a></p>
    ${pf.errors.length ? `<div class="errors" id="pf-errors">${pf.errors.map((error) => `<p>${esc(error)}</p>`).join("")}</div>` : ""}
    <form data-form="product" class="stack" autocomplete="off" novalidate>
      <div class="form-grid">
        ${input("sku", "SKU", "Your own code for this product, like TOW-12. Letters, numbers and - _ . / only. Each one is unique.", `placeholder="e.g. TOW-12"`)}
        ${input("title", "Title", "The name buyers see on the catalogue card.", `placeholder="e.g. Shop towel cases"`)}
        ${input("brand", "Brand", "The brand on the package.")}
        ${input("manufacturer", "Manufacturer", "Who made it.")}
        ${input("model", "Model", "The model code.")}
        ${input("packaging", "Packaging", "How one unit is packed, like Case of 12 rolls.")}
        ${input("category", "Category", "Optional. Any word that helps you sort.")}
        ${input("onHand", "Units on hand", "How many units you have in stock right now.", `type="number" min="0" step="1" inputmode="numeric"`)}
        ${input("unitCost", "Unit cost", "What one unit costs you. Private. Buyers never see it.", `type="number" min="0" step="0.01" inputmode="decimal"`)}
        ${input("referencePrice", "Reference price", "About what one unit is worth to buyers. Private. It suggests start and floor prices and feeds the forecast.", `type="number" min="0" step="0.01" inputmode="decimal"`)}
        ${fieldBlock({ id: "pf-description", label: "Description", hint: "A sentence or two. Say if it is new and sealed.", wide: true, control: `<textarea id="pf-description" data-pf="description">${esc(f.description)}</textarea>` })}
        ${fieldBlock({ id: "pf-bullets", label: "About this item", hint: "Key points, one per line. They show on the lot page.", wide: true, control: `<textarea id="pf-bullets" data-pf="detBullets" rows="4">${esc(f.detBullets)}</textarea>` })}
        ${fieldBlock({ id: "pf-specs", label: "Specifications", hint: "One per line, written Name: value. For example Battery life: 6 hours.", wide: true, control: `<textarea id="pf-specs" data-pf="detSpecs" rows="4">${esc(f.detSpecs)}</textarea>` })}
        ${fieldBlock({ id: "pf-inbox", label: "What is in the box", hint: "One item per line.", wide: true, control: `<textarea id="pf-inbox" data-pf="detInBox" rows="3">${esc(f.detInBox)}</textarea>` })}
        ${fieldBlock({ id: "pf-link", label: "Manufacturer link", hint: "The maker's page for this item. Starts with https://. Changes apply to new lots. Lots already listed keep their earlier details.", wide: true, control: `<input id="pf-link" data-pf="detLink" type="url" inputmode="url" value="${esc(f.detLink)}" />` })}
        ${photoEditor(pf.photos, "product")}
      </div>
      <div class="btn-row"><button class="btn primary" type="submit">Save product</button><a class="btn" href="#/products">Cancel</a></div>
    </form>
    ${product ? `<section class="panel">
      <h2 class="section-title">Lots from this product</h2>
      ${state.listings.filter((row) => row.productId === product.id).map((row) => `<p><a href="#/listing/${esc(row.id)}">${esc(row.title)}</a> · ${row.quantity} units · ${phaseOf(row) === "closed" ? "closed" : phaseOf(row) === "closeout" ? "last call" : phaseOf(row)}</p>`).join("") || `<p class="seller-line">No lots yet.</p>`}
      <div class="btn-row"><button type="button" class="btn primary" data-action="product-list" data-id="${esc(product.id)}"${ledger.available < 1 ? " disabled" : ""}>List a lot</button>
      <button type="button" class="btn" data-action="product-delete">${pf.confirmDelete ? "Tap again to delete" : "Delete this product"}</button></div>
      ${pf.confirmDelete ? `<p class="warn">This removes the product and its photos from this browser. Lots already made from it stay as they are.</p>` : ""}
    </section>` : ""}`;
}

function saveProduct() {
  const pf = ui.pform;
  if (!pf) return;
  const f = pf.form;
  const errors = validateProduct(f, { sellerId: me().id, products: state.products || [], selfId: pf.id });
  if (errors.length) { pf.errors = errors; render({ keepScroll: true }); window.scrollTo(0, 0); return; }
  const lost = [];
  if (String(f.detLink || "").trim() && !safeLink(f.detLink)) lost.push("The manufacturer link has to start with http:// or https://.");
  const badSpecs = linesToList(f.detSpecs).filter((line) => !(line.indexOf(":") > 0 && line.slice(line.indexOf(":") + 1).trim()));
  if (badSpecs.length) lost.push(`${badSpecs.length === 1 ? "A specification line is" : "Some specification lines are"} not written as Name: value (for example Battery life: 6 hours): ${badSpecs.map((line) => `"${line}"`).join(", ")}.`);
  if (lost.length) { pf.errors = lost; render({ keepScroll: true }); window.scrollTo(0, 0); return; }
  const data = {
    sku: String(f.sku).trim(), title: String(f.title).trim(), brand: String(f.brand).trim(), manufacturer: String(f.manufacturer).trim(),
    model: String(f.model).trim(), packaging: String(f.packaging).trim(), category: String(f.category).trim(), description: String(f.description).trim(),
    onHand: Math.max(0, Math.floor(Number(f.onHand) || 0)), unitCost: roundMoney(Number(f.unitCost) || 0), referencePrice: roundMoney(Number(f.referencePrice) || 0),
    photos: [...pf.photos],
  };
  const typed = cleanDetails({ bullets: linesToList(f.detBullets), specs: linesToSpecs(f.detSpecs), inBox: linesToList(f.detInBox), link: f.detLink });
  const sample = cleanDetails(defaultDetails(data));
  if (JSON.stringify(typed) !== JSON.stringify(sample)) data.details = typed;
  else if (pf.id) data.details = undefined;
  let removed = [];
  if (pf.id) {
    const row = productOf(pf.id);
    removed = (row.photos || []).filter((ref) => !data.photos.includes(ref));
    Object.assign(row, data);
  } else {
    state.products = state.products || [];
    state.products.push({ id: `p-${nowMs().toString(36)}${(++pidSerial).toString(36)}`, sellerId: me().id, createdAt: nowMs(), ...data });
  }
  pf.added = [];
  persist();
  const keep = savedPhotoRefs();
  for (const ref of removed) if (!keep.has(ref)) photos.removePhoto(ref);
  ui.pform = null;
  location.hash = "#/products";
  const listed = pf.id && state.listings.some((row) => row.productId === pf.id);
  window.setTimeout(() => toast((pf.id ? "Product saved." : "Product added.") + (listed ? " Lots already listed keep their earlier details. New lots use these." : "")), 60);
}

function deleteProduct() {
  const pf = ui.pform;
  const product = pf && productOf(pf.id);
  if (!product) return;
  if (!pf.confirmDelete) { pf.confirmDelete = true; render({ keepScroll: true }); return; }
  state.products = state.products.filter((row) => row.id !== product.id);
  persist();
  const keep = savedPhotoRefs();
  for (const ref of product.photos || []) if (!keep.has(ref)) photos.removePhoto(ref);
  ui.pform = null;
  location.hash = "#/products";
  window.setTimeout(() => toast("Product deleted."), 60);
}

function startLotFrom(id) {
  const product = productOf(id);
  if (!product) return;
  const ledger = ledgerFor(product);
  ui.sell = { ...blankSell(), sellerId: me().id, ...draftFromProduct(product, ledger), photos: [...(product.photos || [])], step: 0 };
  syncLinear(ui.sell);
  if (location.hash !== "#/sell") location.hash = "#/sell";
  else render({ top: true });
}

function pickProduct(id) {
  const draft = ensureSell();
  const product = productOf(id);
  draft.errors = [];
  if (!product) { draft.productId = ""; render({ keepScroll: true, restore: "sell-product" }); return; }
  Object.assign(draft, draftFromProduct(product, ledgerFor(product)), { photos: [...(product.photos || [])], stepMode: "linear" });
  syncLinear(draft);
  render({ keepScroll: true, restore: "sell-product" });
}

function productPicker(draft) {
  const mine = sellerProducts();
  if (!mine.length) return "";
  const product = productOf(draft.productId);
  const ledger = product ? ledgerFor(product) : null;
  return `<div class="stack" data-tour="sell-product">
    ${fieldBlock({ id: "sell-product", label: "Start from a product", hint: "Picks the details, photos, your cost and suggested prices for you. Or leave it empty for a one-off lot.", control: `<select id="sell-product" data-sell-product><option value="">No product, a one-off lot</option>${mine.map((row) => `<option value="${esc(row.id)}"${row.id === draft.productId ? " selected" : ""}>${esc(row.sku)} · ${esc(row.title)} (${ledgerFor(row).available} left)</option>`).join("")}</select>` })}
    ${product ? `<p class="seller-line">SKU ${esc(product.sku)} · ${esc(stockLine(ledger))}. Prices below are suggestions from the product's reference price. Change them freely.</p>` : ""}
  </div>`;
}

function exportProducts() {
  const blob = new Blob([productsToCsv(sellerProducts())], { type: "text/csv" });
  downloadBlob(blob, "products.csv");
}
function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// ----- CSV import -----
const NEEDS_RULE = "Saving a product needs a SKU and a title. Listing a lot also needs a brand, manufacturer, model and packaging.";

function csvRowItem(row) {
  return `<li class="csv-row ${row.errors.length ? "bad" : "ok"}"><span class="csv-line">Row ${row.line}</span> <strong>${esc(row.product.sku || "(no SKU)")}</strong> ${esc(row.product.title)}
        <span class="seller-line">${row.product.onHand} on hand · cost ${money(row.product.unitCost)} · reference ${money(row.product.referencePrice)}</span>
        ${row.errors.map((error) => `<span class="warn">${esc(error)}</span>`).join("")}${row.warnings.map((warning) => `<span class="field-hint">${esc(warning)}</span>`).join("")}</li>`;
}

function csvView() {
  const c = ui.csv || (ui.csv = { text: "", name: "", previewed: false, note: "" });
  const out = c.previewed ? productRowsFromCsv(c.text, { existingSkus: sellerProducts().map((row) => row.sku), knownImages: [...BUILT_IN] }) : null;
  let preview = "";
  if (out) {
    const bad = out.rows.filter((row) => row.errors.length);
    const good = out.rows.filter((row) => !row.errors.length);
    const noun = (n) => (n === 1 ? "row" : "rows");
    const summary = out.headerErrors.length
      ? `<div class="errors">${out.headerErrors.map((error) => `<p>${esc(error)}</p>`).join("")}</div>`
      : `<p><strong>${good.length} of ${out.rows.length} ${noun(out.rows.length)} ${good.length === 1 ? "is" : "are"} ready.</strong> ${bad.length ? `${bad.length} ${bad.length === 1 ? "row needs" : "rows need"} fixing and will be skipped. They are listed first, below. Fix them in your file and choose it again, or import the rest now.` : "Nothing is saved until you press Import."}</p>`;
    const fixList = bad.length ? `<h3 class="fc-sub" id="csv-fix-title">Rows to fix (${bad.length})</h3><p class="field-hint">Row numbers match your spreadsheet, where the column names are row 1.</p><ul class="csv-rows" id="csv-fix">${bad.map(csvRowItem).join("")}</ul>` : "";
    const goodList = good.length ? `<details class="csv-good"${bad.length ? "" : " open"}><summary>Ready to import (${good.length})</summary><ul class="csv-rows">${good.slice(0, 20).map(csvRowItem).join("")}</ul>${good.length > 20 ? `<p class="field-hint">And ${good.length - 20} more ready ${noun(good.length - 20)}.</p>` : ""}</details>` : "";
    preview = `<section class="panel" id="csv-preview">
      <h2 class="section-title">3. Check the preview</h2>
      ${summary}
      ${out.skippedRows ? `<p class="warn">Your file has ${out.totalRows} rows. This demo checks the first ${MAX_ROWS} only. The other ${out.skippedRows} were not read. Split the file into smaller ones to import them.</p>` : ""}
      ${out.unknownColumns.length ? `<p class="field-hint">These columns are not used: ${esc(out.unknownColumns.join(", "))}.</p>` : ""}
      ${fixList}
      ${goodList}
      <div class="btn-row"><button type="button" class="btn primary" data-action="csv-import"${good.length ? "" : " disabled"}>Import ${good.length} ${good.length === 1 ? "product" : "products"}</button><a class="btn" href="#/products">Cancel</a></div>
    </section>`;
  }
  return `${pageHead("Import products")}
    <p class="screen-hint">Add many products at once from a spreadsheet saved as CSV. The file is read on this device only, and nothing is saved until you press Import.</p>
    <p class="crumbs"><a href="#/products">Back to products</a></p>
    <section class="panel" data-tour="csv">
      <h2 class="section-title">1. Start from the template</h2>
      <p>The first row is the column names. Only <strong>sku</strong> and <strong>title</strong> are required to import. To list a lot from a product later it also needs a brand, manufacturer, model and packaging. The rest are brand, manufacturer, model, packaging, qty_on_hand, unit_cost, reference_price, image_file_or_url and category.</p>
      <p class="field-hint">image_file_or_url takes the name of a built-in picture, like towels or mugs. A web address is noted but not loaded in this demo.</p>
      <div class="btn-row"><button type="button" class="btn" data-action="csv-template">Download the template</button><button type="button" class="btn" data-action="csv-sample">Try the sample file</button></div>
      <h2 class="section-title">2. Choose your file</h2>
      <label class="btn file-btn">Choose a CSV file<input type="file" accept=".csv,text/csv,text/plain" data-csv-file /></label>
      ${c.name ? `<p class="field-hint">Loaded: ${esc(c.name)}</p>` : ""}${c.note ? `<p class="warn">${esc(c.note)}</p>` : ""}
      <details class="fc-controls"><summary>Or paste rows here</summary>
        <div class="field"><label for="csv-text">CSV text</label><textarea id="csv-text" data-csv-text rows="5" placeholder="sku,title&#10;TOW-12,Shop towel cases">${esc(c.text)}</textarea></div>
        <button type="button" class="btn" data-action="csv-preview">Preview pasted rows</button>
      </details>
    </section>
    ${preview}`;
}

function importCsv() {
  const c = ui.csv;
  if (!c) return;
  const out = productRowsFromCsv(c.text, { existingSkus: sellerProducts().map((row) => row.sku), knownImages: [...BUILT_IN] });
  const good = out.rows.filter((row) => !row.errors.length);
  if (!good.length) { render({ keepScroll: true }); return; }
  state.products = state.products || [];
  const before = state.products.length;
  for (const row of good) state.products.push({ id: `p-${nowMs().toString(36)}${(++pidSerial).toString(36)}`, sellerId: me().id, description: "", createdAt: nowMs(), ...row.product });
  if (!persist(true)) {
    state.products.length = before;
    c.note = "That is too much to keep in this browser, so nothing was imported. Try a smaller file.";
    render({ keepScroll: true });
    return;
  }
  ui.csv = null;
  location.hash = "#/products";
  const said = `Imported ${good.length} ${good.length === 1 ? "product" : "products"}.` + (out.rows.length > good.length ? ` ${out.rows.length - good.length} skipped.` : "");
  window.setTimeout(() => toast(said), 60);
}

async function addPhotos(scope, files) {
  const holderOf = scope === "product" ? ui.pform : ensureSell();
  if (!holderOf) return;
  const list = holderOf.photos;
  const notes = [];
  ui.photoMsg = "Saving photo…";
  const msg = document.getElementById("photo-msg");
  if (msg) msg.textContent = ui.photoMsg;
  for (const file of files) {
    if (list.length >= photos.MAX_PHOTOS_PER_PRODUCT) { notes.push("That is the limit of 5 photos."); break; }
    const saved = await photos.savePhoto(file);
    if (saved.error) { notes.push(saved.error); continue; }
    list.push(saved.id);
    if (holderOf.added) holderOf.added.push(saved.id);
  }
  ui.photoMsg = notes.join(" ");
  render({ keepScroll: true });
}

function photoHolder(scope) { return scope === "product" ? ui.pform : ensureSell(); }

// ----- forecast -----
function fcInputs(base) {
  const ref = Number(ui.fc.reference);
  const buyers = Number(ui.fc.buyers);
  const target = Math.max(10, Math.min(100, Number(ui.fc.target) || 90));
  return { reference: ref > 0 ? ref : base.reference, buyers: buyers >= 1 ? Math.floor(buyers) : undefined, target };
}

function fcFromDraft(draft) {
  const quantity = Math.floor(Number(draft.quantity));
  const schedule = currentSchedule(draft);
  const errors = validateSchedule(schedule, { startPrice: Number(draft.startPrice), floorPrice: Number(draft.floorPrice), quantity });
  if (errors.length || !(quantity >= 1)) return { error: errors[0] || "Set a quantity and a price range to see the forecast." };
  const hours = Number(draft.hours) >= 0.5 ? Number(draft.hours) : 24;
  const cap = Number(draft.lcMax);
  const product = productOf(draft.productId);
  const listing = {
    quantity, floorPrice: schedule[schedule.length - 1].price, schedule, start: 0, end: hours * 3600000,
    lastCall: { enabled: !!draft.lcEnabled, windowMs: Number(draft.lcWindow) || LAST_CALL_DEFAULTS.windowMs, maxUnits: cap >= 1 ? Math.floor(cap) : null },
  };
  const unitCost = draft.unitCost !== "" && Number(draft.unitCost) >= 0 ? Number(draft.unitCost) : null;
  return { listing, hours, unitCost, refSource: product && product.referencePrice > 0 ? "product" : "start", ...fcInputs({ reference: product && product.referencePrice > 0 ? product.referencePrice : undefined }) };
}

function fcFromLot(listing) {
  const product = productOf(listing.productId);
  const hours = Math.max(0.5, (listing.end - listing.start) / 3600000);
  const unitCost = Number(listing.unitCost) >= 0 ? Number(listing.unitCost) : null;
  return { listing, hours, unitCost, refSource: product && product.referencePrice > 0 ? "product" : "start", ...fcInputs({ reference: product && product.referencePrice > 0 ? product.referencePrice : undefined }) };
}

function fcRun(ctx) {
  const key = JSON.stringify([ctx.listing.quantity, ctx.listing.floorPrice, ctx.listing.schedule, ctx.listing.lastCall, ctx.hours, ctx.unitCost, ctx.reference, ctx.buyers, ctx.target]);
  if (fcCache.key !== key) {
    const t0 = performance.now();
    const result = runForecast({ listing: ctx.listing, unitCost: ctx.unitCost ?? 0, reference: ctx.reference, buyers: ctx.buyers, target: ctx.target, hours: ctx.hours });
    window.__ramForecastMs = Math.round((performance.now() - t0) * 10) / 10;
    fcCache = { key, result };
  }
  return fcCache.result;
}

function fcControls(ctx) {
  const qty = ctx.listing ? ctx.listing.quantity : 10;
  const defaultRef = ctx.listing ? roundMoney(ctx.listing.schedule[0].price * 0.85) : "";
  return `<details class="fc-controls"><summary>Adjust the sample buyers</summary>
    <div class="form-grid">
      ${fieldBlock({ id: "fc-reference", label: "What buyers think one unit is worth", hint: `The price they bid around. Blank uses ${ctx.refSource === "product" ? "the product's reference price" : "85% of your start price"}.`, control: `<input id="fc-reference" data-fc="reference" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(ui.fc.reference)}" placeholder="${defaultRef}" />` })}
      ${fieldBlock({ id: "fc-buyers", label: "How many buyers might see it", hint: "Blank picks a number from the size of your lot.", control: `<input id="fc-buyers" data-fc="buyers" type="number" min="1" step="1" inputmode="numeric" value="${esc(ui.fc.buyers)}" placeholder="${defaultBuyers(qty)}" />` })}
      ${fieldBlock({ id: "fc-target", label: "Goal: sell at least this % of the lot", hint: "Used to suggest how long to run it.", control: `<input id="fc-target" data-fc="target" type="number" min="10" max="100" step="5" inputmode="numeric" value="${esc(ui.fc.target)}" />` })}
    </div></details>`;
}


function forecastOut(ctx, compact) {
  if (ctx.error) return `<p class="warn">${esc(ctx.error)}</p>`;
  const real = ctx.listing && ctx.listing.id ? findListing(ctx.listing.id) : null;
  if (real && phaseOf(real) === "closed") {
    const book = bookOf(real);
    const sold = book.units + lastCallOf(real, nowMs(), book).awardedUnits;
    return `<div class="forecast"><p class="kicker">Forecast, only you see this</p><p class="fc-headline"><strong>This lot has finished.</strong> ${sold ? `It sold ${sold} of ${real.quantity} units at ${money(book.clockPrice)} each.` : "It sold nothing."} A forecast is for a lot that is open or being planned, so there is none here. Your sales stats for this product are on the <a href="#/dashboard">dashboard</a>.</p></div>`;
  }
  const f = fcRun(ctx);
  const s = f.summary;
  const n = ctx.listing.quantity;
  const known = ctx.unitCost != null;
  const range = (r, fmt = (x) => x) => (r.p10 === r.p90 ? fmt(r.p50) : `${fmt(r.p10)} to ${fmt(r.p90)}`);
  const chance = Math.round(s.sellOutChance * 100);
  const best = f.curve && f.curve.bestHours && f.curve.bestHours > ctx.hours ? f.curve.bestHours : 0;
  const head = s.units.p50 < 1
    ? `<p class="fc-headline"><strong>Most runs sell nothing in ${hoursText(ctx.hours)}</strong> at these prices (${chance}% chance it sells out). ${best ? `A longer run does better: about ${hoursText(best)} typically sells at least ${f.curve.target}%, as the table shows.` : "Try a lower floor or a longer run."}</p>`
    : `<p class="fc-headline"><strong>${chance}% chance it sells out.</strong> Typical: <strong>${s.units.p50} of ${n} units</strong> at about <strong>${money(s.finalPrice.p50)}</strong> each · could be anywhere from ${s.units.p10} to ${s.units.p90}. It swings, so treat it as a rough guide.</p>`;
  const stats = `<dl class="meta fc-stats">
    <div><dt>Units sold</dt><dd>${range(s.units)}</dd></div>
    <div><dt>Final price</dt><dd>${s.finalPrice ? range(s.finalPrice, money) : "No sale"}</dd></div>
    <div><dt>Chance it sells out</dt><dd>${chance}%</dd></div>
    <div><dt>Sales</dt><dd>${money(s.revenue.p50)}</dd></div>
    <div><dt>Profit after fee</dt><dd>${known ? `${money(s.profit.p50)} (${range(s.profit, money)})` : "Add your unit cost"}</dd></div>
    <div><dt>Profit per day</dt><dd>${known ? money(s.profitPerDay.p50) : "Add your unit cost"}</dd></div>
    ${ctx.listing.lastCall && ctx.listing.lastCall.enabled ? `<div><dt>Last call adds</dt><dd>${s.lastCallUnits.p50} ${s.lastCallUnits.p50 === 1 ? "unit" : "units"} typically</dd></div>` : ""}
  </dl>`;
  const foot = `<p class="field-hint">${esc(s.label)}. ${f.runs} sample runs with ${s.assumptions.buyers} possible buyers who value the item near ${money(s.assumptions.reference)}. Real demand will differ.</p>`;
  if (compact) return `<div class="forecast"><p class="kicker">Forecast, only you see this</p>${head}${stats}${foot}</div>`;
  const near = f.curve.rows.reduce((best, row) => (Math.abs(row.hours - ctx.hours) < Math.abs(best.hours - ctx.hours) ? row : best), f.curve.rows[0]);
  const curve = `<h3 class="fc-sub">How long should it run?</h3>
    <table class="plain fc-table"><thead><tr><th>Run for</th><th>Units sold</th><th>Sold</th><th>Sells out</th></tr></thead><tbody>${f.curve.rows.map((row) => `<tr${row.hours === near.hours ? ` class="on"` : ""}><td>${hoursText(row.hours)}</td><td>${row.units.p50}</td><td>${Math.round(row.sellThrough.p50)}%</td><td>${Math.round(row.sellOutChance * 100)}%</td></tr>`).join("")}</tbody></table>
    <p class="seller-line">${f.curve.bestHours ? `Shortest run that typically sells at least ${f.curve.target}%: <strong>${hoursText(f.curve.bestHours)}</strong>.` : `No run up to 7 days typically sells ${f.curve.target}% at these prices. Try a lower floor.`} The highlighted row is closest to your run time.</p>`;
  const base = f.sensitivity[0];
  const sameAsBase = (row) => !row.invalid && row.label !== "As set" && base && !base.invalid && row.units.p50 === base.units.p50 && row.sellOutChance === base.sellOutChance && (row.finalPrice ? row.finalPrice.p50 : null) === (base.finalPrice ? base.finalPrice.p50 : null);
  const flat = f.sensitivity.filter(sameAsBase);
  const shownSens = f.sensitivity.filter((row) => !sameAsBase(row));
  const flatNote = flat.length ? `<p class="seller-line">Left out because they change nothing: ${esc(flat.map((row) => row.label.toLowerCase()).join(", "))}. Most runs sell down to the floor, so the floor is what sets your price.</p>` : "";
  const sens = `<h3 class="fc-sub">If you move the prices 10%</h3>
    <table class="plain fc-table"><thead><tr><th>If</th><th>Units</th><th>Price</th><th>${known ? "Profit" : "Sales"}</th></tr></thead><tbody>${shownSens.map((row) => row.invalid ? `<tr><td>${esc(row.label)}</td><td colspan="3">Not valid</td></tr>` : `<tr${row.label === "As set" ? ` class="on"` : ""}><td>${esc(row.label)}</td><td>${row.units.p50}<small>${Math.round(row.sellOutChance * 100)}% sell out</small></td><td>${row.finalPrice ? money(row.finalPrice.p50) : "none"}</td><td>${money((known ? row.profit : row.revenue).p50)}</td></tr>`).join("")}</tbody></table>`;
  return `<div class="forecast"><p class="kicker">Forecast, only you see this</p>${head}${stats}${curve}${sens}${flatNote}${foot}</div>`;
}

function currentFcCtx() {
  if (route.name === "sell") return fcFromDraft(ensureSell());
  const calc = ensureCalc();
  const listing = calc && findListing(calc.listingId);
  return listing ? fcFromLot(listing) : { error: "Pick a lot first." };
}

function patchForecast(delay = 220) {
  const out = document.getElementById("forecast-out");
  if (!out) return;
  out.classList.add("is-stale");
  window.clearTimeout(fcTimer);
  fcTimer = window.setTimeout(() => {
    const node = document.getElementById("forecast-out");
    if (!node) return;
    node.innerHTML = forecastOut(currentFcCtx(), route.name === "sell" && ensureSell().step === 3);
    node.classList.remove("is-stale");
  }, delay);
}

function render(options = {}) {
  route = routeOf();
  if (state.listings.some((row) => row.replay && reopenReplay(row, state.bids, nowMs()))) { viewMemo = null; persist(); }
  if (ui.pform && route.name !== "products") discardPform();
  const focus = document.activeElement;
  const focusId = options.restore || (focus && focus.id ? focus.id : "");
  const selection = focus && typeof focus.selectionStart === "number" ? [focus.selectionStart, focus.selectionEnd] : null;
  const y = options.top ? 0 : (options.keepScroll ? window.scrollY : 0);
  viewMemo = { book: new Map(), phase: new Map() };
  let body = "";
  let title = "Catalogue";
  if (route.name === "listing") {
    const listing = findListing(route.id);
    title = listing ? listing.title : "Lot";
    body = listingView(route.id);
  } else if (route.name === "sell") { title = "List a lot"; body = sellView(); }
  else if (route.name === "wishlist") { title = "Wish list"; body = wishlistView(); }
  else if (route.name === "orders") { title = "Orders"; body = ordersView(); }
  else if (route.name === "label") { title = "Mailing label"; body = labelView(); }
  else if (route.name === "calculator") { title = "Profit calculator"; body = calculatorView(); }
  else if (route.name === "fees") { title = "Fees"; body = feesView(); }
  else if (route.name === "how") { title = "How it works"; body = howView(); }
  else if (route.name === "products") { title = "Products"; body = productsView(); }
  else if (route.name === "lab") { title = "Test Lab"; body = labView(labHelpers(), state, runText()); }
  else if (route.name === "dashboard") { title = "Dashboard"; body = dashboardView(labHelpers(), state, me(), { ...dashboardFor(state, me().id, nowMs()), byStep: salesByStep(state, me().id, nowMs()) }, runText()); }
  else body = catalogue();
  document.getElementById("app").innerHTML = shell(title, body);
  viewMemo = null;
  const header = document.querySelector(".topbar");
  if (header) document.documentElement.style.setProperty("--header", `${header.offsetHeight}px`);
  const navEl = document.querySelector(".nav");
  if (navEl) alignNav(navEl);
  armPhotos();
  window.scrollTo(0, y);
  liftToast();
  if (focusId) {
    const next = document.getElementById(focusId);
    if (next && !options.focusDialog && !options.tour && !options.welcome) {
      next.focus({ preventScroll: true });
      if (selection && next.setSelectionRange && next === document.activeElement) {
        try { next.setSelectionRange(selection[0], selection[1]); } catch (err) { /* number inputs */ }
      }
    }
  }
  settleDialog(Boolean(options.focusDialog || options.tour || options.welcome));
  lastSig = signature();
  updateClocks();
  if (ui.tour) placeTour(Boolean(options.tour));
}

// ---- Test Lab and autopilot taps ----
const DAY_MS = 24 * HOUR;
function shortDay(ms) { const d = new Date(ms); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; }
function productTitle(id) { const p = state.products.find((row) => row.id === id); return p ? p.title : "a product"; }
function labHelpers() { return { esc, money, pageHead, fieldBlock, stamp, countUnits, shortDay, productTitle }; }
function runText() {
  if (!ui.run) return "";
  const done = ui.run.total - ui.run.left;
  return `fast-forwarding, day ${Math.min(7, Math.floor(done / DAY_MS) + 1)} of ${Math.round(ui.run.total / DAY_MS)}. Tap Stop any time.`;
}
function stopRun() {
  if (ui.run) window.clearTimeout(ui.run.timer);
  ui.run = null;
}
function safePersist() { return persist(); }
function startRun(ms) {
  stopRun();
  ui.run = { total: ms, left: ms, timer: 0 };
  stepRun();
}
function stepRun() {
  if (!ui.run) return;
  const chunk = Math.min(ui.run.left, 6 * HOUR);
  advance(state, chunk);
  ui.run.left -= chunk;
  const saved = persist(true);
  if (!saved) { stopRun(); render({ keepScroll: true }); toast("Stopped: this browser has no more room to save. Load a scenario to start fresh."); return; }
  if (ui.run.left <= 0) { stopRun(); render({ keepScroll: true }); toast("The week is done. Look at the dashboard to see how it went."); return; }
  render({ keepScroll: true });
  ui.run.timer = window.setTimeout(stepRun, 650);
}
function freshUi() {
  ui.pform = null; ui.csv = null; ui.lightbox = null; ui.photoMsg = "";
  ui.fc = { reference: "", buyers: "", target: 90 };
  ui.sell = null; ui.calc = null; ui.bid = {}; ui.menu = null; ui.about = false; ui.shown = 24; ui.ordersShown = 24;
  ui.q = ""; ui.manufacturer = ""; ui.brand = ""; ui.model = ""; ui.sellerType = ""; ui.status = "";
}
function goTo(hash) { if (location.hash !== hash) location.hash = hash; else render({ top: true }); }
const RULE_RANGE = {
  lotHours: [1, 168, "Lot length is kept between 1 and 168 hours."],
  lotSize: [1, 100000, "Units per lot must be at least 1."],
  maxLive: [1, 10, "Most lots open at once is kept between 1 and 10."],
  startPct: [0, 100, "Start price is kept between 0% and 100% above the reference."],
  floorPct: [0, 60, "Lowest price is kept between 0% and 60% below the reference."],
  minMargin: [0, 200, "Minimum margin is kept between 0% and 200%."],
};
function ruleNote(el, text) {
  const id = `${el.id}-note`;
  let note = document.getElementById(id);
  if (!text) { if (note) note.remove(); return; }
  if (!note) {
    note = document.createElement("p");
    note.id = id;
    note.className = "warn";
    note.setAttribute("role", "status");
    const hint = document.getElementById(`${el.id}-hint`);
    (hint || el).insertAdjacentElement("afterend", note);
  }
  note.textContent = text;
}
function setRule(el, type) {
  const rule = ensureRule(state, me().id);
  const key = el.dataset.ap;
  if (el.type === "checkbox") {
    rule[key] = el.checked;
    safePersist();
    if (key === "enabled") { render({ keepScroll: true }); toast(el.checked ? "Autopilot is on. It works when the clock moves." : "Autopilot is off."); }
    return;
  } else if (key === "mode") {
    rule.mode = el.value === "auto" ? "auto" : "approve";
  } else {
    const range = RULE_RANGE[key];
    const n = Math.round(Number(el.value));
    if (!range || el.value === "" || !Number.isFinite(n)) return;
    const next = Math.max(range[0], Math.min(range[1], n));
    rule[key] = next;
    if (next !== n) {
      el.value = next;
      ruleNote(el, `Changed to ${next}. ${range[2]}`);
    } else ruleNote(el, "");
  }
  safePersist();
}
function labAction(action, el) {
  if (action === "more-lots") { ui.shown += 24; patchCatalogue(); return true; }
  if (action === "more-orders") { ui.ordersShown += 24; render({ keepScroll: true }); return true; }
  if (action === "lab-open") { ui.menu = null; goTo("#/lab"); return true; }
  if (action === "lab-scenario") {
    stopRun();
    stopPlay();
    setClockOffset(0);
    const built = buildScenario(el.dataset.id, nowMs());
    state = built.state;
    state.activeUserId = built.userId;
    photos.clearPhotos();
    photoTried.clear();
    freshUi();
    safePersist();
    goTo(built.hash);
    toast(built.run ? "Loaded. A week is running." : "Loaded.");
    if (built.run) window.setTimeout(() => startRun(7 * DAY_MS), 300);
    return true;
  }
  if (action === "lab-play-as") {
    const select = document.getElementById("lab-user");
    if (select && state.users.some((user) => user.id === select.value)) {
      state.activeUserId = select.value;
      ui.sell = null; ui.calc = null; ui.menu = null;
      safePersist();
      render({ keepScroll: true });
      toast(`You are now ${me().name}.`);
    }
    return true;
  }
  if (action === "lab-adv") { advance(state, Number(el.dataset.ms) || HOUR); safePersist(); render({ keepScroll: true }); return true; }
  if (action === "lab-run") { startRun(7 * DAY_MS); return true; }
  if (action === "lab-stop") { stopRun(); safePersist(); render({ keepScroll: true }); return true; }
  if (action === "lab-realtime") {
    stopRun();
    setClockOffset(0);
    ensureLab(state).clockOffset = 0;
    safePersist();
    render({ keepScroll: true });
    toast("The clock is back to real time. Lots opened in fast-forward now look not-yet-open. To start fresh, load a scenario.");
    return true;
  }
  if (action === "lab-buyers") {
    const n = Math.max(1, Math.min(50, Number(el.dataset.n) || 5));
    const mix = document.getElementById("lab-mix");
    addBuyers(state, n, mix ? mix.value : "mixed");
    safePersist();
    render({ keepScroll: true });
    toast(`Added ${n} sample buyers.`);
    return true;
  }
  if (action === "lab-store") {
    const store = addStarterStore(state, nowMs());
    state.activeUserId = store.id;
    ui.sell = null; ui.calc = null;
    safePersist();
    goTo("#/dashboard");
    toast("Your test store is ready. Turn autopilot on, then run a week.");
    return true;
  }
  if (action === "ap-approve") { const n = approvePending(state, me().id, nowMs()); safePersist(); render({ keepScroll: true }); toast(`${n} ${n === 1 ? "lot" : "lots"} opened.`); return true; }
  if (action === "ap-skip") { const rule = state.autopilot.rules[me().id]; if (rule) rule.pending = []; safePersist(); render({ keepScroll: true }); toast("Skipped. Autopilot will ask again later."); return true; }
  if (action === "ap-stop-all") { const n = stopAll(state); safePersist(); stopRun(); render({ keepScroll: true }); toast(n ? `Stopped ${n} ${n === 1 ? "autopilot" : "autopilots"}.` : "No autopilot was running."); return true; }
  return false;
}

const root = document.getElementById("app");
root.addEventListener("click", onClick);
root.addEventListener("scroll", (event) => {
  const track = event.target;
  if (!(track instanceof HTMLElement) || !track.matches("[data-track]")) return;
  const index = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
  track.closest("[data-gallery]")?.querySelectorAll(".dot").forEach((dot, i) => { if (i === index) dot.setAttribute("aria-current", "true"); else dot.removeAttribute("aria-current"); });
}, true);
root.addEventListener("input", onField);
root.addEventListener("change", onField);
root.addEventListener("submit", onSubmit);
document.addEventListener("click", (event) => {
  if (!ui.menu) return;
  if (performance.now() - menuStamp < 30) return;
  if (event.target.closest(".pop, .role")) return;
  ui.menu = null;
  syncMenus();
});
document.addEventListener("keydown", (event) => {
  const dialog = document.querySelector("[data-dialog]");
  if (event.key === "Escape") {
    if (dialog?.dataset.dialog === "welcome") { event.preventDefault(); dismissWelcome(); return; }
    if (dialog?.dataset.dialog === "tour") { event.preventDefault(); endTour(); return; }
    if (dialog?.dataset.dialog === "photos") { event.preventDefault(); ui.lightbox = null; render({ keepScroll: true }); return; }
    if (dialog?.dataset.dialog === "about") { event.preventDefault(); ui.about = false; render({ keepScroll: true, restore: "about-open" }); return; }
    if (ui.menu) { ui.menu = null; syncMenus(); }
    return;
  }
  if (event.key !== "Tab" || !dialog) return;
  const nodes = focusables(dialog);
  if (!nodes.length) return;
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});
function alignNav(navEl) {
  const align = () => {
    const current = navEl.querySelector("[aria-current='page']");
    if (!current) return;
    const max = Math.max(0, navEl.scrollWidth - navEl.clientWidth);
    const delta = current.getBoundingClientRect().left - navEl.getBoundingClientRect().left;
    navEl.scrollLeft = Math.max(0, Math.min(max, navEl.scrollLeft + delta));
  };
  // The arrows sit beside the strip, not on it, so showing one changes the strip's width: settle twice.
  navCue(navEl);
  align();
  navCue(navEl);
  align();
  navCue(navEl);
  clipNav(navEl);
  if (!navEl.dataset.cue) {
    navEl.dataset.cue = "1";
    navEl.addEventListener("scroll", () => { navCue(navEl); clipNav(navEl); }, { passive: true });
  }
}

/** Hides a half-visible tab so no word is cut in two. */
function clipNav(navEl) {
  navEl.style.clipPath = "";
  const view = navEl.getBoundingClientRect();
  let clipLeft = 0;
  let clipRight = 0;
  for (const chip of navEl.querySelectorAll("a")) {
    const rect = chip.getBoundingClientRect();
    if (rect.right <= view.left + 0.5) continue;
    if (rect.left < view.left - 0.5 && rect.right > view.left + 0.5) clipLeft = rect.right - view.left;
    else if (rect.left < view.right - 0.5 && rect.right > view.right + 0.5) {
      clipRight = view.right - rect.left;
      break;
    }
  }
  navEl.style.clipPath = clipLeft > 0.5 || clipRight > 0.5
    ? `inset(0px ${Math.max(0, clipRight)}px 0px ${Math.max(0, clipLeft)}px)`
    : "";
}

/** Shows the little arrows only when there are more menu items off that edge. */
function navCue(navEl) {
  const wrap = navEl.parentElement;
  if (!wrap) return;
  const max = navEl.scrollWidth - navEl.clientWidth;
  const left = wrap.querySelector(".nav-arrow.left");
  const right = wrap.querySelector(".nav-arrow.right");
  if (left) left.hidden = !(navEl.scrollLeft > 4);
  if (right) right.hidden = !(max > 4 && navEl.scrollLeft < max - 4);
}

function armPhotos() {
  document.querySelectorAll(".shot-img").forEach((img) => {
    const ready = () => img.classList.add("is-ready");
    if (img.complete && img.naturalWidth) ready();
    else {
      img.addEventListener("load", ready, { once: true });
      img.addEventListener("error", ready, { once: true });
    }
  });
}

window.addEventListener("hashchange", () => {
  ui.toast = "";
  window.clearTimeout(toastTimer);
  if (routeOf().name !== "listing") stopPlay();
  ui.photoMsg = "";
  render(ui.tour ? { tour: true, top: true } : { top: true });
});
window.addEventListener("resize", () => { if (ui.tour) placeTour(false); });
if (!location.hash) history.replaceState(null, "", "#/");
loadPresenter();
ui.welcome = !tourSeen();
render({ welcome: ui.welcome, focusDialog: ui.welcome });
if (loadNote) toast(loadNote);
photos.pruneExcept(savedPhotoRefs());
window.setInterval(() => {
  updateClocks();
  const sig = signature();
  if (sig !== lastSig && !ui.welcome && !ui.about) render(ui.tour ? { tour: true, keepScroll: true } : { keepScroll: true });
}, 1000);
