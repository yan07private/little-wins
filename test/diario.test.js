import test from "node:test";
import assert from "node:assert/strict";
import { browserStorage, toPhoto } from "../js/storage.js";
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
test("copiar y restaurar conserva notas y fotos, sin duplicar", async () => {
  rows.clear();
  const s = browserStorage();
  await s.add({ kind: "note", text: "uno" });
  await s.add({ kind: "screenshot", text: "dos", blob: png(50) });
  const wins = await s.list();
  const json = await (await buildBackup(wins, (w) => s.blob(w), toUrl)).text();
  rows.clear();
  const t = browserStorage(), add = (e) => t.add(e);
  assert.equal(await restoreBackup(json, [], add, fromUrl), 2);
  const back = await t.list();
  assert.equal(back.filter((w) => w.image).length, 1);
  assert.equal(await restoreBackup(json, back, add, fromUrl), 0);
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
test("el almacenamiento compartido traduce filas y no oculta errores", async () => {
  const row = {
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
    image: null, width: null, height: null, authorId: "user-1",
  }]);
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
  const win = await shared.add({ kind: "note", text: "un logro", createdAt: "2026-01-01T00:00:00Z" });
  assert.equal(inserted.diary_id, "diary-1");
  assert.equal(win.text, "un logro");
  failure = new Error("offline");
  await assert.rejects(shared.add({ kind: "note", text: "sin conexión" }), /offline/);
});
test("rechaza un archivo ajeno", async () => {
  await assert.rejects(restoreBackup("{}", [], () => {}, fromUrl), /no es una copia/);
});
