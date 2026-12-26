// Look settings, written on the page: the gear in the top corner of the right page (or right-click)
// opens a slip of paper with the cover colour, the page ruling, the writing, and backing up.
import { $, prefs, ui } from "./util.js";
import { book, loadArt } from "./book.js";
import { placePages } from "./pages.js";
import { whenIdle } from "./turn.js";

const flat = $("flat"), panel = $("look");
const COVERS = { red: "#8c1f1a", pink: "#ef9fbd" };
const RULES = ["dots", "lines", "grid", "plain"];
// nombres visibles; las claves guardadas no cambian
const ES = { red: "rojo", pink: "rosa", dots: "puntos", lines: "rayas", grid: "cuadros", plain: "lisas", small: "pequeño", medium: "mediano", large: "grande" };
const WEB_FONTS = ["Mansalva", "Caveat", "Dancing Script", "Indie Flower", "Pacifico", "Patrick Hand"];
const FONTS = [...WEB_FONTS, "Noteworthy", "Bradley Hand", "Marker Felt", "Chalkboard SE", "American Typewriter"];
const OWN = "LWA Own";                 // a font file the person added themselves; it stays on their computer
let api = null, have = null, status = null, own = false;
let fontPickerId = 0;

export const coverHex = () => COVERS[book.color] || COVERS.red;

function installed(name) {              // measured against two fallbacks: a missing font matches both
  if (WEB_FONTS.includes(name)) return true;
  const g = document.createElement("canvas").getContext("2d"), text = "little wins mmmwwwlli 0123";
  return ["monospace", "serif"].some((base) => {
    g.font = `40px ${base}`; const a = g.measureText(text).width;
    g.font = `40px "${name}", ${base}`; return Math.abs(g.measureText(text).width - a) > 0.5;
  });
}

async function loadOwn() {
  const u = prefs.get("font", null);
  if (!u) return false;
  try {
    const bin = atob(u.split(",")[1]), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const f = new FontFace(OWN, bytes.buffer);
    await f.load();
    document.fonts.add(f);
    return (own = true);
  } catch { return false; }
}
function pickFont(after) {
  const input = document.createElement("input");
  input.type = "file"; input.accept = ".ttf,.otf,.woff,.woff2"; input.hidden = true;
  document.body.append(input);
  input.onchange = async () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    if (file.size > 1500000) return note("ese archivo de letra es demasiado grande (máximo 1,5 MB)");
    const url = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ok(null); r.readAsDataURL(file); });
    const before = prefs.get("font", null);
    prefs.set("font", url);
    if (!url || prefs.get("font", null) !== url || !(await loadOwn())) { prefs.set("font", before); return note("no se pudo usar ese archivo de letra"); }
    prefs.set("hand", OWN);
    applyLook(); after?.();
  };
  input.click();
}

export function applyLook() {
  flat.dataset.rule = prefs.get("rule", "dots");
  const hand = prefs.get("hand", "Mansalva");
  document.documentElement.style.setProperty("--hand", `"${hand}", "Mansalva", "Noteworthy", "Bradley Hand", cursive`);
}

async function covers() {               // only colours whose art is published with the page
  if (!have) {
    const asset = (c) => c === "pink" ? "red" : c;
    const ok = await Promise.all(Object.keys(COVERS).map((c) => fetch(`art/out/${asset(c)}-open-plain.webp`, { method: "HEAD" }).then((r) => r.ok, () => false)));
    have = Object.keys(COVERS).filter((_, i) => ok[i]);
  }
  return have;
}

function setCover(c) {
  if (c === book.color) return;
  whenIdle(async () => {
    try { await loadArt(c); } catch { return note("esa tapa aún no está disponible"); }
    prefs.set("cover", c);
    placePages();
    api.recovered();
    mark();
  });
}

const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const note = (t) => { if (status) status.textContent = t; };
// One row of the menu: the label in its own column, everything else lined up in the column beside it.
function row(label, kids, cls = "") {
  const r = make("div", "lrow " + cls), v = make("div", "lvals");
  v.append(...kids); r.append(make("span", "llabel", label), v);
  return r;
}
function mark() { markLook(); }
export function markLook() {
  const panel = document;
  for (const b of panel.querySelectorAll("[data-cover]")) b.classList.toggle("on", b.dataset.cover === book.color);
  for (const b of panel.querySelectorAll("[data-rule]")) b.classList.toggle("on", b.dataset.rule === prefs.get("rule", "dots"));
  for (const b of panel.querySelectorAll("[data-hand]")) b.classList.toggle("on", b.dataset.hand === prefs.get("hand", "Mansalva"));
}

export async function coverButtons() {
  return (await covers()).map((c) => { const b = make("button", "swatch"); b.dataset.cover = c; b.title = ES[c] || c; b.style.background = COVERS[c]; b.onclick = () => setCover(c); return b; });
}
function fontButtons(rebuild, onSelect) {
  const list = FONTS.filter(installed).map((f) => [f, f.toLowerCase()]);
  if (own) list.unshift([OWN, "la mía"]);
  const out = list.map(([f, label]) => { const b = make("button", "lopt", label); b.dataset.hand = f; b.style.fontFamily = `"${f}"`;
    b.onclick = () => { prefs.set("hand", f); applyLook(); mark(); onSelect?.(f, label); }; return b; });
  const add = make("button", "lopt ladd", own ? "cambiar mi letra\u2026" : "añadir mi letra\u2026");
  add.onclick = () => pickFont(rebuild);
  return [...out, add];
}

export function fontPicker(rebuild) {
  const selectedFont = prefs.get("hand", "Mansalva");
  const currentFont = make("span", "lfont-current", selectedFont === OWN ? "la mía" : selectedFont.toLowerCase());
  currentFont.style.fontFamily = `"${selectedFont}"`;
  const fontOptions = make("div", "lfonts lfont-options");
  fontOptions.hidden = true;
  fontOptions.id = `font-options-${++fontPickerId}`;
  const fontToggle = make("button", "lopt lfont-toggle", "cambiar estilo");
  fontToggle.type = "button";
  fontToggle.setAttribute("aria-expanded", "false");
  fontToggle.setAttribute("aria-controls", fontOptions.id);
  fontToggle.onclick = () => {
    fontOptions.hidden = !fontOptions.hidden;
    fontToggle.textContent = fontOptions.hidden ? "cambiar estilo" : "ocultar estilos";
    fontToggle.setAttribute("aria-expanded", String(!fontOptions.hidden));
  };
  fontOptions.append(...fontButtons(rebuild, (font, label) => {
    currentFont.textContent = label;
    currentFont.style.fontFamily = `"${font}"`;
    fontOptions.hidden = true;
    fontToggle.textContent = "cambiar estilo";
    fontToggle.setAttribute("aria-expanded", "false");
  }));
  const picker = make("div", "lfont-picker");
  picker.append(currentFont, fontToggle, fontOptions);
  return picker;
}

async function build() {
  const cs = await coverButtons();
  const rs = RULES.map((r) => { const b = make("button", "lopt", ES[r]); b.dataset.rule = r; b.onclick = () => { prefs.set("rule", r); applyLook(); mark(); }; return b; });
  const fonts = fontPicker(build);
  const nm = make("input", "lname"); nm.maxLength = 40; nm.placeholder = "Diario de aisha y sus recuerdos"; nm.value = prefs.get("name", "");
  nm.onchange = () => { prefs.set("name", nm.value.trim()); api.renamed(); };
  const stats = make("button", "lopt", "ver estadísticas"); stats.onclick = () => api.stats();
  const cloud = make("button", "lopt", "sincronizar entre dispositivos"); cloud.onclick = () => api.cloud();
  const backup = make("button", "lopt", "hacer copia"); backup.onclick = () => api.backup(note);
  const restore = make("button", "lopt", "restaurar"); restore.onclick = () => api.restore(note);
  const keep = [stats, backup, restore];
  const clear = make("button", "lopt", "borrar todo\u2026"); keep.push(clear);
  keep.push(cloud);
  clear.onclick = () => {                               // asked on the page itself, and only done on a plain yes
    const n = api.count();
    if (!n) return note("no hay nada que borrar");
    const yes = make("button", "lopt lyes", "sí, borrar"), no = make("button", "lopt lyes", "no");
    status.replaceChildren(make("span", "lask", `¿quitar ${n === 1 ? "el único logro" : `los ${n} logros`}? ${api.kept()}`), yes, no);
    no.onclick = () => note(api.where());
    yes.onclick = async () => { note("borrando\u2026"); note(await api.clearAll()); };
  };
  if (api.folder()) { const b = make("button", "lopt", "abrir carpeta"); b.onclick = () => api.folder()(); keep.push(b); }
  const desk = (await api.desk()).map((x) => { const b = make("button", "lopt", x.label); b.classList.toggle("on", x.on);
    b.onclick = async () => { if (!b.classList.contains("on")) b.classList.toggle("on", await x.ask()); }; return b; });
  status = make("div", "lstatus", api.where());
  panel.replaceChildren(row("nombre", [nm]), row("tapa", cs, "mid"), row("páginas", rs),
                        row("letra", [fonts], "fonts"),
                        row("logros", keep, "sect first"), status);
  if (desk.length) status.before(row("escritorio", desk, "sect stack"));
  const sz = api.sizes();                               // only on the real desktop: on the page's own desk it fills the picture
  if (sz) status.before(row("tamaño", sz.all.map((s) => { const b = make("button", "lopt", ES[s] || s); b.dataset.size = s; b.classList.toggle("on", s === sz.now);
    b.onclick = () => { sz.set(s); for (const o of panel.querySelectorAll("[data-size]")) o.classList.toggle("on", o === b); }; return b; }), desk.length ? "" : "sect"));
  mark();
}

export async function openLook() {
  if (ui.modal || book.state !== "open" || !panel.hidden) return;
  await build();
  const R = book.meta.open.rightPage;                   // sits on the right page, under the gear
  panel.style.right = ((1 - R.x - R.w) * 100 + 1.6).toFixed(2) + "%";
  panel.style.top = (R.y * 100 + 7).toFixed(2) + "%";
  panel.hidden = false;
}
export function closeLook() { panel.hidden = true; }
export const lookOpen = () => !panel.hidden;

export function initLook(a) {
  api = a;
  applyLook();
  loadOwn();
  flat.addEventListener("lwa-press", (e) => {
    const t = e.detail.target;
    if (t instanceof Element && t.closest(".aa")) openLook(); else closeLook();
  });
  flat.addEventListener("contextmenu", (e) => {
    if (e.target.closest?.("textarea, input")) return;
    e.preventDefault();
    if (panel.hidden) openLook(); else closeLook();
  });
  addEventListener("pointerdown", (e) => {
    if (!panel.hidden && !e.target.closest?.("#flat, #stats")) closeLook();
  }, true);
}
