// Backup and restore, apart from the page so they can be tested.
// The file is built piece by piece, so all the pictures are never one huge string in memory.
import { normalizeDecorations, photoList } from "./storage.js";

export async function buildBackup(wins, blobOf, toDataUrl) {
  const parts = [`{"app":"little-wins-artifact","version":1,"exported":${JSON.stringify(new Date().toISOString())},"wins":[`];
  for (const [i, w] of wins.entries()) {
    const photos = photoList(w), images = [];
    for (const [index] of photos.entries()) {
      const blob = await blobOf(w, index);              // a picture that cannot be read stops the copy
      if (!blob) throw new Error("no se pudo leer una de las fotos");
      images.push(await toDataUrl(blob));
    }
    const row = { createdAt: w.createdAt, kind: w.kind, text: w.text,
      decorations: normalizeDecorations(w.decorations), image: images.length === 1 ? images[0] : null };
    if (images.length > 1) row.images = images;
    parts.push(new Blob([(i ? "," : "") + JSON.stringify(row)]));
  }
  parts.push("]}");
  return new Blob(parts, { type: "application/json" });
}

export async function restoreBackup(json, existing, add, fromDataUrl) {
  const data = JSON.parse(json);
  if (data?.app !== "little-wins-artifact" || !Array.isArray(data.wins)) throw new Error("eso no es una copia de Little Wins");
  return addMissing(data.wins, existing, add, async (w) => {
    const images = Array.isArray(w.images) ? w.images : w.image ? [w.image] : [];
    return Promise.all(images.map(fromDataUrl));
  });
}

export async function importWins(wins, existing, blobOf, add) {
  return addMissing(wins, existing, add, (w) => Promise.all(photoList(w).map((_, i) => blobOf(w, i))));
}

async function addMissing(wins, existing, add, blobFor) {
  const key = (kind, createdAt, text) => JSON.stringify([kind, createdAt, text]);
  const seen = new Set(existing.map((w) => key(w.kind, w.createdAt, w.text || "")));
  let n = 0;
  for (const w of wins) {
    const kind = w.kind === "screenshot" ? "screenshot" : "note";
    const text = String(w.text || "").slice(0, 2000);
    const id = key(kind, w.createdAt, text);
    if (seen.has(id)) continue;
    const blobs = await blobFor(w);
    const expectedPhotos = Array.isArray(w.images) ? w.images.length : photoList(w).length;
    if (blobs.length !== expectedPhotos || blobs.some((blob) => !blob)) throw new Error("no se pudo leer una de las fotos");
    const entry = { kind, text, createdAt: w.createdAt, decorations: normalizeDecorations(w.decorations) };
    if (blobs.length === 1) entry.blob = blobs[0];
    else if (blobs.length > 1) entry.blobs = blobs;
    await add(entry);
    seen.add(id);
    n++;
  }
  return n;
}
