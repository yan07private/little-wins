// Where wins live. One small interface, two backends:
//   files   - installed app with full access: ~/Documents/Little Wins Artifact/YYYY-MM/<name>.json (+ .png)
//   browser - IndexedDB in this viewer's browser
// A win may contain up to four photos and any number of stickers. image/width/height remain aliases for the first photo.
// Every backend: kind, list(), add({kind, text, blob | blobs}), appendPhotos(win, blobs), update(win, patch), replaceImage(win, blob), remove(win), url(win), reveal?()
const ROOT = "~/Documents/Little Wins Artifact";
const pad = (n) => String(n).padStart(2, "0");
const newId = () => Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
export const MAX_PHOTOS_PER_PAGE = 4;
export const PAGE_DECORATION_FRAMES = [
  { id: "none", label: "sin marco" },
  { id: "flowers", label: "flores" },
  { id: "hearts", label: "corazones" },
  { id: "stars", label: "estrellas" },
  { id: "lace", label: "encaje" },
];
export const PAGE_FRAME_COLORS = [
  { id: "white", label: "blanco", value: "#fff" },
  { id: "black", label: "negro", value: "#2b2b32" },
  { id: "pink", label: "rosa", value: "#e881a8" },
  { id: "red", label: "rojo", value: "#d64d50" },
  { id: "orange", label: "naranja", value: "#e58b45" },
  { id: "yellow", label: "amarillo", value: "#d5b44a" },
  { id: "green", label: "verde", value: "#5c9a67" },
  { id: "blue", label: "azul", value: "#4f87c7" },
  { id: "purple", label: "morado", value: "#8b65b5" },
];
export const PAGE_DECORATION_STICKERS = [
  { id: "flower", label: "flor", symbol: "🌸" },
  { id: "bow", label: "moño", symbol: "🎀" },
  { id: "heart", label: "corazón", symbol: "💖" },
  { id: "butterfly", label: "mariposa", symbol: "🦋" },
  { id: "sparkles", label: "brillos", symbol: "✨" },
];
const photoKey = (id, index) => `${id}:${index}`;

function stickerPosition(index) {
  const angle = index * 2.399963229728653;
  const radius = Math.min(12 + Math.sqrt(index) * 6, 42);
  return {
    x: Number((50 + radius * Math.cos(angle)).toFixed(2)),
    y: Number((50 + radius * Math.sin(angle)).toFixed(2)),
  };
}

export function newPageSticker(id, index) {
  if (!PAGE_DECORATION_STICKERS.some((sticker) => sticker.id === id))
    throw new Error("ese sticker no es válido");
  return { id, ...stickerPosition(index) };
}

export function normalizeDecorations(value) {
  if (value == null) return { frame: "none", frameColor: "white", stickers: [] };
  if (typeof value !== "object" || Array.isArray(value) || !Array.isArray(value.stickers))
    throw new Error("las decoraciones de esta página no son válidas");
  const frames = PAGE_DECORATION_FRAMES.map((frame) => frame.id);
  const colors = PAGE_FRAME_COLORS.map((color) => color.id);
  const frame = frames.includes(value.frame) ? value.frame : "none";
  const frameColor = colors.includes(value.frameColor) ? value.frameColor : "white";
  const knownStickers = PAGE_DECORATION_STICKERS.map((sticker) => sticker.id);
  if ((value.frame != null && !frames.includes(value.frame))
      || (value.frameColor != null && !colors.includes(value.frameColor))
      || value.stickers.some((item) => {
        const id = typeof item === "string" ? item : item?.id;
        return !knownStickers.includes(id);
      }))
    throw new Error("las decoraciones de esta página no son válidas");
  const stickers = value.stickers.map((item, index) => {
    if (typeof item === "string") return newPageSticker(item, index);
    if (!item || typeof item !== "object" || Array.isArray(item)
        || !Number.isFinite(item.x) || !Number.isFinite(item.y)
        || item.x < 0 || item.x > 100 || item.y < 0 || item.y > 100)
      throw new Error("las decoraciones de esta página no son válidas");
    return { id: item.id, x: item.x, y: item.y };
  });
  return { frame, frameColor, stickers };
}

export function photoList(win) {
  if (Array.isArray(win?.photos) && win.photos.length) return win.photos;
  return win?.image ? [{ image: win.image, width: win.width, height: win.height }] : [];
}

function photoInputs({ blob, blobs }) {
  const input = Array.isArray(blobs) ? blobs : blob ? [blob] : [];
  if (input.length > MAX_PHOTOS_PER_PAGE) throw new Error(`cada página admite hasta ${MAX_PHOTOS_PER_PAGE} fotos`);
  return input;
}

function additionalInputs(win, blobs) {
  const input = Array.from(blobs || []);
  if (photoList(win).length + input.length > MAX_PHOTOS_PER_PAGE)
    throw new Error(`cada página admite hasta ${MAX_PHOTOS_PER_PAGE} fotos`);
  return input;
}

// Any picture a browser can decode becomes a PNG, at most 2600 px on its long side.
export async function toPng(blob) {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, 2600 / Math.max(bmp.width, bmp.height));
  if (k === 1 && blob.type === "image/png") {          // already what we keep: no need to draw and encode it again
    const same = { png: blob.slice(0, blob.size, "image/png"), width: bmp.width, height: bmp.height };
    bmp.close?.();
    return same;
  }
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const png = await new Promise((r) => c.toBlob(r, "image/png"));
  if (!png) throw new Error("no se pudo leer esa imagen");
  return { png, width: c.width, height: c.height };
}

// Pictures kept in the browser: at most 1600 px, JPEG. A PNG that is already smaller stays as it is.
export async function toPhoto(blob) {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);   // JPEG has no transparency
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const jpg = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
  if (!jpg) throw new Error("no se pudo leer esa imagen");
  const keep = k === 1 && /^image\/(png|jpeg|webp)$/.test(blob.type) && blob.size <= jpg.size;
  return { png: keep ? blob : jpg, width: c.width, height: c.height };
}

function fresh(kind, text, photos = [], decorations) {
  const win = { id: newId(), createdAt: new Date().toISOString(), kind, text: text || "",
                decorations: normalizeDecorations(decorations) };
  if (photos.length) {
    win.photos = photos;
    Object.assign(win, photos[0]);
  } else {
    win.image = null;
  }
  return win;
}
const byDate = (a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0);

// ---------------------------------------------------------------- files on disk
export function fileStorage(desktop) {
  const { fs, shell } = desktop;
  const urls = new Map(), where = new Map();       // id:index -> blob: URL, id -> { dir, name }
  const clean = (w) => { const { _dir, _name, ...rest } = w; return rest; };
  return {
    kind: "files",
    async list() {
      let months;
      try { months = await fs.readdir(ROOT); } catch (e) { if (String(e.message).startsWith("ENOENT")) return []; throw e; }
      const out = [];
      await Promise.all(months.filter((m) => m.isDirectory && /^\d{4}-\d{2}$/.test(m.name)).map(async (m) => {
        const dir = `${ROOT}/${m.name}`;
        const names = (await fs.readdir(dir)).filter((f) => f.isFile && f.name.endsWith(".json"));
        await Promise.all(names.map(async (f) => {
          try {
            const w = JSON.parse(await fs.readFile(`${dir}/${f.name}`, "utf8"));
            if (!w || !w.id || !w.createdAt) return;
            where.set(w.id, { dir, name: f.name.slice(0, -5) });
            out.push(w);
          } catch { /* a file that is not ours */ }
        }));
      }));
      return out.sort(byDate);
    },
    async add({ kind, text, blob, blobs, createdAt, decorations }) {
      const inputs = photoInputs({ blob, blobs });
      const sizes = await Promise.all(inputs.map(toPng));
      const d0 = new Date(createdAt || Date.now());
      const dir = `${ROOT}/${d0.getFullYear()}-${pad(d0.getMonth() + 1)}`;
      const name = `${d0.getFullYear()}-${pad(d0.getMonth() + 1)}-${pad(d0.getDate())}-${pad(d0.getHours())}${pad(d0.getMinutes())}${pad(d0.getSeconds())}-${newId().slice(-6)}`;
      const photos = sizes.map((size, i) => ({
        image: i ? `${name}-${i + 1}.png` : `${name}.png`,
        width: size.width,
        height: size.height,
      }));
      const w = fresh(kind, text, photos, decorations);
      if (createdAt) w.createdAt = createdAt;
      await fs.mkdir(dir, { recursive: true });
      for (const [i, size] of sizes.entries()) {
        await fs.writeFile(`${dir}/${photos[i].image}`, new Uint8Array(await size.png.arrayBuffer()));
        urls.set(photoKey(w.id, i), URL.createObjectURL(size.png));
      }
      await fs.writeFile(`${dir}/${name}.json`, JSON.stringify(w, null, 1), "utf8");
      where.set(w.id, { dir, name });
      return w;
    },
    async appendPhotos(w, blobs) {
      const at = where.get(w.id);
      if (!at) throw new Error("no se pudo ubicar el logro");
      const current = photoList(w), inputs = additionalInputs(w, blobs);
      if (!inputs.length) return w;
      const sizes = await Promise.all(inputs.map(toPng));
      const additions = sizes.map((size, i) => ({
        image: `${at.name}-${current.length + i + 1}.png`,
        width: size.width,
        height: size.height,
      }));
      for (const [i, size] of sizes.entries())
        await fs.writeFile(`${at.dir}/${additions[i].image}`, new Uint8Array(await size.png.arrayBuffer()));
      const photos = [...current, ...additions];
      const updated = { ...w, photos, image: photos[0].image, width: photos[0].width, height: photos[0].height };
      await fs.writeFile(`${at.dir}/${at.name}.json`, JSON.stringify(clean(updated), null, 1), "utf8");
      sizes.forEach((size, i) => urls.set(photoKey(w.id, current.length + i), URL.createObjectURL(size.png)));
      Object.assign(w, updated);
      return w;
    },
    async update(w, patch) {
      const at = where.get(w.id);
      const changes = Object.hasOwn(patch, "decorations")
        ? { ...patch, decorations: normalizeDecorations(patch.decorations) }
        : patch;
      Object.assign(w, changes);
      await fs.writeFile(`${at.dir}/${at.name}.json`, JSON.stringify(clean(w), null, 1), "utf8");
      return w;
    },
    async replaceImage(w, blob) {
      const at = where.get(w.id);
      if (!at) throw new Error("no se pudo ubicar el logro");
      const size = await toPng(blob), photos = photoList(w);
      const image = photos[0]?.image || `${at.name}.png`;
      await fs.writeFile(`${at.dir}/${image}`, new Uint8Array(await size.png.arrayBuffer()));
      const updatedPhotos = [{ image, width: size.width, height: size.height }, ...photos.slice(1)];
      const updated = { ...w, photos: updatedPhotos, image, width: size.width, height: size.height };
      await fs.writeFile(`${at.dir}/${at.name}.json`, JSON.stringify(clean(updated), null, 1), "utf8");
      Object.assign(w, updated);
      const key = photoKey(w.id, 0), previous = urls.get(key);
      if (previous) URL.revokeObjectURL(previous);
      urls.set(key, URL.createObjectURL(size.png));
      return w;
    },
    async remove(w) {                                 // to the Trash, never deleted for good
      const at = where.get(w.id);
      if (!at) throw new Error("no se pudo ubicar el logro");
      for (const [i, photo] of photoList(w).entries()) {
        await shell.trashItem(`${at.dir}/${photo.image}`).catch(() => {});
        const url = urls.get(photoKey(w.id, i));
        if (url) URL.revokeObjectURL(url);
        urls.delete(photoKey(w.id, i));
      }
      await shell.trashItem(`${at.dir}/${at.name}.json`);
      where.delete(w.id);
    },
    async url(w, index = 0) {
      const photo = photoList(w)[index];
      if (!photo?.image) return null;
      const key = photoKey(w.id, index);
      if (!urls.has(key)) {
        const bytes = await fs.readFile(`${where.get(w.id).dir}/${photo.image}`);
        urls.set(key, URL.createObjectURL(new Blob([bytes], { type: "image/png" })));
      }
      return urls.get(key);
    },
    async blob(w, index = 0) { const url = await this.url(w, index); return url ? (await fetch(url)).blob() : null; },
    async reveal() { await fs.mkdir(ROOT, { recursive: true }); await shell.openPath(ROOT); },
  };
}

// ---------------------------------------------------------------- this browser
export function browserStorage() {
  const urls = new Map(), blobs = new Map();          // id:index -> blob: URL or picture
  let memory = null;                                  // used only if IndexedDB is refused
  const open = () => new Promise((ok, bad) => {
    const r = indexedDB.open("little-wins-artifact", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("wins", { keyPath: "id" });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => bad(r.error);
  });
  let dbp = null;
  const tx = async (mode, fn) => {
    if (memory) return fn(null)?.result;
    try { dbp ||= open(); const db = await dbp;
      return await new Promise((ok, bad) => {
        const t = db.transaction("wins", mode), req = fn(t.objectStore("wins"));
        t.oncomplete = () => ok(req?.result); t.onerror = () => bad(t.error); t.onabort = () => bad(t.error);
      });
    } catch (e) { memory = new Map(); self.dispatchEvent(new CustomEvent("lwa-storage-lost")); return fn(null)?.result; }
  };
  const strip = ({ blob, blobs: storedBlobs, ...w }) => w;
  return {
    kind: "browser",
    get temporary() { return !!memory; },
    async list() {
      const rows = (await tx("readonly", (s) => (s ? s.getAll() : { result: [...memory.values()] }))) || [];
      rows.forEach((r) => {
        const stored = Array.isArray(r.blobs) ? r.blobs : r.blob ? [r.blob] : [];
        stored.forEach((blob, i) => {
          const key = photoKey(r.id, i);
          blobs.set(key, blob);
          if (!urls.has(key)) urls.set(key, URL.createObjectURL(blob));
        });
      });
      return rows.map(strip).sort(byDate);
    },
    async add({ kind, text, blob, blobs: inputBlobs, createdAt, decorations }) {
      const inputs = photoInputs({ blob, blobs: inputBlobs });
      const sizes = await Promise.all(inputs.map(toPhoto));
      const photos = sizes.map((size, i) => ({ image: `${newId()}-${i + 1}.png`, width: size.width, height: size.height }));
      const w = fresh(kind, text, photos, decorations);
      if (createdAt) w.createdAt = createdAt;
      sizes.forEach((size, i) => {
        const key = photoKey(w.id, i);
        blobs.set(key, size.png);
        urls.set(key, URL.createObjectURL(size.png));
      });
      const row = { ...w, blobs: sizes.map((size) => size.png) };
      await tx("readwrite", (s) => (s ? s.put(row) : memory.set(w.id, row)));
      return w;
    },
    async appendPhotos(w, blobsToAdd) {
      const current = photoList(w), inputs = additionalInputs(w, blobsToAdd);
      if (!inputs.length) return w;
      const sizes = await Promise.all(inputs.map(toPhoto));
      const stored = await Promise.all(current.map((_, i) => this.blob(w, i)));
      if (stored.some((blob) => !blob)) throw new Error("no se pudo leer una de las fotos");
      const additions = sizes.map((size, i) => ({
        image: `${newId()}-${current.length + i + 1}.png`,
        width: size.width,
        height: size.height,
      }));
      const photos = [...current, ...additions];
      const updated = { ...w, photos, image: photos[0].image, width: photos[0].width, height: photos[0].height };
      await tx("readwrite", (s) => (s ? s.put({ ...updated, blobs: [...stored, ...sizes.map((size) => size.png)] })
        : memory.set(w.id, { ...updated, blobs: [...stored, ...sizes.map((size) => size.png)] })));
      sizes.forEach((size, i) => {
        const key = photoKey(w.id, current.length + i);
        blobs.set(key, size.png);
        urls.set(key, URL.createObjectURL(size.png));
      });
      Object.assign(w, updated);
      return w;
    },
    async update(w, patch) {
      const changes = Object.hasOwn(patch, "decorations")
        ? { ...patch, decorations: normalizeDecorations(patch.decorations) }
        : patch;
      Object.assign(w, changes);
      const photos = photoList(w), stored = await Promise.all(photos.map((_, i) => this.blob(w, i)));
      if (photos.length && stored.some((blob) => !blob)) throw new Error("no se pudo leer una de las fotos");
      const row = { ...w, blobs: stored };
      await tx("readwrite", (s) => (s ? s.put(row) : memory.set(w.id, row)));
      return w;
    },
    async replaceImage(w, blob) {
      const size = await toPhoto(blob), photos = photoList(w), image = photos[0]?.image || `${w.id}.png`;
      const updatedPhotos = [{ image, width: size.width, height: size.height }, ...photos.slice(1)];
      const updated = { ...w, photos: updatedPhotos, image, width: size.width, height: size.height };
      const stored = [size.png, ...await Promise.all(photos.slice(1).map((_, i) => this.blob(w, i + 1)))];
      if (stored.some((item) => !item)) throw new Error("no se pudo leer una de las fotos");
      const row = { ...updated, blobs: stored };
      await tx("readwrite", (s) => (s ? s.put(row) : memory.set(w.id, row)));
      Object.assign(w, updated);
      const key = photoKey(w.id, 0), previous = urls.get(key);
      if (previous) URL.revokeObjectURL(previous);
      blobs.set(key, size.png);
      urls.set(key, URL.createObjectURL(size.png));
      return w;
    },
    async remove(w) {
      await tx("readwrite", (s) => (s ? s.delete(w.id) : memory.delete(w.id)));
      for (const [i] of photoList(w).entries()) {
        const key = photoKey(w.id, i), url = urls.get(key);
        if (url) URL.revokeObjectURL(url);
        urls.delete(key);
        blobs.delete(key);
      }
    },
    async url(w, index = 0) { return urls.get(photoKey(w.id, index)) || null; },
    async blob(w, index = 0) {
      const key = photoKey(w.id, index);
      return blobs.get(key) || (urls.has(key) ? (await fetch(urls.get(key))).blob() : null);
    },
    // Some browsers will not show a blob: link inside an embedded page; the same picture as a data: link still shows.
    async plain(w, index = 0) {
      const b = await this.blob(w, index);
      if (!b) return null;
      return new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => bad(r.error); r.readAsDataURL(b); });
    },
  };
}

// Wins saved in the browser before files were allowed move to disk once, oldest first.
export async function migrate(from, to) {
  const wins = await from.list();
  for (const w of wins) {
    const photos = photoList(w);
    const blobs = await Promise.all(photos.map((_, i) => from.blob(w, i)));
    if (photos.length && blobs.some((blob) => !blob)) throw new Error("no se pudo leer una de las fotos");
    await to.add({ kind: w.kind, text: w.text, blobs, createdAt: w.createdAt, decorations: w.decorations });
    await from.remove(w);
  }
  return wins.length;
}
