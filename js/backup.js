// Backup and restore, apart from the page so they can be tested.
// The file is built piece by piece, so all the pictures are never one huge string in memory.
export async function buildBackup(wins, blobOf, toDataUrl) {
  const parts = [`{"app":"little-wins-artifact","version":1,"exported":${JSON.stringify(new Date().toISOString())},"wins":[`];
  for (const [i, w] of wins.entries()) {
    const b = await blobOf(w);                          // a picture that cannot be read stops the copy
    if (w.image && !b) throw new Error("no se pudo leer una de las fotos");
    const row = { createdAt: w.createdAt, kind: w.kind, text: w.text, image: b ? await toDataUrl(b) : null };
    parts.push(new Blob([(i ? "," : "") + JSON.stringify(row)]));
  }
  parts.push("]}");
  return new Blob(parts, { type: "application/json" });
}

export async function restoreBackup(json, existing, add, fromDataUrl) {
  const data = JSON.parse(json);
  if (data?.app !== "little-wins-artifact" || !Array.isArray(data.wins)) throw new Error("eso no es una copia de Little Wins");
  return addMissing(data.wins, existing, add, (w) => w.image ? fromDataUrl(w.image) : null);
}

export async function importWins(wins, existing, blobOf, add) {
  return addMissing(wins, existing, add, (w) => w.image ? blobOf(w) : null);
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
    const blob = await blobFor(w);
    if (w.image && !blob) throw new Error("no se pudo leer una de las fotos");
    await add({ kind, text, blob, createdAt: w.createdAt });
    seen.add(id);
    n++;
  }
  return n;
}
