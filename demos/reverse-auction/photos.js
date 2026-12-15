/**
 * Photos stay in this browser. They go in IndexedDB (localStorage is far too small),
 * are shrunk before saving, and are capped so nothing can fill the device:
 * - a picture over 15 MB is refused,
 * - the big copy is at most 1200 px wide and about 300 KB, the small copy 480 px and about 60 KB,
 * - up to 5 photos per product and 40 saved photos in all.
 * A photo is stored under an id like "ph-k3j2". Built-in sample pictures are "img:<name>".
 * Nothing is uploaded anywhere.
 */
export const MAX_PHOTOS_PER_PRODUCT = 5;
export const MAX_PHOTOS_TOTAL = 40;
export const MAX_INPUT_BYTES = 15 * 1024 * 1024;
const DB_NAME = "ram.photos.v1";
const STORE = "blobs";
const urls = new Map();
let dbPromise = null;

export function isBuiltIn(ref) { return String(ref).startsWith("img:"); }
export function builtInName(ref) { return String(ref).slice(4); }

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") { reject(new Error("Photos can't be saved in this browser.")); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("Photos can't be saved in this browser."));
    });
  }
  return dbPromise;
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(out && "result" in out ? out.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error("Photo storage was blocked."));
  });
}

export async function countPhotos() {
  try { return (await tx("readonly", (s) => s.count())) / 2; } catch (err) { return 0; }
}

function scaled(bitmap, maxWidth) {
  const ratio = Math.min(1, maxWidth / bitmap.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
  canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function toBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

async function shrink(bitmap, maxWidth, maxBytes) {
  let width = maxWidth;
  let out = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const canvas = scaled(bitmap, width);
    for (const q of [0.82, 0.7, 0.55, 0.4]) {
      out = await toBlob(canvas, "image/webp", q);
      if (out && out.type !== "image/webp") out = await toBlob(canvas, "image/jpeg", q);
      if (out && out.size <= maxBytes) return out;
    }
    width = Math.round(width * 0.8);
  }
  return out;
}

const NO_STORAGE = "Photos can't be saved in this browser or mode. Private or incognito windows often turn this off. Everything else in the demo still works.";

/** True when this browser lets the page keep photos (it is false in some private modes). */
export async function storageReady() {
  try { await tx("readonly", (s) => s.count()); return true; } catch (err) { return false; }
}

/** Shrink and save one picture. Resolves to { id } or { error } in plain words. */
export async function savePhoto(file) {
  let stage = "read";
  try {
    if (!file || !/^image\//.test(file.type)) return { error: "That file is not a picture." };
    if (file.size > MAX_INPUT_BYTES) return { error: "That picture is over 15 MB. Pick a smaller one." };
    if (!(await storageReady())) return { error: NO_STORAGE };
    if ((await countPhotos()) >= MAX_PHOTOS_TOTAL) return { error: "This demo keeps up to 40 photos in your browser. Remove one first." };
    const bitmap = await createImageBitmap(file);
    const full = await shrink(bitmap, 1200, 300 * 1024);
    const thumb = await shrink(bitmap, 480, 60 * 1024);
    if (bitmap.close) bitmap.close();
    if (!full || !thumb) return { error: "That picture could not be shrunk. Try another." };
    const id = `ph-${crypto.randomUUID().slice(0, 12)}`;
    stage = "save";
    await tx("readwrite", (s) => { s.put(full, `${id}:full`); s.put(thumb, `${id}:thumb`); });
    urls.set(`${id}:full`, URL.createObjectURL(full));
    urls.set(`${id}:thumb`, URL.createObjectURL(thumb));
    return { id, bytes: full.size + thumb.size };
  } catch (err) {
    if (stage === "save") return { error: err && err.name === "QuotaExceededError" ? "This browser has no room for more photos. Remove one first." : NO_STORAGE };
    return { error: "That picture could not be read here. Try a JPG or PNG." };
  }
}

/** Object URL for a saved photo, once loaded. Undefined until loadPhotos has run. */
export function photoUrl(ref, size = "full") {
  return urls.get(`${ref}:${size}`);
}

export async function loadPhotos(refs) {
  const wanted = [];
  for (const ref of refs) {
    if (isBuiltIn(ref)) continue;
    for (const size of ["full", "thumb"]) if (!urls.has(`${ref}:${size}`)) wanted.push(`${ref}:${size}`);
  }
  if (!wanted.length) return;
  try {
    const blobs = await tx("readonly", (s) => {
      const holder = { result: [] };
      for (const key of wanted) {
        const req = s.get(key);
        req.onsuccess = () => { if (req.result) holder.result.push([key, req.result]); };
      }
      return holder;
    });
    for (const [key, blob] of blobs || []) urls.set(key, URL.createObjectURL(blob));
  } catch (err) { /* photos are optional */ }
}

export async function removePhoto(ref) {
  if (isBuiltIn(ref)) return;
  for (const size of ["full", "thumb"]) {
    const key = `${ref}:${size}`;
    if (urls.has(key)) { URL.revokeObjectURL(urls.get(key)); urls.delete(key); }
  }
  try { await tx("readwrite", (s) => { s.delete(`${ref}:full`); s.delete(`${ref}:thumb`); }); } catch (err) { /* ignore */ }
}

export async function clearPhotos() {
  for (const url of urls.values()) URL.revokeObjectURL(url);
  urls.clear();
  try { await tx("readwrite", (s) => s.clear()); } catch (err) { /* ignore */ }
}

/** Delete saved photos that no product or lot uses any more (left over from a form that was never saved). */
export async function pruneExcept(keep) {
  try {
    const keys = await tx("readonly", (s) => s.getAllKeys());
    const stale = (keys || []).filter((key) => !keep.has(String(key).split(":")[0]));
    if (!stale.length) return 0;
    await tx("readwrite", (s) => { stale.forEach((key) => s.delete(key)); });
    return stale.length / 2;
  } catch (err) { return 0; }
}
