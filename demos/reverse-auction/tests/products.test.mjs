import assert from "node:assert/strict";
import test from "node:test";
import { PRODUCT_COLUMNS, parseCsv, productRowsFromCsv, productsToCsv, templateCsv } from "../csv.js";
import { draftFromProduct, stockLedger, suggestPrices, validateProduct } from "../catalog.js";
import { createSeed } from "../seed.js";
import { clearBook } from "../engine.js";
import { readFileSync } from "node:fs";

const HEADER = PRODUCT_COLUMNS.join(",");
const images = ["towels", "mugs", "bottles"];

test("parseCsv handles quotes, commas and line breaks inside quotes, CRLF and a BOM", () => {
  const rows = parseCsv('\uFEFFa,b\r\n"x, y","say ""hi"""\r\n"line\nbreak",z\n\n');
  assert.deepEqual(rows, [["a", "b"], ["x, y", 'say "hi"'], ["line\nbreak", "z"]]);
});

test("a good file previews with no errors and keeps its numbers", () => {
  const text = HEADER + "\nTOW-12,Shop towels,Millhouse,Millhouse Paper,ST-12,Case of 12,48,6.5,9.99,towels,Cleaning\n";
  const out = productRowsFromCsv(text, { knownImages: images });
  assert.equal(out.valid, 1);
  assert.deepEqual(out.rows[0].errors, []);
  const p = out.rows[0].product;
  assert.deepEqual([p.sku, p.onHand, p.unitCost, p.referencePrice, p.photos], ["TOW-12", 48, 6.5, 9.99, ["img:towels"]]);
});

test("row errors: missing SKU or title, duplicate SKU, SKU already saved, bad numbers", () => {
  const text = [HEADER,
    ",No sku,,,,,1,1,1,,",
    "A-1,,,,,,1,1,1,,",
    "A-2,First,,,,,5,2,3,,",
    "a-2,Second with same sku,,,,,5,2,3,,",
    "OLD-1,Already there,,,,,5,2,3,,",
    "B-1,Bad numbers,,,,,ten,-4,abc,,",
    "B 2,Bad sku,,,,,1,1,1,,",
    "C-1,Half unit,,,,,1.5,1,1,,",
    "OK-1,Fine,,,,,3,1,2,,",
  ].join("\n");
  const out = productRowsFromCsv(text, { existingSkus: ["old-1"] });
  const msgs = out.rows.map((row) => row.errors.join(" | "));
  assert.match(msgs[0], /SKU is missing/);
  assert.match(msgs[1], /Title is missing/);
  assert.equal(msgs[2], "");
  assert.match(msgs[3], /Duplicate SKU/);
  assert.match(msgs[4], /already in your products/);
  assert.match(msgs[5], /qty_on_hand must be a plain number/);
  assert.match(msgs[5], /unit_cost must be a plain number/);
  assert.match(msgs[5], /reference_price must be a plain number/);
  assert.match(msgs[6], /letters, numbers/);
  assert.match(msgs[7], /whole number/);
  assert.equal(msgs[8], "");
  assert.equal(out.valid, 2);
  assert.equal(out.rows[3].line, 5, "line numbers match the file");
});

test("a file with no sku or title column is refused with a plain message", () => {
  const out = productRowsFromCsv("name,price\nx,1\n");
  assert.equal(out.valid, 0);
  assert.equal(out.headerErrors.length, 2);
  assert.match(productRowsFromCsv("").headerErrors[0], /The file is empty/);
});

test("an unknown picture gives a warning, not an error, and unknown columns are listed", () => {
  const out = productRowsFromCsv("sku,title,image_file_or_url,colour\nX-1,Thing,https://example.com/a.jpg,red\n", { knownImages: images });
  assert.equal(out.valid, 1);
  assert.match(out.rows[0].warnings[0], /not loaded here/);
  assert.deepEqual(out.unknownColumns, ["colour"]);
});

test("the sample file in the repo has 12 clean rows, and the template parses", () => {
  const text = readFileSync(new URL("../sample/products.csv", import.meta.url), "utf8");
  const out = productRowsFromCsv(text, { knownImages: ["towels", "gloves", "lights", "paint", "cases", "batteries", "oil", "filters", "paper", "bottles", "mugs", "lamp", "tumbler", "earbuds", "headphones"] });
  assert.equal(out.rows.length, 12);
  assert.equal(out.valid, 12, JSON.stringify(out.rows.filter((r) => r.errors.length)));
  assert.equal(productRowsFromCsv(templateCsv()).valid, 1);
});

test("export then import gives the same products back", () => {
  const products = createSeed(1_700_000_000_000).products;
  const csv = productsToCsv(products);
  const back = productRowsFromCsv(csv, { knownImages: images.concat(["gloves", "lights", "paint", "cases", "batteries", "oil", "filters", "paper", "lamp", "tumbler", "earbuds", "headphones"]) });
  assert.equal(back.valid, products.length);
  assert.equal(back.rows[0].product.sku, products[0].sku);
  assert.equal(back.rows[0].product.title, products[0].title);
  assert.equal(productsToCsv([{ sku: "Q-1", title: 'A "quoted", title', onHand: 1, unitCost: 1, referencePrice: 1, photos: [] }]).split("\n")[1].startsWith('Q-1,"A ""quoted"", title"'), true);
});

test("stock ledger: lots in flight, sold, returned and what is left to list", () => {
  const product = { id: "p1", onHand: 100 };
  const listings = [
    { id: "a", productId: "p1", quantity: 20 },
    { id: "b", productId: "p1", quantity: 30 },
    { id: "c", productId: "p1", quantity: 10 },
    { id: "z", productId: "other", quantity: 99 },
  ];
  const sold = { b: 22, c: 10 };
  const ledger = stockLedger({ product, listings, soldOf: (l) => sold[l.id] ?? 0, isClosed: (l) => l.id !== "a" });
  assert.deepEqual(ledger, { received: 100, inLots: 20, sold: 32, returned: 8, available: 48 });
  assert.equal(stockLedger({ product: { id: "p1", onHand: 5 }, listings, soldOf: () => 0, isClosed: () => false }).available, 0, "never below zero");
});

test("a lot started from a product takes its fields, a sensible quantity and suggested prices", () => {
  const product = { id: "p1", sku: "S-1", title: "Towels", brand: "B", manufacturer: "M", model: "X", packaging: "Case", unitCost: 6, referencePrice: 10, onHand: 40 };
  const draft = draftFromProduct(product, { available: 40 });
  assert.equal(draft.productId, "p1");
  assert.equal(draft.quantity, 10);
  assert.ok(draft.floorPrice >= 6.6 && draft.floorPrice < draft.startPrice);
  assert.equal(draftFromProduct(product, { available: 4 }).quantity, 4);
  assert.equal(suggestPrices({ referencePrice: 0 }), null);
});

test("product form checks: SKU needed, unique for the seller, numbers sane", () => {
  const products = [{ id: "p1", sellerId: "s1", sku: "ABC-1" }, { id: "p9", sellerId: "s2", sku: "XYZ" }];
  assert.deepEqual(validateProduct({ sku: "NEW-1", title: "T", onHand: "5" }, { sellerId: "s1", products }), []);
  assert.match(validateProduct({ sku: "abc-1", title: "T" }, { sellerId: "s1", products })[0], /already have/);
  assert.deepEqual(validateProduct({ sku: "abc-1", title: "T" }, { sellerId: "s1", products, selfId: "p1" }), [], "editing keeps its own SKU");
  assert.deepEqual(validateProduct({ sku: "XYZ", title: "T" }, { sellerId: "s1", products }), [], "another seller's SKU is theirs");
  assert.equal(validateProduct({ sku: "", title: "" }, { sellerId: "s1", products }).length, 2);
  assert.match(validateProduct({ sku: "A", title: "T", onHand: "2.5" }, { sellerId: "s1", products })[0], /whole number/);
});

test("the sample wholesaler has products for each lot, and the lot carries the product's SKU", () => {
  const seed = createSeed(1_700_000_000_000);
  const mine = seed.listings.filter((row) => row.sellerId === "u-morgan");
  assert.ok(mine.length >= 8);
  for (const lot of mine) {
    const product = seed.products.find((row) => row.id === lot.productId);
    assert.ok(product, lot.id);
    assert.equal(lot.sku, product.sku);
  }
  assert.ok(seed.products.filter((p) => !seed.listings.some((l) => l.productId === p.id)).length >= 3, "some products have no lot yet");
  const skus = seed.products.map((p) => p.sku.toLowerCase());
  assert.equal(new Set(skus).size, skus.length);
  const call = seed.listings.find((row) => row.id === "lot-lastcall");
  const ledger = stockLedger({
    product: seed.products.find((p) => p.id === call.productId),
    listings: seed.listings,
    soldOf: () => 0,
    isClosed: () => false,
  });
  assert.equal(ledger.inLots, 10);
  assert.ok(ledger.available > 0);
  assert.ok(clearBook({ quantity: call.quantity, schedule: call.schedule, bids: seed.bids.filter((b) => b.listingId === call.id) }).units === 7);
});

import { MAX_ROWS } from "../csv.js";

const head = "sku,title,qty_on_hand,unit_cost";

test("every bad row is returned, in file order, with its row number and a plain reason", () => {
  const lines = [head];
  for (let i = 1; i <= 300; i += 1) lines.push(i === 150 || i === 280 ? `SKU-${i},Thing ${i},abc,2` : `SKU-${i},Thing ${i},5,2`);
  const out = productRowsFromCsv(lines.join("\n"));
  const bad = out.rows.filter((row) => row.errors.length);
  assert.equal(out.rows.length, 300);
  assert.deepEqual(bad.map((row) => row.line), [151, 281], "row numbers count the column-names row as row 1");
  assert.ok(bad.every((row) => /qty_on_hand must be a plain number/.test(row.errors[0])));
  assert.equal(out.valid, 298);
});

test("numbers are plain decimals only: no hex, exponents, negatives or thousands commas", () => {
  for (const bad of ["0x10", "1e3", "-5", "1,000", "Infinity", "5.", ".5", "1_000"]) {
    const out = productRowsFromCsv(`${head}\nA-1,Thing,1,"${bad}"`);
    assert.equal(out.rows[0].errors.length, 1, bad);
  }
  for (const ok of ["12", "6.50", "$6.50", "0", "0.99"]) {
    const out = productRowsFromCsv(`${head}\nA-1,Thing,1,${ok}`);
    assert.deepEqual(out.rows[0].errors, [], ok);
  }
  assert.equal(productRowsFromCsv(`${head}\nA-1,Thing,1.5,2`).rows[0].errors.length, 1, "whole units only");
});

test("an empty file, a semicolon file and extra cells each say so plainly", () => {
  assert.match(productRowsFromCsv("").headerErrors[0], /empty/);
  assert.match(productRowsFromCsv("  \n \n").headerErrors[0], /empty/);
  const semi = productRowsFromCsv("sku;title\nA-1;Thing");
  assert.ok(semi.headerErrors.some((e) => /semicolons or tabs/.test(e)));
  const extra = productRowsFromCsv(`${head}\nA-1,Thing,1,2,oops,more`);
  assert.equal(extra.rows[0].errors.length, 0);
  assert.match(extra.rows[0].warnings[0], /2 more cells/);
  assert.equal(productRowsFromCsv(`${head}\nA-1,Thing,1,2,`).rows[0].warnings.length, 0, "a trailing comma with nothing in it is fine");
});

test("a huge file is cut at the row limit and says how many were not read", () => {
  const lines = [head];
  for (let i = 1; i <= MAX_ROWS + 25; i += 1) lines.push(`S-${i},T,1,1`);
  const out = productRowsFromCsv(lines.join("\n"));
  assert.equal(out.rows.length, MAX_ROWS);
  assert.equal(out.totalRows, MAX_ROWS + 25);
  assert.equal(out.skippedRows, 25);
  assert.equal(MAX_ROWS, 2000);
});
