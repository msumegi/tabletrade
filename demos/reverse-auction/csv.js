/**
 * Product CSV: parse, check every row, and write back out. Runs in the browser,
 * nothing is sent anywhere. Pure, so it is tested in Node.
 */
import { detailsFromCsv, detailsToCsv, hasDetails } from "./productinfo.js";

export const PRODUCT_COLUMNS = ["sku", "title", "brand", "manufacturer", "model", "packaging", "qty_on_hand", "unit_cost", "reference_price", "image_file_or_url", "category", "description", "about_bullets", "specs", "in_the_box", "manufacturer_url"];
const REQUIRED = ["sku", "title"];
/** More than this many data rows is too big for this browser-only demo. */
export const MAX_ROWS = 2000;
const SKU_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._\-\/]{0,39}$/;

/** RFC-style CSV: quoted fields, doubled quotes, commas and line breaks inside quotes, BOM. */
export function parseCsv(text) {
  const src = String(text ?? "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i += 1;
      row.push(field); field = "";
      rows.push(row); row = [];
    } else field += ch;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter((cells) => cells.some((cell) => String(cell).trim() !== ""));
}

function number(raw, label, errors, { integer = false, required = false } = {}) {
  const text = String(raw ?? "").trim().replace(/^\$/, "");
  if (text === "") {
    if (required) errors.push(`${label} is missing.`);
    return null;
  }
  // Plain decimal digits only: "0x10", "1e3", "-5" and "1,000" are not accepted.
  if (!/^\d+(\.\d+)?$/.test(text)) { errors.push(`${label} must be a plain number like 12 or 6.50 (got "${text}").`); return null; }
  const n = Number(text);
  if (integer && !Number.isInteger(n)) { errors.push(`${label} must be a whole number (got "${text}").`); return null; }
  return n;
}

/**
 * Turn CSV text into a preview: one entry per data row with its product and any errors.
 * existingSkus are the seller's SKUs already saved. knownImages are the built-in picture names.
 */
export function productRowsFromCsv(text, { existingSkus = [], knownImages = [] } = {}) {
  const table = parseCsv(text);
  if (!table.length) return { headerErrors: ["The file is empty. Download the template to see the columns, then fill it in and choose it again."], unknownColumns: [], rows: [], valid: 0, totalRows: 0, skippedRows: 0 };
  const header = table[0].map((cell) => String(cell).trim().toLowerCase());
  const headerErrors = REQUIRED.filter((name) => !header.includes(name)).map((name) => `The first row needs a "${name}" column.`);
  if (headerErrors.length && header.length === 1 && /[;\t]/.test(header[0])) headerErrors.push("This looks like a file with semicolons or tabs between the columns. Save it again as a comma-separated CSV.");
  const unknownColumns = header.filter((name) => name && !PRODUCT_COLUMNS.includes(name));
  const taken = new Set(existingSkus.map((sku) => String(sku).toLowerCase()));
  const seen = new Map();
  const rows = [];
  const totalRows = table.length - 1;
  const skippedRows = Math.max(0, totalRows - MAX_ROWS);
  if (headerErrors.length) return { headerErrors, unknownColumns, rows, valid: 0, totalRows, skippedRows: 0 };
  table.slice(1, MAX_ROWS + 1).forEach((cells, index) => {
    const get = (name) => {
      const at = header.indexOf(name);
      return at >= 0 ? String(cells[at] ?? "").trim() : "";
    };
    const errors = [];
    const warnings = [];
    const extra = cells.slice(header.length).filter((cell) => String(cell).trim() !== "");
    if (extra.length) warnings.push(`This row has ${extra.length} more ${extra.length === 1 ? "cell" : "cells"} than the first row has columns (${extra.map((cell) => `"${String(cell).trim().slice(0, 20)}"`).join(", ")}). ${extra.length === 1 ? "It was" : "They were"} ignored. Check for a stray comma.`);
    const sku = get("sku");
    if (!sku) errors.push("SKU is missing.");
    else if (!SKU_PATTERN.test(sku)) errors.push(`SKU "${sku}" can use letters, numbers and - _ . / only (up to 40).`);
    else if (seen.has(sku.toLowerCase())) errors.push(`Duplicate SKU "${sku}" (also on row ${seen.get(sku.toLowerCase())}).`);
    else if (taken.has(sku.toLowerCase())) errors.push(`SKU "${sku}" is already in your products.`);
    if (sku) seen.set(sku.toLowerCase(), index + 2);
    const title = get("title");
    if (!title) errors.push("Title is missing.");
    const onHand = number(get("qty_on_hand"), "qty_on_hand", errors, { integer: true });
    const unitCost = number(get("unit_cost"), "unit_cost", errors);
    const referencePrice = number(get("reference_price"), "reference_price", errors);
    const image = get("image_file_or_url");
    let photos = [];
    if (image) {
      const key = image.toLowerCase().replace(/\.(webp|jpe?g|png|avif)$/, "");
      if (knownImages.includes(key)) photos = [`img:${key}`];
      else warnings.push(`Picture "${image}" is not loaded here. Add the photo on the product afterwards.`);
    }
    const info = detailsFromCsv({ about_bullets: get("about_bullets"), specs: get("specs"), in_the_box: get("in_the_box"), manufacturer_url: get("manufacturer_url") });
    warnings.push(...info.warnings);
    rows.push({
      line: index + 2,
      errors,
      warnings,
      product: {
        sku, title, brand: get("brand"), manufacturer: get("manufacturer"), model: get("model"), packaging: get("packaging"),
        category: get("category"), description: get("description"), ...(hasDetails(info.details) ? { details: info.details } : {}), onHand: onHand ?? 0, unitCost: unitCost ?? 0, referencePrice: referencePrice ?? 0, photos,
      },
    });
  });
  return { headerErrors, unknownColumns, rows, valid: rows.filter((row) => !row.errors.length).length, totalRows, skippedRows };
}

function cell(value) {
  const text = String(value ?? "");
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function productsToCsv(products) {
  const lines = [PRODUCT_COLUMNS.join(",")];
  for (const p of products) {
    const image = (p.photos || []).find((ref) => String(ref).startsWith("img:"));
    lines.push([p.sku, p.title, p.brand, p.manufacturer, p.model, p.packaging, p.onHand, p.unitCost, p.referencePrice, image ? String(image).slice(4) : "", p.category, p.description, ...Object.values(detailsToCsv(p.details))].map(cell).join(","));
  }
  return lines.join("\n") + "\n";
}

export function templateCsv() {
  return PRODUCT_COLUMNS.join(",") + "\nDEMO-001,Sample product title,Brand,Maker,Model 1,Case of 12,48,6.50,9.99,,Kitchen,A sentence about the product.,First bullet|Second bullet,Weight=250 g|Colour=Blue,Product|Cable,https://www.example.com/product\n";
}
