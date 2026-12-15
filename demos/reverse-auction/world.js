/**
 * The demo world: about 30 sample shops (sellers), about 80 sample buyers, and their stock.
 * Everything is made from a seeded script, so the same seed always gives the same world.
 * No Math.random() anywhere. All names are invented. Prices are rough estimates for
 * wholesale case or pack prices (ESTIMATES, not quotes) so the demo feels believable.
 * Pictures: the built-in licensed photos and drawn marks only. Items with no photo show a drawn mark.
 */
import { audienceById, buildLinearSchedule, buyerInGeo, buyerMayEnter, roundMoney } from "./engine.js";
import { mulberry32 } from "./sim.js";

export const HOUR = 3600000;

export const PERSONAS = [
  { id: "bargain", label: "Bargain hunter", blurb: "Small bids at low prices. Waits for the price to fall." },
  { id: "stockup", label: "Stock-up buyer", blurb: "Big quantities, near the lowest price." },
  { id: "impulse", label: "Impulse buyer", blurb: "Bids near the starting price and wants it now." },
  { id: "group", label: "Group bidder", blurb: "Small bids in the middle of the range that add up with others." },
];

// [title, brand, model, packaging, unitCost, referencePrice, image]. Estimates.
export const CATALOGUE = {
  Grocery: [
    ["Canola oil, 4 x 4 L", "Goldfield", "GF-4L", "Case of 4 jugs", 26, 38, "oil"],
    ["Rolled oats, 12 x 1 kg", "Hearthmill", "HM-12", "Case of 12 bags", 18, 29, null],
    ["Tomato sauce, 24 cans", "Redvale", "RV-24", "Case of 24 cans", 21, 33, null],
    ["Bottled water, 24 x 500 ml", "Clearbrook", "CB-24", "Case of 24", 5, 9, "bottles"],
    ["Pasta, 20 x 500 g", "Bellaterra", "BT-20", "Case of 20", 14, 23, null],
  ],
  Hardware: [
    ["LED shop lights, 6 pack", "Northbeam", "NB-6", "Box of 6", 70, 115, "lights"],
    ["Paint roller kits", "Brushline", "PR-9", "Kit of 9", 8, 14.5, "paint"],
    ["HVAC filters 16x25", "Airlane", "AF-16", "Carton of 12", 38, 58, "filters"],
    ["Alkaline batteries AA", "Voltwell", "AA-48", "Case of 48", 9, 15, "batteries"],
    ["Work gloves, 12 pairs", "Ridgeline", "RG-12", "Box of 12 pairs", 24, 39, "gloves"],
  ],
  Electronics: [
    ["Wireless earbuds", "Tideline", "TE-20", "Case of 10", 41, 64, "earbuds"],
    ["Over-ear headphones", "Tideline", "TL-40", "Case of 10", 62, 100, "headphones"],
    ["Silicone phone cases", "Tideline", "TC-50", "Box of 50", 2.1, 4.5, "cases"],
    ["USB charging cables, 25", "Plugwell", "PW-25", "Box of 25", 22, 38, null],
    ["Desk lamps", "Brightside", "BL-6", "Case of 6", 18, 29, "lamp"],
  ],
  Kitchen: [
    ["Ceramic mugs", "Hearth & Co", "HM-11", "Case of 24", 9.5, 15, "mugs"],
    ["Steel water bottles", "Harbor", "SS-750", "Case of 24", 6.4, 11, "bottles"],
    ["Enamel tumblers", "Harbor", "ET-12", "Case of 12", 15, 26, "tumbler"],
    ["Dish towels, 36", "Millhouse", "DT-36", "Bundle of 36", 20, 34, "towels"],
    ["Storage containers, 40", "Lidwell", "LW-40", "Carton of 40", 28, 46, null],
  ],
  Office: [
    ["Copy paper, 10 reams", "Millhouse", "CP-10", "Carton of 10 reams", 38, 55, "paper"],
    ["Ballpoint pens, 144", "Inkwell", "IW-144", "Box of 144", 17, 30, null],
    ["Sticky notes, 48", "Stickwell", "SW-48", "Box of 48 pads", 21, 36, null],
    ["Binders, 24", "Fileline", "FL-24", "Carton of 24", 25, 42, null],
    ["Shop towel cases", "Millhouse", "ST-12", "Case of 12 rolls", 22, 34, "towels"],
  ],
  Pet: [
    ["Dog treats, 12 bags", "Pawfield", "PF-12", "Case of 12", 30, 52, null],
    ["Cat litter, 6 x 10 kg", "Softpaw", "SP-6", "Pallet layer of 6", 44, 70, null],
    ["Chew toys, 24", "Pawfield", "PT-24", "Box of 24", 26, 45, null],
    ["Pet bowls, 12", "Lapwell", "LB-12", "Case of 12", 16, 28, "tumbler"],
    ["Bird seed, 8 x 2 kg", "Featherfield", "FF-8", "Case of 8", 25, 41, null],
  ],
  Toys: [
    ["Building blocks, 6 sets", "Brickbarn", "BB-6", "Case of 6 sets", 34, 58, null],
    ["Plush animals, 24", "Cuddlecreek", "CC-24", "Carton of 24", 38, 66, null],
    ["Puzzle sets, 12", "Pieceworks", "PZ-12", "Case of 12", 27, 48, null],
    ["Playing card decks, 72", "Deckhouse", "DH-72", "Box of 72", 20, 35, null],
    ["Crayon packs, 48", "Colorbarn", "CB-48", "Box of 48", 12, 21, null],
  ],
  Beauty: [
    ["Hand cream, 36", "Meadowleaf", "ML-36", "Box of 36", 31, 54, null],
    ["Lip balm, 144", "Meadowleaf", "LB-144", "Display of 144", 40, 72, null],
    ["Shampoo, 12 x 750 ml", "Clearbrook", "CS-12", "Case of 12", 33, 56, "bottles"],
    ["Bar soap, 72", "Birchwood", "BW-72", "Carton of 72", 24, 42, null],
    ["Sunscreen, 24", "Sundial", "SD-24", "Case of 24", 52, 88, null],
  ],
};
const CATEGORY_NAMES = Object.keys(CATALOGUE);

const SHOP_WORDS = ["Prairie", "Coulee", "Birchwood", "Elkhorn", "Sundog", "Wheatland", "Foothills", "Riverbend", "Larch", "Bluestem", "Kestrel", "Saddle", "Ironwood", "Cedar Flats", "Willow Creek", "Harvest", "Stonebridge", "Northfield", "Lakeshore", "Redtail", "Pinecrest", "Silverton", "Aspen Grove", "Badlands", "Maple Lane", "Fieldstone", "Heron", "Timberline", "Hilltop", "Meadow"];
const SHOP_SUFFIX = { Grocery: "Foods", Hardware: "Hardware", Electronics: "Electronics", Kitchen: "Kitchen Supply", Office: "Office Supply", Pet: "Pet Supply", Toys: "Toys", Beauty: "Beauty Supply" };
const FIRST = ["Ava", "Ben", "Cam", "Dana", "Eli", "Fay", "Gus", "Hana", "Ian", "Jules", "Kai", "Lena", "Milo", "Nora", "Omar", "Pia", "Quinn", "Ravi", "Sage", "Tess", "Uma", "Vic", "Wren", "Xavi", "Yara", "Zane", "Abby", "Brent", "Carla", "Dev", "Erin", "Finn", "Gail", "Hugo", "Iris", "Jon", "Kira", "Luc", "Mara", "Ned"];
const LAST = ["Anders", "Bell", "Cho", "Dube", "Ekland", "Fraser", "Gill", "Hart", "Ito", "Jensen", "Klein", "Lund", "Mah", "Nolan", "Olsen", "Park", "Quill", "Reid", "Singh", "Tran", "Unger", "Vogel", "Wong", "Young", "Zhou", "Boyle", "Chan", "Dyck", "Epp", "Friesen"];
const TOWNS = [
  ["Calgary", "Alberta", "T2P"], ["Edmonton", "Alberta", "T5J"], ["Red Deer", "Alberta", "T4N"], ["Lethbridge", "Alberta", "T1J"], ["Medicine Hat", "Alberta", "T1A"], ["Camrose", "Alberta", "T4V"],
  ["Saskatoon", "Saskatchewan", "S7K"], ["Regina", "Saskatchewan", "S4P"], ["Moose Jaw", "Saskatchewan", "S6H"],
  ["Kelowna", "British Columbia", "V1Y"], ["Kamloops", "British Columbia", "V2C"], ["Winnipeg", "Manitoba", "R3C"], ["Brandon", "Manitoba", "R7A"],
];
const SELLER_TYPES = ["wholesaler", "manufacturer", "retailer"];
const AUDIENCE_FOR = { wholesaler: "wh-retail", manufacturer: "mfr-trade", retailer: "ret-individual" };

const int = (rng, a, b) => a + Math.floor(rng() * (b - a + 1));
const pick = (rng, list) => list[Math.floor(rng() * list.length)];

function place(rng) {
  const [city, region, prefix] = pick(rng, TOWNS);
  return { city, region, country: "Canada", postal: `${prefix} ${int(rng, 1, 9)}${String.fromCharCode(65 + int(rng, 0, 25))}${int(rng, 1, 9)}`, address1: `${int(rng, 10, 980)} ${pick(rng, ["Main St", "2nd Avenue", "Railway Ave", "Elm Street", "Centre St", "Park Road", "Industrial Way"])}` };
}

function groundShipping() {
  return [{ id: "ground", name: "Ground", cost: 12, eta: "4–7 days" }];
}

/** A lot made from a product. Used by the world and by the autopilot, so both follow the same rules. */
export function lotFromProduct({ id, product, seller, quantity, start, hours, startPrice, floorPrice, lastCall, stepCount = 3, extra = {} }) {
  const schedule = buildLinearSchedule({ startPrice, floorPrice, stepCount, quantity });
  const audienceId = AUDIENCE_FOR[seller.sellerType] || "wh-retail";
  return {
    id, sellerId: seller.id, title: product.title, manufacturer: product.manufacturer || product.brand, brand: product.brand, model: product.model,
    packaging: product.packaging, description: product.description || product.title, quantity,
    floorPrice: schedule[schedule.length - 1].price, schedule, stepMode: "linear", start, end: start + hours * HOUR, audienceId,
    unitCost: product.unitCost, geo: { countries: ["Canada"], regions: [], cities: [] }, shipping: groundShipping(),
    insuranceRate: 0.02, insuranceMin: 1.5, warranty: "Manufacturer warranty, 1 year, on new sealed goods.", extended: null,
    bonus: { type: "none" }, showPending: true, sku: product.sku, productId: product.id, photos: [...(product.photos || [])],
    lastCall: lastCall || { enabled: true, windowMs: 2 * HOUR, maxUnits: null }, ...extra,
  };
}

export function productFromTemplate(row, { id, sellerId, sku, category, rng }) {
  const [title, brand, model, packaging, unitCost, reference, image] = row;
  const wobble = 0.92 + rng() * 0.16;
  return {
    id, sellerId, sku, title, brand, manufacturer: brand, model, packaging, category,
    description: `${title}. Sample product, new and sealed.`, unitCost: roundMoney(unitCost * wobble), referencePrice: roundMoney(reference * wobble),
    onHand: int(rng, 6, 30) * 10, photos: image ? [`img:${image}`] : [], createdAt: 0,
  };
}

function makeShop(rng, index, now) {
  const category = CATEGORY_NAMES[index % CATEGORY_NAMES.length];
  const type = SELLER_TYPES[index % SELLER_TYPES.length];
  const code = `S${String(index + 1).padStart(2, "0")}`;
  const user = {
    id: `w-${code.toLowerCase()}`, switchable: false, simulated: true, role: "seller", sellerType: type,
    name: `${pick(rng, FIRST)} ${pick(rng, LAST)}`, company: `${SHOP_WORDS[index % SHOP_WORDS.length]} ${SHOP_SUFFIX[category]}`,
    approved: true, address2: "", ...place(rng), shop: true, category,
  };
  const items = CATALOGUE[category];
  const products = items.slice(0, int(rng, 4, items.length)).map((row, i) =>
    productFromTemplate(row, { id: `wp-${code.toLowerCase()}-${i + 1}`, sellerId: user.id, sku: `${code}-${String(i + 1).padStart(3, "0")}`, category, rng }));
  for (const product of products) product.createdAt = now;
  return { user, products };
}

export function makeBuyers({ rng, count, serial = 0, mix = null }) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const n = serial + i + 1;
    const r = rng();
    const buyerType = r < 0.56 ? "retailer" : r < 0.88 ? "individual" : "wholesaler";
    const persona = mix && mix !== "mixed" ? mix : PERSONAS[Math.floor(rng() * PERSONAS.length)].id;
    const first = pick(rng, FIRST);
    const last = pick(rng, LAST);
    out.push({
      id: `w-b${String(n).padStart(3, "0")}`, switchable: false, simulated: true, role: "buyer", buyerType, persona,
      activity: roundMoney(0.5 + rng()), name: `${first} ${last}`,
      company: buyerType === "individual" ? "Individual" : `${last} ${pick(rng, ["Supply", "Trading", "Goods", "Mercantile", "General Store"])}`,
      approved: true, address2: "", ...place(rng),
    });
  }
  return out;
}

/**
 * New bids on one lot for one hour of sample demand. Each eligible buyer has a small chance to bid,
 * and what they bid depends on their persona. Deterministic for a given rng.
 */
export function personaBids({ listing, buyers, taken, rng, demand = 1, now, nextId }) {
  const start = listing.schedule[0].price;
  const floor = listing.floorPrice;
  const Q = listing.quantity;
  const audience = audienceById(listing.audienceId);
  const out = [];
  if (!audience) return out;
  for (const buyer of buyers) {
    if (taken.has(buyer.id) || !buyerMayEnter(listing.audienceId, buyer.buyerType) || !buyerInGeo(listing.geo, buyer)) continue;
    if (rng() >= 0.016 * demand * (buyer.activity || 1)) continue;
    let quantity;
    let maxPrice;
    if (buyer.persona === "stockup") { quantity = int(rng, Math.max(2, Math.round(Q * 0.2)), Math.max(3, Math.round(Q * 0.5))); maxPrice = floor * (1 + rng() * 0.12); }
    else if (buyer.persona === "impulse") { quantity = int(rng, 1, 3); maxPrice = start * (0.96 + rng() * 0.04); }
    else if (buyer.persona === "group") { quantity = int(rng, 1, Math.max(2, Math.round(Q * 0.15))); maxPrice = floor + (start - floor) * (0.3 + rng() * 0.4); }
    else { quantity = int(rng, 1, Math.max(1, Math.round(Q * 0.1))); maxPrice = floor * (1 + rng() * 0.1); }
    taken.add(buyer.id);
    out.push({
      id: `wb-${nextId()}`, listingId: listing.id, userId: buyer.id, quantity: Math.min(quantity, Q), maxPrice: roundMoney(Math.max(floor, maxPrice)),
      time: now, shippingMethodId: listing.shipping[0].id, extendedWarranty: false, simulated: true,
    });
  }
  return out;
}

/**
 * Builds the whole world. Returns plain arrays to add to a state:
 * { users, products, listings, bids, serial }. Shops hold 4 to 5 products each and the first
 * product of every shop (and the second one for some) has a lot already running.
 */
export function buildWorld({ seed = 7, now, shops = 30, buyers = 80 }) {
  const rng = mulberry32(seed);
  const users = [];
  const products = [];
  const listings = [];
  const bids = [];
  let serial = 0;
  const nextId = () => { serial += 1; return serial.toString(36); };
  const buyerRows = makeBuyers({ rng, count: buyers });
  for (let i = 0; i < shops; i += 1) {
    const shop = makeShop(rng, i, now);
    users.push(shop.user);
    products.push(...shop.products);
    const lots = i < 10 ? 2 : 1;
    shop.products.slice(0, lots).forEach((product, n) => {
      const hours = pick(rng, [24, 36, 48]);
      const frac = n === 1 ? -0.1 - rng() * 0.3 : 0.1 + rng() * 0.8;
      const start = Math.round(now - frac * hours * HOUR);
      const quantity = Math.min(product.onHand, pick(rng, [10, 12, 20, 24, 30, 40]));
      const startPrice = roundMoney(product.referencePrice * 1.2);
      const floorPrice = roundMoney(Math.max(product.referencePrice * 0.85, product.unitCost * 1.1));
      const listing = lotFromProduct({ id: `wl-${shop.user.id.slice(2)}-${n + 1}`, product, seller: shop.user, quantity, start, hours, startPrice, floorPrice, extra: { sim: true } });
      listings.push(listing);
      const taken = new Set();
      for (let h = 0; start + h * HOUR <= now && h < hours; h += 1) {
        bids.push(...personaBids({ listing, buyers: buyerRows, taken, rng, demand: 1, now: start + h * HOUR, nextId }));
      }
    });
  }
  users.push(...buyerRows);
  return { users, products, listings, bids, serial };
}

/** A starter store for the Test Lab: one empty shop with 8 products and no lots. */
export function buildStarterStore({ seed, serial, now }) {
  const rng = mulberry32((seed * 7919 + serial) >>> 0);
  const category = CATEGORY_NAMES[serial % CATEGORY_NAMES.length];
  const user = {
    id: `lab-store-${serial}`, switchable: false, simulated: false, role: "seller", sellerType: "wholesaler",
    name: "You, the store owner", company: `My test store ${serial}`, approved: true, address2: "", ...place(rng), shop: true, category,
  };
  const other = CATEGORY_NAMES[(serial + 3) % CATEGORY_NAMES.length];
  const rows = [...CATALOGUE[category], ...CATALOGUE[other].slice(0, 3)];
  const products = rows.map((row, i) => productFromTemplate(row, { id: `lp-${serial}-${i + 1}`, sellerId: user.id, sku: `TEST${serial}-${String(i + 1).padStart(3, "0")}`, category, rng }));
  for (const product of products) product.createdAt = now;
  return { user, products };
}
