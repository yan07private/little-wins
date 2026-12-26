import test from "node:test";
import assert from "node:assert/strict";
import {
  browserStorage, MAX_PHOTOS_PER_PAGE, newPageSticker, normalizeDecorations, photoList, toPhoto,
} from "../js/storage.js";
import { buildBackup, importWins, restoreBackup } from "../js/backup.js";
import { cloudStorage } from "../js/cloud.js";

// Minimal stand-ins for the browser.
const rows = new Map();
const store = { getAll: () => ({ result: [...rows.values()] }), put: (r) => ({ result: rows.set(r.id, r) }), delete: (id) => ({ result: rows.delete(id) }) };
globalThis.indexedDB = { open() {
  const req = { result: { transaction() {
    const t = { objectStore: () => store };
    queueMicrotask(() => queueMicrotask(() => t.oncomplete()));
    return t;
  } } };
  queueMicrotask(() => req.onsuccess());
  return req;
} };
let size = { width: 4000, height: 2000 };
globalThis.createImageBitmap = async () => size;
globalThis.document = { createElement: () => ({
  getContext: () => ({ fillRect() {}, drawImage() {} }),
  toBlob: (done, type) => done(new Blob(["x".repeat(10)], { type })),
}) };
const toUrl = async (b) => `data:${b.type};base64,${Buffer.from(await b.arrayBuffer()).toString("base64")}`;
const fromUrl = (u) => new Blob([Buffer.from(u.split(",")[1], "base64")], { type: u.slice(5, u.indexOf(";")) });
const png = (n) => new Blob(["x".repeat(n)], { type: "image/png" });

test("una foto grande se reduce a 1600 px en JPEG", async () => {
  const p = await toPhoto(png(100));
  assert.deepEqual([p.width, p.height, p.png.type], [1600, 800, "image/jpeg"]);
});
test("un PNG pequeño y ligero se conserva", async () => {
  size = { width: 100, height: 100 };
  assert.equal((await toPhoto(png(5))).png.type, "image/png");
});
test("lo guardado sigue ahí al volver a abrir", async () => {
  rows.clear();
  await browserStorage().add({ kind: "note", text: "hola" });
  assert.equal((await browserStorage().list())[0].text, "hola");
});
test("las decoraciones se guardan por página con stickers ilimitados y posiciones", async () => {
  rows.clear();
  const storage = browserStorage();
  const win = await storage.add({ kind: "note", text: "mi día" });
  const decorations = {
    frame: "lace",
    frameColor: "purple",
    stickers: Array.from({ length: 50 }, (_, index) => newPageSticker("flower", index)),
  };
  await storage.update(win, { decorations });
  const [loaded] = await browserStorage().list();
  assert.deepEqual(loaded.decorations, decorations);
  await assert.rejects(storage.update(win, {
    decorations: { frame: "unknown", stickers: [] },
  }), /decoraciones.*válidas/);
  await assert.rejects(storage.update(win, {
    decorations: { frame: "lace", frameColor: "ultraviolet", stickers: [] },
  }), /decoraciones.*válidas/);
  assert.deepEqual(normalizeDecorations({ theme: "rose", stickers: ["flower"] }), {
    frame: "none", frameColor: "white", stickers: [newPageSticker("flower", 0)],
  });
  assert.deepEqual(normalizeDecorations(undefined), { frame: "none", frameColor: "white", stickers: [] });
});
test("añade fotos a una página hasta cuatro y conserva el formato anterior", async () => {
  rows.clear();
  const storage = browserStorage();
  const win = await storage.add({ kind: "screenshot", text: "juntas", blob: png(10) });
  await storage.appendPhotos(win, [png(20), png(30), png(40)]);
  assert.equal(photoList(win).length, MAX_PHOTOS_PER_PAGE);
  assert.equal(win.image, win.photos[0].image);
  const reopened = browserStorage(), loaded = await reopened.list();
  assert.equal(loaded[0].text, "juntas");
  assert.equal((await reopened.blob(loaded[0], 3)).type, "image/jpeg");
  assert.equal(photoList({ image: "old.png", width: 4, height: 3 }).length, 1);
  await assert.rejects(storage.appendPhotos(win, [png(50)]), /hasta 4 fotos/);
  await assert.rejects(storage.add({ kind: "screenshot", text: "", blobs: [png(1), png(2), png(3), png(4), png(5)] }), /hasta 4 fotos/);
});
test("copiar y restaurar conserva notas y fotos, sin duplicar", async () => {
  rows.clear();
  const s = browserStorage();
  await s.add({ kind: "note", text: "uno" });
  await s.add({ kind: "screenshot", text: "dos", blob: png(50) });
  const wins = await s.list();
  const json = await (await buildBackup(wins, (w, i) => s.blob(w, i), toUrl)).text();
  rows.clear();
  const t = browserStorage(), add = (e) => t.add(e);
  assert.equal(await restoreBackup(json, [], add, fromUrl), 2);
  const back = await t.list();
  assert.equal(back.filter((w) => w.image).length, 1);
  assert.equal(await restoreBackup(json, back, add, fromUrl), 0);
});
test("copias y restauraciones conservan cuatro fotos y su nota", async () => {
  rows.clear();
  const storage = browserStorage();
  await storage.add({
    kind: "screenshot", text: "recuerdo", blobs: [png(10), png(20), png(30), png(40)],
    decorations: {
      frame: "flowers", frameColor: "pink",
      stickers: [newPageSticker("butterfly", 0), newPageSticker("flower", 1)],
    },
  });
  const wins = await storage.list();
  const backup = await (await buildBackup(wins, (w, i) => storage.blob(w, i), toUrl)).text();
  const row = JSON.parse(backup).wins[0];
  assert.equal(row.images.length, 4);
  rows.clear();
  const restored = browserStorage();
  assert.equal(await restoreBackup(backup, [], (entry) => restored.add(entry), fromUrl), 1);
  const [win] = await restored.list();
  assert.equal(win.text, "recuerdo");
  assert.deepEqual(win.decorations, {
    frame: "flowers", frameColor: "pink",
    stickers: [newPageSticker("butterfly", 0), newPageSticker("flower", 1)],
  });
  assert.equal(photoList(win).length, 4);
  assert.equal((await restored.blob(win, 3)).type, "image/jpeg");
});
test("importar recuerdos locales no los borra y omite duplicados", async () => {
  const photo = png(30);
  const local = [
    { kind: "note", createdAt: "2026-01-01T00:00:00Z", text: "ya existe" },
    { kind: "screenshot", createdAt: "2026-01-02T00:00:00Z", text: "foto", image: "p.png", blob: photo },
  ];
  const existing = [{ kind: "note", createdAt: local[0].createdAt, text: "ya existe" }];
  const added = [];
  const count = await importWins(local, existing, (w) => w.blob, async (entry) => added.push(entry));
  assert.equal(count, 1);
  assert.equal(added[0].blob, photo);
  assert.equal(local.length, 2);
});
test("importar una página con fotos conserva el grupo completo", async () => {
  rows.clear();
  const local = browserStorage();
  await local.add({ kind: "screenshot", text: "juntas", blobs: [png(10), png(20), png(30)] });
  const entries = [];
  assert.equal(await importWins(await local.list(), [], (win, i) => local.blob(win, i), async (entry) => entries.push(entry)), 1);
  assert.equal(entries[0].blobs.length, 3);
  assert.equal(entries[0].text, "juntas");
});
test("el almacenamiento compartido traduce filas y no oculta errores", async () => {
  let row = {
    id: "entry-1", created_at: "2026-01-01T00:00:00Z", kind: "note", text: "hola",
    image_path: null, width: null, height: null, author_id: "user-1",
  };
  let failure = null;
  const client = {
    storage: { from: () => ({}) },
    from: () => ({
      select() { return this; },
      eq() { return this; },
      order: async () => ({ data: failure ? null : [row], error: failure }),
    }),
  };
  const shared = cloudStorage(client, "diary-1");
  assert.deepEqual(await shared.list(), [{
    id: "entry-1", createdAt: row.created_at, kind: "note", text: "hola",
    decorations: { frame: "none", frameColor: "white", stickers: [] },
    image: null, width: null, height: null, authorId: "user-1",
  }]);
  row = { ...row, kind: "screenshot", image_path: "old/photo.png", width: 320, height: 240, photos: [] };
  assert.deepEqual(photoList((await shared.list())[0]), [{ image: "old/photo.png", width: 320, height: 240 }]);
  failure = new Error("offline");
  await assert.rejects(shared.list(), /offline/);
});
test("guardar un logro compartido solo confirma si el servidor lo guardó", async () => {
  let inserted = null, failure = null;
  const client = {
    storage: { from: () => ({}) },
    from: () => ({
      insert(row) { inserted = row; return this; },
      select() { return this; },
      single: async () => ({ data: failure ? null : { ...inserted, author_id: "user-1" }, error: failure }),
    }),
  };
  const shared = cloudStorage(client, "diary-1");
  const win = await shared.add({
    kind: "note", text: "un logro", createdAt: "2026-01-01T00:00:00Z",
    decorations: { frame: "hearts", frameColor: "red", stickers: [newPageSticker("flower", 0)] },
  });
  assert.equal(inserted.diary_id, "diary-1");
  assert.equal(win.text, "un logro");
  assert.deepEqual(inserted.decorations, {
    frame: "hearts", frameColor: "red", stickers: [newPageSticker("flower", 0)],
  });
  failure = new Error("offline");
  await assert.rejects(shared.add({ kind: "note", text: "sin conexión" }), /offline/);
});
test("el diario compartido agrega fotos a la misma entrada hasta cuatro", async () => {
  let row = null, update = null;
  const uploaded = [];
  const images = {
    async upload(path) { uploaded.push(path); return { error: null }; },
    async remove() { return { error: null }; },
  };
  const client = {
    storage: { from: () => images },
    from: () => ({
      insert(values) { row = values; return this; },
      update(values) { update = values; row = { ...row, ...values }; return this; },
      eq() { return this; },
      select() { return this; },
      single: async () => ({ data: { ...row, author_id: "user-1" }, error: null }),
    }),
  };
  const shared = cloudStorage(client, "diary-1");
  const win = await shared.add({ kind: "screenshot", text: "un día", blob: png(10) });
  await shared.appendPhotos(win, [png(20), png(30), png(40)]);
  assert.equal(uploaded.length, 4);
  assert.equal(row.photos.length, 4);
  assert.equal(update.photos.length, 4);
  assert.equal(win.photos.length, 4);
  assert.equal(win.text, "un día");
  assert.equal(win.image, win.photos[0].image);
  await assert.rejects(shared.appendPhotos(win, [png(50)]), /hasta 4 fotos/);
  assert.equal(uploaded.length, 4);
});
test("limpia las nuevas fotos si falla la subida de una tanda compartida", async () => {
  const uploaded = [], removed = [];
  let failUpload = false;
  const images = {
    async upload(path) {
      uploaded.push(path);
      return { error: failUpload && uploaded.length === 3 ? new Error("upload failed") : null };
    },
    async remove(paths) { removed.push(...paths); return { error: null }; },
  };
  let row;
  const client = {
    storage: { from: () => images },
    from: () => ({
      insert(values) { row = values; return this; },
      select() { return this; },
      single: async () => ({ data: { ...row, author_id: "user-1" }, error: null }),
    }),
  };
  const shared = cloudStorage(client, "diary-1");
  const win = await shared.add({ kind: "screenshot", text: "", blob: png(10) });
  failUpload = true;
  await assert.rejects(shared.appendPhotos(win, [png(20), png(30)]), /upload failed/);
  assert.deepEqual(removed, [uploaded[1]]);
});
test("editar la nota de una página compartida conserva sus fotos", async () => {
  const row = {
    id: "entry-1", diary_id: "diary-1", created_at: "2026-01-01T00:00:00Z", kind: "screenshot",
    text: "", image_path: "photo-1.jpg", width: 320, height: 240,
    photos: [
      { path: "photo-1.jpg", width: 320, height: 240 },
      { path: "photo-2.jpg", width: 320, height: 240 },
    ],
  };
  let update = null;
  const client = {
    storage: { from: () => ({}) },
    from: () => ({
      update(values) { update = values; return this; },
      eq() { return this; },
      select() { return this; },
      single: async () => ({ data: { ...row, ...update, author_id: "user-1" }, error: null }),
    }),
  };
  const shared = cloudStorage(client, "diary-1");
  const win = { id: row.id, kind: row.kind, text: row.text, image: row.image_path, width: row.width, height: row.height };
  const decorations = {
    frame: "stars",
    frameColor: "blue",
    stickers: Array.from({ length: 8 }, (_, index) => newPageSticker("sparkles", index)),
  };
  await shared.update(win, { text: "una nota", decorations });
  assert.equal(win.text, "una nota");
  assert.deepEqual(win.decorations, decorations);
  assert.equal(photoList(win).length, 2);
  assert.deepEqual(update, { text: "una nota", decorations });
});
test("rechaza un archivo ajeno", async () => {
  await assert.rejects(restoreBackup("{}", [], () => {}, fromUrl), /no es una copia/);
});
