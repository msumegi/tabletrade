/**
 * Products and stock. A product is a seller's own SKU. Lots are made from a
 * product, and the stock ledger is worked out from the lots, never stored.
 */
import { roundMoney } from "./engine.js";

export function cleanSku(value) {
  return String(value ?? "").trim();
}

export function sameSku(a, b) {
  return cleanSku(a).toLowerCase() === cleanSku(b).toLowerCase();
}

/**
 * received: units the seller entered. inLots: units in lots not closed yet.
 * sold: units sold in closed lots (first round plus last call). returned: unsold units that
 * came back from closed lots. available: what can still go into a new lot.
 * `soldOf(listing)` gives the units sold in a closed lot; `isClosed(listing)` says if it has closed.
 */
export function stockLedger({ product, listings, soldOf, isClosed }) {
  let inLots = 0;
  let sold = 0;
  let returned = 0;
  for (const listing of listings) {
    if (listing.productId !== product.id) continue;
    if (!isClosed(listing)) inLots += Math.floor(Number(listing.quantity) || 0);
    else {
      const units = Math.max(0, Math.min(Math.floor(Number(soldOf(listing)) || 0), listing.quantity));
      sold += units;
      returned += listing.quantity - units;
    }
  }
  const received = Math.max(0, Math.floor(Number(product.onHand) || 0));
  return { received, inLots, sold, returned, available: Math.max(0, received - inLots - sold) };
}

/** Start and floor suggestions for a product, labelled as suggestions on screen. */
export function suggestPrices(product) {
  const ref = Number(product.referencePrice) || 0;
  const cost = Number(product.unitCost) || 0;
  if (ref <= 0) return null;
  const floor = roundMoney(Math.max(ref * 0.85, cost * 1.1));
  const start = roundMoney(Math.max(ref * 1.2, floor + 1));
  return { startPrice: start, floorPrice: floor };
}

/** Fields a new lot takes from its product. */
export function draftFromProduct(product, ledger) {
  const prices = suggestPrices(product);
  return {
    productId: product.id,
    title: product.title,
    brand: product.brand,
    manufacturer: product.manufacturer,
    model: product.model,
    packaging: product.packaging,
    description: product.description || "",
    ...(product.details ? { details: product.details } : {}),
    unitCost: product.unitCost || product.unitCost === 0 ? product.unitCost : "",
    quantity: Math.max(1, Math.min(ledger.available, 10)),
    ...(prices || {}),
  };
}

export function validateProduct(form, { sellerId, products, selfId = null }) {
  const errors = [];
  const sku = cleanSku(form.sku);
  if (!sku) errors.push("Add a SKU. It is your own code for this product.");
  else if (!/^[A-Za-z0-9][A-Za-z0-9._\-\/]{0,39}$/.test(sku)) errors.push("A SKU can use letters, numbers and - _ . / only, up to 40 characters.");
  else if (products.some((row) => row.sellerId === sellerId && row.id !== selfId && sameSku(row.sku, sku))) errors.push(`You already have a product with the SKU ${sku}.`);
  if (!String(form.title ?? "").trim()) errors.push("Add a title.");
  for (const [key, label] of [["onHand", "Units on hand"], ["unitCost", "Unit cost"], ["referencePrice", "Reference price"]]) {
    const raw = String(form[key] ?? "").trim();
    if (raw !== "" && !(Number(raw) >= 0)) errors.push(`${label} must be a number, 0 or more.`);
  }
  if (String(form.onHand ?? "").trim() !== "" && !Number.isInteger(Number(form.onHand))) errors.push("Units on hand must be a whole number.");
  return errors;
}
