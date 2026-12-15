/**
 * Manufacturer product details, like the section under an Amazon listing:
 * about-this-item bullets, a spec table, what is in the box, and a link to the maker's page.
 * Details a seller typed win. Without them the demo shows sample details made up from the product.
 * Everything here is invented sample text for fictional products.
 */

const KINDS = [
  [/earbud/i, { bullets: ["Wireless Bluetooth connection with a short pairing step", "Up to 6 hours of listening per charge, more from the charging case", "Touch controls for play, pause and calls", "Light and small enough for a pocket"], specs: [["Connection", "Bluetooth, wireless"], ["Battery (earbuds)", "About 6 hours"], ["Case charging", "USB-C"], ["Colour", "White"]], box: ["Earbuds, left and right", "Charging case", "USB-C cable", "Three sizes of ear tips", "Quick start card"] }],
  [/headphone/i, { bullets: ["Over-ear cushions for long listening", "Wireless Bluetooth with a wired backup cable", "Up to 30 hours of playback per charge", "Folds flat for a bag"], specs: [["Connection", "Bluetooth and 3.5 mm cable"], ["Battery", "About 30 hours"], ["Weight", "About 250 g"], ["Colour", "Black"]], box: ["Headphones", "Carry pouch", "Charging cable", "Audio cable", "Warranty card"] }],
  [/glove/i, { bullets: ["Powder-free nitrile, no latex", "Textured fingertips for a better grip", "Fits either hand", "Sold by the box for shops and clinics"], specs: [["Material", "Nitrile"], ["Powder", "Powder-free"], ["Sizes", "S, M, L, XL"], ["Colour", "Blue"]], box: ["Boxes of gloves, as listed"] }],
  [/light|lamp/i, { bullets: ["LED light for shops, garages and warehouses", "Bright, even light with low power use", "Simple mounting, hardware included", "Rated for indoor use"], specs: [["Light source", "LED"], ["Colour temperature", "5000 K, daylight"], ["Mounting", "Chain or surface"], ["Use", "Indoor"]], box: ["Light fixtures", "Mounting hardware", "Instruction sheet"] }],
  [/paper/i, { bullets: ["Bright white copy paper", "Runs through office printers and copiers", "Acid-free so it lasts", "Packed in reams, ready to shelve"], specs: [["Size", "Letter, 8.5 x 11 in"], ["Weight", "20 lb"], ["Brightness", "92"], ["Sheets per ream", "500"]], box: ["Reams of paper, as listed"] }],
  [/oil|sauce|oats|pasta|grocery|water/i, { bullets: ["Packed in shop-ready cases", "Sealed packaging, date marked on the case", "Store in a cool, dry place", "Sold by the case"], specs: [["Storage", "Cool and dry"], ["Case", "Sealed"], ["Shelf life", "See the date on the case"], ["Origin", "Sample listing"]], box: ["Sealed case, as listed"] }],
  [/batter/i, { bullets: ["Long-lasting alkaline cells", "Fresh stock with a date on the pack", "Fits remotes, toys, torches and clocks", "Sold by the case for shops"], specs: [["Type", "Alkaline"], ["Size", "AA"], ["Voltage", "1.5 V"], ["Shelf life", "Several years sealed"]], box: ["Packs of batteries, as listed"] }],
  [/bottle|tumbler|mug/i, { bullets: ["Easy to clean, dishwasher safe", "Leak-resistant lid", "Keeps drinks hot or cold for hours", "Fits most cup holders"], specs: [["Material", "Stainless steel or ceramic"], ["Lid", "Leak-resistant"], ["Care", "Dishwasher safe"], ["Colour", "As shown"]], box: ["Drinkware items", "Lids", "Care card"] }],
  [/filter/i, { bullets: ["Pleated filter that traps dust and pollen", "Fits standard furnace and air-handler frames", "Replace every 3 months", "Sold by the carton"], specs: [["Type", "Pleated"], ["Rating", "MERV 8"], ["Frame", "Cardboard"], ["Change every", "3 months"]], box: ["Filters, as listed"] }],
  [/paint|roller/i, { bullets: ["Roller kits for walls and ceilings", "Covers evenly with little splatter", "Cleans up with water for water-based paint", "Sold by the kit"], specs: [["Covers", "Walls and ceilings"], ["Nap", "10 mm"], ["Clean-up", "Water"], ["Kit", "Roller, frame, tray"]], box: ["Roller", "Frame", "Tray"] }],
  [/towel/i, { bullets: ["Strong, absorbent shop towels", "Tear to the size you need", "Good for the shop, garage and kitchen", "Sold by the case of rolls"], specs: [["Ply", "2"], ["Sheets per roll", "100"], ["Colour", "White"], ["Use", "Shop and kitchen"]], box: ["Rolls of towels, as listed"] }],
  [/case|cover/i, { bullets: ["Slim case that protects from drops", "Raised edge guards the screen", "Easy to fit and take off", "Sold by the case for shops"], specs: [["Material", "Flexible TPU"], ["Finish", "Matte"], ["Fit", "As labelled on the pack"], ["Colours", "Assorted"]], box: ["Phone cases, as listed"] }],
];
const GENERAL = { bullets: ["Sold in the pack size shown on the listing", "Sealed retail packaging", "Shipped by the seller with tracking", "Ask the seller about warranty terms"], specs: [["Condition", "New"], ["Pack", "As listed"], ["Warranty", "See the warranty line"], ["Sold by", "The seller"]], box: ["Items as listed"] };

const slug = (text) => String(text || "item").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "item";

export function defaultDetails(item) {
  const text = [item.title, item.category, item.model].join(" ");
  const kind = (KINDS.find(([pattern]) => pattern.test(text)) || [null, GENERAL])[1];
  const specs = [["Brand", item.brand || "See listing"], ["Model", item.model || "See listing"], ["Pack", item.packaging || "See listing"], ...kind.specs];
  return {
    bullets: [...kind.bullets],
    specs,
    inBox: [...kind.box],
    link: item.brand ? "https://www." + slug(item.brand) + ".example/" + slug(item.model || item.title) : "",
    sample: true,
  };
}

const text = (value) => String(value ?? "").trim();

/** Details a seller typed, cleaned. Empty when nothing was typed. */
export function cleanDetails(raw) {
  const d = raw && typeof raw === "object" ? raw : {};
  const bullets = (Array.isArray(d.bullets) ? d.bullets : []).map(text).filter(Boolean).slice(0, 12);
  const specs = (Array.isArray(d.specs) ? d.specs : []).map((row) => [text(row && row[0]), text(row && row[1])]).filter((row) => row[0] && row[1]).slice(0, 30);
  const inBox = (Array.isArray(d.inBox) ? d.inBox : []).map(text).filter(Boolean).slice(0, 12);
  const link = safeLink(d.link);
  return { bullets, specs, inBox, link };
}

export function hasDetails(d) {
  return !!d && (d.bullets.length || d.specs.length || d.inBox.length || d.link);
}

/** Only http and https links. Anything else is dropped. */
export function safeLink(value) {
  const raw = text(value);
  if (!raw) return "";
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch (err) {
    return "";
  }
}

/** What the lot page shows: the seller's details, or sample details made up from the item. */
export function detailsFor(item) {
  const own = cleanDetails(item.details);
  return hasDetails(own) ? { ...own, sample: false } : defaultDetails(item);
}

/** Form text <-> lists. One line per bullet. Specs are "Name: value" per line. */
export const linesToList = (value) => String(value ?? "").split(/\r?\n/).map(text).filter(Boolean);
export function linesToSpecs(value) {
  return linesToList(value).map((line) => {
    const at = line.indexOf(":");
    return at > 0 ? [text(line.slice(0, at)), text(line.slice(at + 1))] : [line, ""];
  }).filter((row) => row[0] && row[1]);
}
export const specsToLines = (specs) => (specs || []).map((row) => row[0] + ": " + row[1]).join("\n");

/** CSV cells: bullets and box items split on |, specs as Name=Value|Name=Value. */
export function detailsFromCsv({ about_bullets = "", specs = "", in_the_box = "", manufacturer_url = "" }) {
  const split = (value) => String(value ?? "").split(/(?<!\\)\|/).map((part) => text(part.replaceAll("\\|", "|"))).filter(Boolean);
  const pairs = split(specs).map((part) => {
    const at = part.indexOf("=");
    return at > 0 ? [text(part.slice(0, at)), text(part.slice(at + 1))] : [part, ""];
  });
  const warnings = [];
  if (pairs.some((row) => !row[1])) warnings.push("A spec needs a name and a value like Weight=250 g. Those without a value were skipped.");
  const link = safeLink(manufacturer_url);
  if (text(manufacturer_url) && !link) warnings.push("manufacturer_url must start with http:// or https://. It was left out.");
  return { details: cleanDetails({ bullets: split(about_bullets), specs: pairs, inBox: split(in_the_box), link }), warnings };
}
const pipe = (value) => String(value ?? "").replaceAll("|", "\\|");
export const detailsToCsv = (d) => ({
  about_bullets: (d?.bullets || []).map(pipe).join("|"), specs: (d?.specs || []).map((row) => pipe(row[0]) + "=" + pipe(row[1])).join("|"),
  in_the_box: (d?.inBox || []).map(pipe).join("|"), manufacturer_url: d?.link || "",
});
