import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => fs.readFileSync(path.join(dir, name), "utf8");

test("the app keeps one accent colour and none of the old beige palette", () => {
  const files = ["styles.css", "app.js", "labview.js", "favicon.svg", "index.html"];
  const old = /#172033|#c9853a|#e7e1d6|#0d5c48|#fbf7f1|#8a5524|#ddd4c6|#f4efe6/i;
  for (const name of files) assert.ok(!old.test(read(name)), name + " still has an old colour");
  assert.match(read("styles.css"), /--accent: #4338ff/);
});

test("fonts are self-hosted with their licence and nothing loads from Google", () => {
  assert.ok(fs.existsSync(path.join(dir, "fonts", "outfit.woff2")));
  assert.match(read("fonts/OFL.txt"), /SIL OPEN FONT LICENSE/);
  for (const name of ["styles.css", "index.html"]) assert.ok(!/fonts\.(googleapis|gstatic)\.com/.test(read(name)));
});

test("the web manifest and theme colour agree", () => {
  const manifest = JSON.parse(read("manifest.webmanifest"));
  assert.equal(manifest.theme_color, "#ffffff");
  assert.match(read("index.html"), /name="theme-color" content="#ffffff"/);
  assert.match(read("index.html"), /rel="manifest"/);
  const sizes = manifest.icons.map((icon) => icon.sizes + ":" + icon.purpose);
  assert.ok(sizes.includes("192x192:any") && sizes.includes("512x512:any") && sizes.includes("512x512:maskable"));
  for (const icon of manifest.icons) assert.ok(fs.existsSync(path.join(dir, icon.src)), icon.src);
});

test("the soft demo-world wording replaced the old line", () => {
  assert.ok(!/all made up|fictional/.test(read("app.js")));
  assert.match(read("app.js"), /invented names; any match with a real business is a coincidence/);
});
