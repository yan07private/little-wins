// Little Wins Artifact. One page, one window: shut book, open diary and everything between are states of it.
import { $, clamp, lerp, easeInOutCubic, tween, prefs, wait, ui, phone, deviceWord } from "./util.js";
import { book, SIZES, restPx, loadArt, draw, geometry, open, close, onBook, flash, stamp } from "./book.js";
import {
  browserStorage, fileStorage, MAX_PHOTOS_PER_PAGE, migrate, newPageSticker,
  normalizeDecorations, PAGE_DECORATION_FRAMES, PAGE_DECORATION_STICKERS, PAGE_FRAME_COLORS, photoList,
} from "./storage.js";
import { pages, setWins, placePages, show, latest, spreadCount } from "./pages.js";
import { whenIdle, settled, flip, flipTo, turning, onStep, debug as turnDebug } from "./turn.js";
import { initZoom, openZoom } from "./zoom.js";
import { land } from "./add.js";
import { initLook, closeLook, coverHex } from "./look.js";
import { hello, helloAction, greeting } from "./hello.js";
import { initStats, openStats } from "./stats.js";
import { buildBackup, importWins, restoreBackup } from "./backup.js";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./cloud-config.js";
import { cloudStorage, connectSupabase, createDiary, createInvite, findDiary, joinDiary } from "./cloud.js";

const bookEl = $("book"), hint = $("hint");
const cloudPanel = $("cloud"), localStore = browserStorage();
const OPTIONS = { frame: false, transparent: true, hasShadow: false, dragHeight: 0,
                  alwaysOnTop: false, minWidth: 200, minHeight: 200 };
const DEFAULT_NAME = "Diario de aisha y sus recuerdos";

const app = {
  desktop: null,      // the desktop capability, only when its window API is there
  overlay: false,     // the transparent window over the work area is live
  win: null,          // our window, in screen points
  store: localStore,
  wins: [],
  diary: null,
};
let personalStore = localStore, cloudClient = null, cloudUser = null;
let stopCloudChanges = null, winsLoad = 0;
let appliedSessionUserId, sessionRun = 0, passwordRecovery = false, cloudBusy = false;

// ---------------------------------------------------------------- the line under the shut book
let hintTimer = 0, toastTimer = 0;
function say(text, ms = 4000) {
  clearTimeout(hintTimer);
  hint.replaceChildren();
  hint.textContent = text;
  if (ms) hintTimer = setTimeout(() => { if (hint.textContent === text) hint.textContent = ""; }, ms);
  const toast = $("toast");
  clearTimeout(toastTimer);
  const cloudError = text && text.startsWith("no se pudo");
  if (text && (app.store.kind === "cloud" || (cloudError && SUPABASE_URL && SUPABASE_ANON_KEY))) {
    toast.textContent = text;
    toast.hidden = false;
    if (ms) toastTimer = setTimeout(() => { if (toast.textContent === text) toast.hidden = true; }, ms);
  } else {
    toast.textContent = "";
    toast.hidden = true;
  }
}
function offer(label, action) {
  clearTimeout(hintTimer);
  const b = document.createElement("button");
  b.textContent = label;
  b.onclick = action;
  hint.replaceChildren(b);
  helloAction(label, action);                         // the hello card offers the same step
}

// ---------------------------------------------------------------- where the shut book rests
function inside(r) {
  const S = restPx();
  return { x: clamp(r.x, 0, Math.max(0, innerWidth - S)), y: clamp(r.y, 0, Math.max(0, innerHeight - S - 30)) };
}
// On the real desktop the book is pocket-sized. On the page's own desk it is the whole picture, so it fills more of it.
const cardHeight = () => $("hello").scrollHeight || innerHeight * 0.5;
function restSize() {
  if (app.overlay) return restPx();
  if (phone() && greeting()) return Math.round(clamp(Math.min(innerWidth * 0.86, (innerHeight - cardHeight() - 20) / 0.9), 130, 360));   // above the hello card, in the room it leaves
  const room = greeting() ? innerWidth / 2 - 50 : innerWidth * 0.9;
  return Math.round(clamp(Math.min(room, innerHeight * 0.9), 180, 600));
}
function restingPlace() {
  const S = book.size;
  if (app.overlay) return inside(prefs.get("pos", { x: innerWidth - restPx() - 70, y: innerHeight - restPx() - 90 }));
  if (greeting() && phone())                          // the diary and the card under it, centred together
    return { x: (innerWidth - S) / 2, y: Math.max(0, (innerHeight - 0.9 * S - cardHeight()) / 2) - 0.08 * S };
  if (greeting()) return { x: Math.max(10, innerWidth / 2 - S - 30), y: (innerHeight - S) / 2 - 10 };   // the hello card is beside it
  return { x: (innerWidth - S) / 2, y: (innerHeight - S) / 2 - 10 };
}
function settle() {
  if (book.state === "shut") { book.size = restSize(); book.rest = restingPlace(); }
  document.documentElement.style.setProperty("--hello-top", Math.round(book.rest.y + book.size * 0.98) + "px");
  place();
}
function place() {
  draw();
  hint.style.left = book.rest.x + "px";
  hint.style.top = book.rest.y + book.size * 0.985 + "px";
  hint.style.width = book.size + "px";
}
addEventListener("resize", () => { if (book.state !== "moving") settle(); });

// ---------------------------------------------------------------- click-through (installed app)
// The window covers the work area and ignores the mouse, except over the book or anything marked .hit.
let ignoring = null, dragging = false, pointerOn = false;
function solid(x, y) {
  if (book.state !== "shut" || ui.modal) return true;
  if (onBook(x, y)) return true;
  const e = document.elementFromPoint(x, y);
  return !!e && e !== bookEl && !bookEl.contains(e) && !!e.closest(".hit");
}
function setIgnore(v) {
  if (!app.overlay || v === ignoring) return;
  ignoring = v;
  app.desktop.window.setIgnoreMouseEvents(v, { forward: true }).catch(() => {});
}
function point(x, y) {
  pointerOn = book.state === "shut" && onBook(x, y);
  bookEl.classList.toggle("hover", pointerOn);
  bookEl.style.cursor = pointerOn ? "pointer" : "default";
  if (!dragging) setIgnore(!solid(x, y));
}
addEventListener("mousemove", (e) => point(e.clientX, e.clientY));
document.addEventListener("mouseleave", () => {
  pointerOn = false; bookEl.classList.remove("hover");
  if (!dragging && book.state === "shut") setIgnore(true);
});
// A file dragged from Finder sends a click-through window no mouse moves, so also ask where the cursor is.
// The window can be zoomed, so screen points are scaled into page pixels.
async function watchCursor() {
  while (app.overlay) {
    await wait(140);
    if (book.state !== "shut" || dragging || !app.win) continue;
    try {
      const c = await app.desktop.screen.getCursorScreenPoint();
      const k = innerWidth / app.win.width;
      point((c.x - app.win.x) * k, (c.y - app.win.y) * k);
    } catch { /* keep going */ }
  }
}

// ---------------------------------------------------------------- open and close
// ---------------------------------------------------------------- a phone shows one page at a time
// The open book is wider than the window there, and slides under it from one page to the other.
let panRun = 0, panAim = null;                        // panAim: where a slide in progress is heading
function panTo(v, ms = 420) {
  const from = book.pan, id = ++panRun;
  panAim = v;
  if (!phone() || from === v) { book.pan = v; return Promise.resolve(); }
  return tween(ms, (k) => { if (id === panRun) { book.pan = lerp(from, v, easeInOutCubic(k)); draw(); } });
}
const pageOfIndex = (index) => {
  const i = Math.max(0, index);
  return i % 2;
};
const pageOf = (w) => pageOfIndex(app.wins.indexOf(w));
// The page with the next free place on a spread (or the last occupied page, if it is full).
const pageFor = (spread) => {
  const count = clamp(app.wins.length - spread * 2, 0, 2);
  return pageOfIndex(spread * 2 + (count === 2 ? count - 1 : count));
};
// A swipe or an edge tap: to the other page of this spread, or a real turn to the next one.
// Turning back from the very first page shuts the cover.
onStep((dir) => {
  if (book.state !== "open" || ui.modal) return;
  closeLook();
  const at = (panAim ?? book.pan) >= 0.5 ? 1 : 0;      // quick swipes count from where the last one is heading
  if (dir > 0) {
    if (!at) panTo(1);
    else if (pages.spread + 1 < spreadCount()) { flip(1); panTo(0, 620); }
  } else if (at) panTo(0);
  else if (pages.spread > 0) { flip(-1); panTo(1, 620); }
  else closeDiary();
});

async function openDiary() {
  if (book.state !== "shut" || ui.modal) return;
  book.pan = panAim = pageFor(pages.spread);
  setIgnore(false);
  const hovered = bookEl.classList.contains("hover");
  bookEl.classList.remove("hover");
  await open({ hovered });
}
async function closeDiary() {
  if (book.state !== "open" || ui.modal) return;
  closeLook();
  await settled();                                    // a page in the air lands first
  if (!(await close())) return;
  settle();
  if (app.overlay && !pointerOn) setIgnore(true);
}
addEventListener("keydown", (e) => { if (e.key === "Escape" && !ui.modal) closeDiary(); });
bookEl.addEventListener("keydown", (e) => { if (e.key === "Enter" && book.state === "shut") { e.preventDefault(); openDiary(); } });
// A click on the desk closes the book, but only a plain click that both starts and ends clear of it:
// a page dragged past the edge, or a corner clicked a hair outside, does not count.
const clearOfBook = (x, y) => {
  const b = geometry().book, pad = phone() ? 2 : b.w * 0.05;
  return x < b.x - pad || x > b.x + b.w + pad || y < b.y - pad || y > b.y + b.h + pad;
};
let deskDown = null;
addEventListener("pointerdown", (e) => {
  deskDown = book.state === "open" && e.button === 0 && clearOfBook(e.clientX, e.clientY) ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
}, true);
$("desk").addEventListener("click", (e) => {
  const d = deskDown; deskDown = null;
  if (book.state !== "open" || ui.modal || !d || turning()) return;
  if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || performance.now() - d.t > 700) return;
  if (clearOfBook(e.clientX, e.clientY)) closeDiary();
});

// The ribbon's tail: a click turns to the latest page.
$("tailHit").addEventListener("click", (e) => {
  e.stopPropagation();
  if (book.state !== "open" || ui.modal) return;
  whenIdle(() => { flipTo(latest()); panTo(pageFor(latest()), 620); });
});

// ---------------------------------------------------------------- the shut book: click to open, drag to move
let down = null;
bookEl.addEventListener("pointerdown", (e) => {
  if (book.state !== "shut" || e.button !== 0 || !onBook(e.clientX, e.clientY)) return;
  down = { x: e.clientX, y: e.clientY, rest: { ...book.rest } };
  bookEl.setPointerCapture(e.pointerId);
});
bookEl.addEventListener("pointermove", (e) => {
  if (!down) return;
  const dx = e.clientX - down.x, dy = e.clientY - down.y;
  if (!dragging && Math.hypot(dx, dy) < 5) return;
  if (!app.overlay) return;                           // moving the book around is for the real desktop
  dragging = true;
  bookEl.classList.add("dragging");
  book.rest = inside({ x: down.rest.x + dx, y: down.rest.y + dy });
  place();
});
const release = (e) => {
  if (!down) return;
  const wasDrag = dragging, moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  down = null; dragging = false;
  bookEl.classList.remove("dragging");
  if (wasDrag) prefs.set("pos", book.rest);
  else if (e.type === "pointerup" && moved < 5) openDiary();
};
bookEl.addEventListener("pointerup", release);
bookEl.addEventListener("pointercancel", release);

// ---------------------------------------------------------------- adding a win: drop, paste, write
let chain = Promise.resolve();
const byDate = (a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0);
const spreadOf = (w) => Math.floor(Math.max(0, app.wins.indexOf(w)) / 2);
// When a picture is from. A date in the file's name wins ("Screenshot 2026-11-23 at 4.58.30 PM.png", or any
// name with 2026-11-23 in it), then the file's own date; one made just now is simply dated now.
function taken(file) {
  const m = /(\d{4})-(\d{2})-(\d{2})(?:\D{1,6}(\d{1,2})\.(\d{2})(?:\.(\d{2}))?\s*([ap]m)?)?/i.exec(file.name || "");
  if (m) {
    let h = m[4] ? +m[4] : 12;
    if (m[7]) h = (h % 12) + (/p/i.test(m[7]) ? 12 : 0);
    const d = new Date(+m[1], +m[2] - 1, +m[3], h, +(m[5] || 0), +(m[6] || 0));
    if (!isNaN(d) && d.getMonth() === +m[2] - 1 && d.getTime() < Date.now() - 60000) return d.toISOString();
    if (!isNaN(d) && d.getMonth() === +m[2] - 1 && d.getTime() <= Date.now()) return undefined;
  }
  return file.lastModified > 0 && file.lastModified < Date.now() - 60000 ? new Date(file.lastModified).toISOString() : undefined;
}
async function keep(entry, how = "show") {
  try {
    const w = await app.store.add(entry);
    app.wins.push(w);
    app.wins.sort(byDate);                            // an older picture goes in on its own day, not at the end
    if (how === "quiet") return;                      // part of a big batch: it is simply there when the book gets to it
    await (chain = chain.then(() => showAdd(w, how === "quick")).catch((e) => console.error(e)));
  } catch (err) {
    flash("shake");
    say("no se pudo guardar: " + (err.message || err));
  }
}
// Each selected picture starts its own page; more can be added from its zoom view.
async function addPictures(files) {
  const now = new Date().toISOString();
  const pictures = [...files].map((blob) => ({ blob, at: taken(blob) || now })).sort((a, b) => a.at.localeCompare(b.at));
  for (let i = 1; i < pictures.length; i++) {
    const previous = Date.parse(pictures[i - 1].at);
    if (Date.parse(pictures[i].at) <= previous) pictures[i].at = new Date(previous + 1).toISOString();
  }
  const shown = 4, from = pictures.length - shown, before = app.wins.length;
  for (let i = 0; i < pictures.length; i++) {
    if (from > 0 && i < from) say(`pegando página ${i + 1} de ${pictures.length}\u2026`, 0);
    else if (from > 0 && i === from) say("");
    await keep({ kind: "screenshot", text: "", blob: pictures[i].blob, createdAt: pictures[i].at },
      i < from ? "quiet" : i < pictures.length - 1 ? "quick" : "show");
  }
  const got = app.wins.length - before;
  if (got < pictures.length) say(`no se pudieron guardar ${pictures.length - got} de ${pictures.length} páginas de fotos`, 8000);
}
function addWin(data) {
  const files = [...(data.files || [])].filter((f) => f.type.startsWith("image/"));
  const text = files.length ? "" : (data.getData("text/plain") || "").trim();
  if (!files.length && !text) { flash("shake"); return; }
  return files.length ? addPictures(files) : keep({ kind: "note", text: text.slice(0, 2000) });
}
$("flat").addEventListener("lwa-press", (e) => {
  const t = e.detail.target;
  if (!(t instanceof Element) || ui.modal) return;
  const decorationButton = t.closest(".decorate");
  if (decorationButton) return openDecorations(decorationButton.dataset.id);
  const slot = t.closest(".slot[data-id]");
  if (slot && t.closest(".add-photos")) return pickMorePhotos(slot.dataset.id);
  if (t.closest(".slot.next .plus")) pickPictures();
});
const decorationPanel = $("decorations");
let decoratingId = null, decorationBusy = false;
function renderDecorationPanel(win) {
  const settings = normalizeDecorations(win.decorations);
  for (const button of $("dFrames").children) {
    const selected = button.dataset.frame === settings.frame;
    button.classList.toggle("on", selected);
    button.setAttribute("aria-pressed", String(selected));
    button.disabled = decorationBusy;
  }
  for (const button of $("dFrameColors").children) {
    const selected = button.dataset.frameColor === settings.frameColor;
    button.classList.toggle("on", selected);
    button.setAttribute("aria-pressed", String(selected));
    button.disabled = decorationBusy || settings.frame === "none";
  }
  for (const button of $("dStickerChoices").children) button.disabled = decorationBusy;
  $("dStickerCount").textContent = `${settings.stickers.length} añadidos`;
  const lastSticker = settings.stickers[settings.stickers.length - 1];
  const removeButton = $("dRemoveSticker");
  const lastLabel = PAGE_DECORATION_STICKERS.find((item) => item.id === lastSticker?.id)?.label;
  removeButton.textContent = lastSticker ? `quitar el último sticker (${lastLabel})` : "quitar el último sticker";
  removeButton.disabled = decorationBusy || !lastSticker;
}
function openDecorations(id) {
  const win = app.wins.find((entry) => entry.id === id);
  if (!win) return say("no se encontró la página que quieres decorar");
  decoratingId = id;
  $("dStatus").textContent = "";
  renderDecorationPanel(win);
  decorationPanel.hidden = false;
  decorationPanel.focus();
  ui.modal++;
}
async function persistDecorations(win, next) {
  const previous = normalizeDecorations(win.decorations);
  try {
    await app.store.update(win, { decorations: normalizeDecorations(next) });
  } catch (error) {
    win.decorations = previous;
    whenIdle(() => setWins(app.wins, app.store, { jump: false }));
    throw error;
  }
  whenIdle(() => setWins(app.wins, app.store, { jump: false }));
}
function closeDecorations() {
  if (decorationPanel.hidden) return;
  decorationPanel.hidden = true;
  decoratingId = null;
  ui.modal = Math.max(0, ui.modal - 1);
}
async function saveDecorations(next) {
  if (decorationBusy || !decoratingId) return;
  const win = app.wins.find((entry) => entry.id === decoratingId);
  if (!win) {
    $("dStatus").textContent = "no se encontró la página que quieres decorar";
    return;
  }
  decorationBusy = true;
  renderDecorationPanel(win);
  $("dStatus").textContent = "guardando…";
  try {
    await persistDecorations(win, next);
    $("dStatus").textContent = "";
  } catch (error) {
    $("dStatus").textContent = "no se pudieron guardar las decoraciones";
    say("no se pudieron guardar las decoraciones: " + (error.message || error));
  } finally {
    decorationBusy = false;
    const current = app.wins.find((entry) => entry.id === decoratingId);
    if (current) renderDecorationPanel(current);
  }
}
for (const frame of PAGE_DECORATION_FRAMES) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "dChoice";
  button.dataset.frame = frame.id;
  button.textContent = frame.label;
  $("dFrames").append(button);
}
for (const color of PAGE_FRAME_COLORS) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "dSwatch";
  button.dataset.frameColor = color.id;
  button.style.backgroundColor = color.value;
  button.setAttribute("aria-label", color.label);
  button.title = color.label;
  $("dFrameColors").append(button);
}
for (const sticker of PAGE_DECORATION_STICKERS) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "dChoice dSticker";
  button.dataset.sticker = sticker.id;
  button.textContent = sticker.symbol;
  button.setAttribute("aria-label", `Agregar ${sticker.label}`);
  $("dStickerChoices").append(button);
}
$("dClose").addEventListener("click", closeDecorations);
decorationPanel.addEventListener("pointerdown", (event) => {
  if (event.target === decorationPanel) closeDecorations();
});
decorationPanel.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button || decorationBusy) return;
  const win = app.wins.find((entry) => entry.id === decoratingId);
  if (!win) return;
  const settings = normalizeDecorations(win.decorations);
  if (button.dataset.frame != null) return void saveDecorations({ ...settings, frame: button.dataset.frame });
  if (button.dataset.frameColor != null)
    return void saveDecorations({ ...settings, frameColor: button.dataset.frameColor });
  if (button.dataset.sticker) {
    const sticker = newPageSticker(button.dataset.sticker, settings.stickers.length);
    return void saveDecorations({ ...settings, stickers: [...settings.stickers, sticker] });
  }
  if (button === $("dRemoveSticker") && settings.stickers.length)
    return void saveDecorations({ ...settings, stickers: settings.stickers.slice(0, -1) });
});
addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !decorationPanel.hidden) closeDecorations();
});
let stickerDrag = null;
const flatElement = $("flat");
flatElement.addEventListener("pointerdown", (event) => {
  const sticker = event.target instanceof Element ? event.target.closest(".page-sticker") : null;
  if (!sticker || ui.modal || (event.pointerType === "mouse" && event.button !== 0)) return;
  const page = sticker.closest(".page"), bounds = page.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  stickerDrag = {
    sticker,
    winId: sticker.dataset.winId,
    index: Number(sticker.dataset.stickerIndex),
    bounds,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    initialX: parseFloat(sticker.style.left),
    initialY: parseFloat(sticker.style.top),
    savedX: Number(sticker.dataset.x),
    savedY: Number(sticker.dataset.y),
    x: Number(sticker.dataset.x),
    y: Number(sticker.dataset.y),
    moved: false,
  };
  sticker.setPointerCapture(event.pointerId);
  event.preventDefault();
  event.stopPropagation();
}, true);
function moveSticker(event) {
  const drag = stickerDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  event.preventDefault();
  event.stopPropagation();
  const width = drag.sticker.offsetWidth, height = drag.sticker.offsetHeight;
  const minX = width / drag.bounds.width * 50, minY = height / drag.bounds.height * 50;
  drag.x = clamp(drag.initialX + (event.clientX - drag.startX) / drag.bounds.width * 100, minX, 100 - minX);
  drag.y = clamp(drag.initialY + (event.clientY - drag.startY) / drag.bounds.height * 100, minY, 100 - minY);
  drag.moved ||= Math.abs(drag.x - drag.initialX) > 0.1 || Math.abs(drag.y - drag.initialY) > 0.1;
  drag.sticker.style.left = `${drag.x}%`;
  drag.sticker.style.top = `${drag.y}%`;
}
function endStickerDrag(event, save) {
  const drag = stickerDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  if (save) moveSticker(event);
  stickerDrag = null;
  event.preventDefault();
  event.stopPropagation();
  if (!save) {
    drag.sticker.style.left = `${Math.min(96, Math.max(4, drag.savedX))}%`;
    drag.sticker.style.top = `${Math.min(96, Math.max(4, drag.savedY))}%`;
    return;
  }
  if (!drag.moved) return;
  const win = app.wins.find((entry) => entry.id === drag.winId);
  if (!win) return say("no se encontró la página que quieres decorar");
  const settings = normalizeDecorations(win.decorations);
  if (!settings.stickers[drag.index]) return say("no se encontró el sticker que quieres mover");
  const stickers = settings.stickers.map((item, index) => index === drag.index
    ? { ...item, x: Number(drag.x.toFixed(2)), y: Number(drag.y.toFixed(2)) }
    : item);
  void persistDecorations(win, { ...settings, stickers })
    .catch((error) => say("no se pudo guardar la posición del sticker: " + (error.message || error)));
}
flatElement.addEventListener("pointermove", moveSticker, true);
flatElement.addEventListener("pointerup", (event) => endStickerDrag(event, true), true);
flatElement.addEventListener("pointercancel", (event) => endStickerDrag(event, false), true);
function pickPictures() {
  const input = $("pics");
  input.value = "";
  input.onchange = () => { const files = [...(input.files || [])].filter((f) => f.type.startsWith("image/")); if (files.length) addPictures(files); };
  input.click();
}
function pickMorePhotos(id) {
  const win = app.wins.find((entry) => entry.id === id);
  if (!win) return;
  const input = $("morePics");
  input.value = "";
  input.onchange = () => {
    const files = [...(input.files || [])].filter((file) => file.type.startsWith("image/"));
    input.value = "";
    if (!files.length) return;
    const remaining = MAX_PHOTOS_PER_PAGE - photoList(win).length;
    if (files.length > remaining) {
      say(`no se pudo agregar: puedes seleccionar ${remaining} foto${remaining === 1 ? "" : "s"} más como máximo`);
      return;
    }
    app.store.appendPhotos(win, files).then(() => {
      whenIdle(() => setWins(app.wins, app.store, { jump: false }));
      say(files.length === 1 ? "foto agregada." : "fotos agregadas.");
    }).catch((error) => say("no se pudieron agregar las fotos: " + (error.message || error)));
  };
  input.click();
}
// The add animation, over everything else. One at a time; a second win waits its turn.
async function showAdd(w, quick) {
  while (book.state === "moving" || ui.modal) await wait(60);
  ui.modal++;
  try {
    const wasShut = book.state === "shut";
    closeLook();
    await settled();
    pages.pending = w.id;
    if (wasShut) {                                    // it opens at the page the win goes on
      setWins(app.wins, app.store);
      show(spreadOf(w));
      book.pan = panAim = pageOf(w);
      setIgnore(false);
      bookEl.classList.remove("hover");
      await open({ ms: 800 });
    } else {                                          // already open: one real turn to that page, if it is elsewhere
      setWins(app.wins, app.store, { jump: false });
      await Promise.all([flipTo(spreadOf(w)), panTo(pageOf(w), 620)]);
    }
    await land(w, quick ? 140 : 750);
    pages.pending = null;                             // and it stays open: add a note, look around, close it yourself
  } finally { pages.pending = null; ui.modal--; }
}

// "What went well?": a slip of paper in the page (there are no extra windows).
const wEl = $("write"), wField = $("wField"), wPic = $("wPic");
let wBlob = null;
function writeWin() {
  if (ui.modal || book.state === "moving" || !wEl.hidden) return;
  ui.modal++;
  wBlob = null; wPic.hidden = true; wPic.removeAttribute("src"); wField.value = "";
  wEl.hidden = false;
  setIgnore(false);
  wField.focus();
}
function endWrite(save) {
  if (wEl.hidden) return;
  wEl.hidden = true; ui.modal--;
  const text = wField.value.trim(), blob = wBlob;
  wBlob = null;
  if (app.overlay && !pointerOn && book.state === "shut") setIgnore(true);
  if (save && (blob || text)) keep(blob ? { kind: "screenshot", text, blob } : { kind: "note", text });
}
wField.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); endWrite(true); }
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); endWrite(false); }
});
wField.addEventListener("paste", (e) => {
  const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith("image/"));
  if (!file) return;
  e.preventDefault();
  wBlob = file; wPic.src = URL.createObjectURL(file); wPic.hidden = false;
});
wEl.addEventListener("pointerdown", (e) => { if (e.target === wEl) endWrite(true); });

addEventListener("dragover", (e) => { e.preventDefault(); point(e.clientX, e.clientY); });
addEventListener("drop", (e) => {
  e.preventDefault();
  if (ui.modal || (book.state === "shut" && !onBook(e.clientX, e.clientY))) return;
  addWin(e.dataTransfer);
});
addEventListener("paste", (e) => {
  if (e.target.closest?.("input, textarea, [contenteditable]") || ui.modal) return;
  addWin(e.clipboardData);
});

// ---------------------------------------------------------------- storage
async function loadWins() {
  const store = app.store, load = ++winsLoad;
  try {
    const wins = await store.list();
    if (load !== winsLoad || store !== app.store) return;
    app.wins = wins;
  } catch (err) {
    if (load === winsLoad && store === app.store) say("no se pudieron leer tus logros: " + (err.message || err), 0);
    return;
  }
  whenIdle(() => { if (load === winsLoad && store === app.store) setWins(app.wins, store); });
}
async function stopRealtime() {
  if (!stopCloudChanges) return;
  const stop = stopCloudChanges;
  stopCloudChanges = null;
  try { await stop(); }
  catch (err) { say("no se pudo cerrar la sincronización: " + (err.message || err)); }
}
async function selectDiary(diary, expectedRun = null) {
  const store = cloudStorage(cloudClient, diary.id);
  const wins = await store.list();
  if (expectedRun !== null && expectedRun !== sessionRun) return;
  await stopRealtime();
  if (expectedRun !== null && expectedRun !== sessionRun) return;
  app.diary = diary;
  app.store = store;
  app.wins = wins;
  const load = ++winsLoad;
  whenIdle(() => { if (load === winsLoad && app.store === store) setWins(wins, store); });
  stopCloudChanges = app.store.subscribe(() => { void loadWins(); });
  renderCloudPanel();
}
async function applyCloudSession(session) {
  if (!cloudClient) return;
  const user = session?.user || null;
  const userId = user?.id || null;
  if (userId === appliedSessionUserId) return;
  const run = ++sessionRun;
  if (!user) {
    await stopRealtime();
    if (run !== sessionRun) return;
    appliedSessionUserId = null;
    cloudUser = null;
    app.diary = null;
    app.store = personalStore;
    app.wins = [];
    await loadWins();
    renderCloudPanel();
    return;
  }
  const diary = await findDiary(cloudClient, user.id);
  if (run !== sessionRun) return;
  if (diary) await selectDiary(diary, run);
  else {
    await stopRealtime();
    if (run !== sessionRun) return;
    app.diary = null;
    app.store = personalStore;
    app.wins = [];
    await loadWins();
  }
  if (run !== sessionRun) return;
  appliedSessionUserId = userId;
  cloudUser = user;
  renderCloudPanel();
}
async function ensureCloudClient() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error("configura la URL y la clave pública en js/cloud-config.js");
  }
  if (cloudClient) return cloudClient;
  cloudClient = await connectSupabase(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data, error } = cloudClient.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") {
      passwordRecovery = true;
      setTimeout(openCloudPanel, 0);
    }
    setTimeout(() => {
      applyCloudSession(session).catch((err) => {
        const message = "no se pudo actualizar el diario compartido: " + (err.message || err);
        if (!cloudPanel.hidden) $("cStatus").textContent = message;
        say(message, 0);
      });
    }, 0);
  });
  if (error) throw error;
  return cloudClient;
}
function renderCloudPanel() {
  const configured = !!(SUPABASE_URL && SUPABASE_ANON_KEY);
  $("cAuth").hidden = !configured || !cloudClient || (!!cloudUser && !passwordRecovery);
  $("cSignInForm").hidden = passwordRecovery;
  $("cAuthActions").hidden = passwordRecovery;
  $("cRecovery").hidden = !passwordRecovery;
  $("cAccount").hidden = !configured || !cloudClient || !cloudUser || passwordRecovery;
  $("cNoDiary").hidden = !cloudUser || !!app.diary;
  $("cHasDiary").hidden = !app.diary;
  $("cAccountEmail").textContent = cloudUser?.email || "";
  $("cDiaryName").textContent = app.diary?.name || "";
  $("cIntro").textContent = !configured
    ? "La sincronización necesita configurar un proyecto de Supabase. Consulta LEEME.md."
    : "Cada persona usa su propia cuenta. Las entradas del diario compartido se sincronizan entre sus dispositivos.";
  if (!configured) $("cStatus").textContent = "Falta configurar js/cloud-config.js y ejecutar supabase/setup.sql.";
}
function openCloudPanel() {
  closeLook();
  if (!cloudPanel.hidden) return;
  ui.modal++;
  cloudPanel.hidden = false;
  $("cStatus").textContent = "";
  $("cInviteWrap").hidden = true;
  $("cCopyInvite").hidden = true;
  renderCloudPanel();
  if (SUPABASE_URL && SUPABASE_ANON_KEY) {
    $("cStatus").textContent = "conectando…";
    ensureCloudClient()
      .then(async (client) => {
        const { data, error } = await client.auth.getSession();
        if (error) throw error;
        await applyCloudSession(data.session);
        renderCloudPanel();
        if (!$("cStatus").textContent.startsWith("no se pudo")) $("cStatus").textContent = "";
      })
      .catch((err) => { $("cStatus").textContent = "no se pudo conectar: " + (err.message || err); });
  }
}
function closeCloudPanel() {
  if (cloudPanel.hidden) return;
  cloudPanel.hidden = true;
  ui.modal = Math.max(0, ui.modal - 1);
}
async function cloudAction(loading, action) {
  if (cloudBusy) return;
  cloudBusy = true;
  cloudPanel.querySelectorAll("button, input").forEach((control) => {
    if (control.id !== "cClose") control.disabled = true;
  });
  $("cStatus").textContent = loading;
  try { await action(); }
  catch (err) { $("cStatus").textContent = "no se pudo completar: " + (err.message || err); }
  finally {
    cloudBusy = false;
    cloudPanel.querySelectorAll("button, input").forEach((control) => {
      if (control.id !== "cClose") control.disabled = false;
    });
  }
}
async function restoreCloudSession() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return;
  try {
    const client = await ensureCloudClient();
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    await applyCloudSession(data.session);
  } catch (err) {
    say("no se pudo iniciar la sincronización: " + (err.message || err), 0);
  }
}
function inviteStatus(code) {
  $("cInviteCode").textContent = code;
  $("cInviteWrap").hidden = false;
  $("cCopyInvite").hidden = false;
}
$("cClose").addEventListener("click", closeCloudPanel);
cloudPanel.addEventListener("pointerdown", (event) => {
  if (event.target === cloudPanel) closeCloudPanel();
});
addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !cloudPanel.hidden) closeCloudPanel();
});
$("cSignInForm").addEventListener("submit", (event) => {
  event.preventDefault();
  void cloudAction("iniciando sesión…", async () => {
    const client = await ensureCloudClient();
    const { data, error } = await client.auth.signInWithPassword({
      email: $("cEmail").value.trim(),
      password: $("cPassword").value,
    });
    if (error) throw error;
    await applyCloudSession(data.session);
    $("cPassword").value = "";
    $("cStatus").textContent = app.diary ? "diario sincronizado." : "sesión iniciada; crea un diario o únete con un código.";
  });
});
$("cSignUp").addEventListener("click", () => {
  void cloudAction("creando cuenta…", async () => {
    const client = await ensureCloudClient();
    if (!$("cEmail").validity.valid || $("cPassword").value.length < 8) {
      throw new Error("escribe un correo válido y una contraseña de al menos 8 caracteres");
    }
    const { data, error } = await client.auth.signUp({
      email: $("cEmail").value.trim(),
      password: $("cPassword").value,
      options: { emailRedirectTo: location.href.split("#")[0] },
    });
    if (error) throw error;
    $("cPassword").value = "";
    if (data.session) {
      await applyCloudSession(data.session);
      $("cStatus").textContent = "cuenta creada.";
    } else {
      $("cStatus").textContent = "revisa tu correo para confirmar la cuenta y luego inicia sesión.";
    }
  });
});
$("cReset").addEventListener("click", () => {
  void cloudAction("enviando enlace…", async () => {
    const email = $("cEmail").value.trim();
    if (!email) throw new Error("escribe tu correo primero");
    const client = await ensureCloudClient();
    const { error } = await client.auth.resetPasswordForEmail(email, {
      redirectTo: location.href.split("#")[0],
    });
    if (error) throw error;
    $("cStatus").textContent = "si el correo está registrado, llegará un enlace para restablecer la contraseña.";
  });
});
$("cRecovery").addEventListener("submit", (event) => {
  event.preventDefault();
  void cloudAction("actualizando contraseña…", async () => {
    const password = $("cNewPassword").value;
    if (password.length < 8) throw new Error("usa una contraseña de al menos 8 caracteres");
    const { error } = await (await ensureCloudClient()).auth.updateUser({ password });
    if (error) throw error;
    passwordRecovery = false;
    $("cNewPassword").value = "";
    renderCloudPanel();
    $("cStatus").textContent = "contraseña actualizada.";
  });
});
$("cCreateDiary").addEventListener("click", () => {
  void cloudAction("creando el diario compartido…", async () => {
    const client = await ensureCloudClient();
    const id = await createDiary(client, prefs.get("name", DEFAULT_NAME));
    await selectDiary({ id, name: prefs.get("name", DEFAULT_NAME) });
    $("cStatus").textContent = "diario creado. Añade los recuerdos locales de este dispositivo y genera un código para invitar a la otra persona.";
  });
});
$("cJoinForm").addEventListener("submit", (event) => {
  event.preventDefault();
  void cloudAction("uniéndote al diario…", async () => {
    const client = await ensureCloudClient();
    const id = await joinDiary(client, $("cJoinCode").value);
    const diary = await findDiary(client, cloudUser.id);
    if (!diary || diary.id !== id) throw new Error("no se pudo confirmar el diario compartido");
    await selectDiary(diary);
    $("cJoinCode").value = "";
    $("cStatus").textContent = "ya están en el mismo diario.";
  });
});
$("cImportLocal").addEventListener("click", () => {
  void cloudAction("añadiendo recuerdos de este dispositivo…", async () => {
    const localWins = await personalStore.list();
    const count = await importWins(localWins, app.wins,
      (win, index) => personalStore.blob(win, index),
      (entry) => app.store.add(entry));
    await loadWins();
    $("cStatus").textContent = count
      ? `se añadieron ${count} recuerdos; los originales siguen guardados en este dispositivo.`
      : "no había recuerdos nuevos para añadir.";
  });
});
$("cMakeInvite").addEventListener("click", () => {
  void cloudAction("creando código…", async () => {
    const code = await createInvite(await ensureCloudClient(), app.diary.id);
    inviteStatus(code);
    $("cStatus").textContent = "comparte este código con la otra persona; vence en siete días.";
  });
});
$("cCopyInvite").addEventListener("click", () => {
  void cloudAction("copiando código…", async () => {
    if (!navigator.clipboard?.writeText) throw new Error("este navegador no permite copiar; selecciona el código y cópialo manualmente");
    await navigator.clipboard.writeText($("cInviteCode").textContent);
    $("cStatus").textContent = "código copiado.";
  });
});
$("cSignOut").addEventListener("click", () => {
  void cloudAction("cerrando sesión…", async () => {
    const { error } = await (await ensureCloudClient()).auth.signOut();
    if (error) throw error;
    await applyCloudSession(null);
    $("cStatus").textContent = "sesión cerrada; este dispositivo vuelve a su diario local.";
  });
});
async function useFiles() {
  const files = fileStorage(app.desktop);
  try {
    await files.list();                               // proves the folder can be read before switching
    const old = personalStore;
    personalStore = files;
    if (app.store !== old && app.store.kind === "cloud") {
      if (old.kind === "browser") await migrate(old, files);
      return;
    }
    app.store = files;
    if (old.kind === "browser") await migrate(old, files);
    await loadWins();
  } catch (err) { say("se sigue usando el almacenamiento de este navegador: " + (err.message || err)); }
}

// ---------------------------------------------------------------- back up and restore
const downloads = Promise.resolve(window.claude?.use?.("downloads")).catch(() => null);
const dataUrl = (blob) => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = bad; r.readAsDataURL(blob); });
function fromDataUrl(u) {
  const [head, body] = String(u).split(",", 2), bin = atob(body), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: /^data:([^;]+)/.exec(head)?.[1] || "image/png" });
}
async function backup(note) {
  if (!app.wins.length) return note("aún no hay nada que copiar");
  note("reuniendo tus logros\u2026");
  try {
    const data = await buildBackup(app.wins, (w, index) => app.store.blob(w, index), dataUrl);
    const total = app.wins.length;
    const filename = `little-wins-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const dl = await Promise.race([downloads, wait(1500).then(() => null)]);
    if (dl) {
      try { await dl.save({ filename, data }); return note(`copia hecha: ${total} logros`); }
      catch (e) { if (e?.code === "declined") return note("no se guardó"); }
    }
    const file = new File([data], filename, { type: data.type });
    if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return note(`copia compartida: ${total} logros`); }
      catch (e) { if (e?.name === "AbortError") return note("no se guardó"); }
    }
    const a = document.createElement("a");              // where the page may not save files itself
    a.href = URL.createObjectURL(data); a.download = filename; a.click();
    note("revisa tu carpeta de descargas para confirmar la copia");
  } catch (e) { note("no se pudo hacer la copia: " + (e.message || e)); }
}
function restore(note) {
  const input = $("pick");
  input.value = "";
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const n = await restoreBackup(await file.text(), app.wins, (entry) => app.store.add(entry), fromDataUrl);
      await loadWins();
      note(n ? `logros restaurados: ${n}` : "esos logros ya están aquí");
    } catch (e) { note("no se pudo restaurar: " + (e.message || e)); }
  };
  input.click();
}

initZoom({
  find: (id) => app.wins.find((w) => w.id === id),
  save: (w, text) => app.store.update(w, { text }),
  async redate(w, createdAt) {                        // the win moves to its new day, and the book turns to it
    try { await app.store.update(w, { createdAt }); } catch (e) { return say("no se pudo cambiar el día: " + (e.message || e)); }
    app.wins.sort(byDate);
    whenIdle(() => { setWins(app.wins, app.store, { jump: false }); flipTo(spreadOf(w)); panTo(pageOf(w), 620); });
  },
  say,
  async remove(w) {
    try { await app.store.remove(w); }
    catch (e) { await loadWins(); return say("no se pudo quitar: " + (e.message || e)); }
    app.wins = app.wins.filter((x) => x !== w);
    whenIdle(() => setWins(app.wins, app.store, { jump: false }));
  },
});
initStats(() => app.wins);
initLook({
  backup, restore, cloud: openCloudPanel,
  stats() { openStats(); },
  count: () => app.wins.length,
  kept: () => (app.store.kind === "files" ? "irán a la Papelera."
    : app.store.kind === "cloud" ? "se quitarán del diario compartido para ambos."
      : "no se puede deshacer; haz antes una copia si los quieres conservar."),
  async clearAll() {
    const all = [...app.wins];
    let left = 0;
    for (const w of all) {
      try { await app.store.remove(w); app.wins = app.wins.filter((x) => x !== w); }
      catch { left++; }
    }
    if (left) await loadWins();
    prefs.set("example", prefs.get("example", null) || "cleared");     // an emptied diary stays empty
    prefs.set("draft", null);
    whenIdle(() => setWins(app.wins, app.store));
    return left ? `no se pudieron quitar ${left}` : "el diario está vacío";
  },
  folder: () => (app.store.reveal ? () => app.store.reveal().catch(() => {}) : null),
  where: () => (app.store.kind === "files" ? "tus logros son archivos en Documentos / Little Wins Artifact"
    : app.store.kind === "cloud" ? "diario compartido: sincronizado con la nube"
      : `guardados solo en este ${deviceWord()}; haz una copia de vez en cuando`),
  // The hotkey and the menu bar item each need their own permission, so they are asked for one at a time, when wanted.
  async desk() {
    const d = app.desktop;
    if (!d) return [];
    const st = await d.permissions.state().catch(() => ({}));
    return [["shortcuts", "atajo (ctrl+opt+W)"], ["menu-bar", "icono en la barra de menús"]]
      .filter(([n]) => st[n] && st[n] !== "unavailable")
      .map(([n, label]) => ({ label, on: st[n] === "granted", async ask() {
        let r;
        try {
          if (st[n] === "denied") { await d.permissions.manage(); r = await d.permissions.state(); }
          else r = await d.permissions.request([n]);
        } catch { return false; }
        st[n] = r[n];
        await extras(r).catch(() => {});
        return r[n] === "granted";
      } }));
  },
  // How big the shut diary is on the desktop. It keeps its middle where it was; if open, it shuts to the new size.
  sizes() {
    if (!app.overlay) return null;
    return { all: Object.keys(SIZES), now: prefs.get("size", "medium"), set(name) {
      const was = book.size, c = { x: book.rest.x + was / 2, y: book.rest.y + was / 2 };
      prefs.set("size", name);
      book.size = restPx();
      book.rest = inside({ x: c.x - book.size / 2, y: c.y - book.size / 2 });
      prefs.set("pos", book.rest);
      place();
    } };
  },
  renamed() { stamp(); whenIdle(() => setWins(app.wins, app.store, { jump: false })); },
  recovered() { place(); app.desktop?.app.dock.setIcon(icon()).catch(() => {}); },
});

// ---------------------------------------------------------------- installed app
function icon() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d");
  g.translate(128, 128); g.rotate(-0.12);
  g.fillStyle = "#b3261e"; g.fillRect(-34, 70, 20, 52);
  g.fillStyle = coverHex(); g.beginPath(); g.roundRect(-74, -104, 148, 208, [4, 22, 22, 4]); g.fill();
  g.fillStyle = "rgba(255,255,255,.14)"; g.fillRect(40, -104, 13, 208);
  return c.toDataURL("image/png");
}
function trayIcon() {                                   // a template: black on transparent
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  g.fillStyle = "#000";
  g.beginPath(); g.roundRect(15, 6, 36, 48, [2, 7, 7, 2]); g.fill();
  g.fillRect(24, 50, 6, 12);
  g.clearRect(41, 6, 2.5, 48);
  return c.toDataURL("image/png");
}
// Hotkeys and the menu bar item: each only if its permission is there.
async function extras(st) {
  const d = app.desktop, front = (fn) => async () => { await d.window.show().catch(() => {}); fn(); };
  if (st.shortcuts === "granted" && !app.keys) {
    app.keys = true;
    d.globalShortcut.register("Control+Alt+W", front(writeWin)).catch(() => {});
  }
  if (st["menu-bar"] === "granted" && !app.tray) {
    app.tray = true;
    d.tray.set({ icon: trayIcon(), toolTip: prefs.get("name", DEFAULT_NAME), menu: [
      { label: "Abrir el diario", click: front(openDiary) },
      { label: "Escribir un logro", click: front(writeWin) },
    ] }).catch(() => { app.tray = false; });
  }
}

async function startOverlay() {
  const w = app.desktop.window;
  const r = await w.setOptions(OPTIONS);              // same values every time: different ones reload the page
  if (r.reloading) return false;
  if (r.applied === "next_open") { say("cierra Little Wins y vuelve a abrirlo para ponerlo en el escritorio", 0); return false; }
  let b = await w.getBounds();
  const displays = await app.desktop.screen.getAllDisplays();
  const mx = b.x + b.width / 2, my = b.y + b.height / 2;
  const d = displays.find((s) => mx >= s.bounds.x && mx < s.bounds.x + s.bounds.width
    && my >= s.bounds.y && my < s.bounds.y + s.bounds.height) || displays[0];
  await w.setBounds(d.workArea);
  for (let i = 0; i < 20; i++) {                      // trust what the window became, not what was asked
    b = await w.getBounds();
    if (Math.abs(b.width - d.workArea.width) < 2 && Math.abs(b.height - d.workArea.height) < 2) break;
    await wait(50);
  }
  app.win = b;
  app.overlay = true;
  document.body.classList.add("overlay");
  await wait(60);
  settle();
  setIgnore(true);
  watchCursor();
  return true;
}

async function lightUp() {
  const d = await (window.claude?.use?.("desktop") ?? null);
  if (!d?.window) {                                   // a browser, or desktop features are off
    const st = await d?.install?.state().catch(() => "unavailable");
    if (st === "available") offer("instalar como app de Mac", () => d.install.request().catch(() => {}));
    return;
  }
  app.desktop = d;
  if (greeting()) await d.window.place({ anchor: "center", width: 1000, height: 720 }).catch(() => {});   // room for the hello card
  d.app.dock.setIcon(icon()).catch(() => {});
  const apply = async (st) => {
    if (st.overlay === "granted" && !app.overlay) await startOverlay().catch((e) => say("ventana flotante: " + e.message));
    if (st["full-access"] === "granted" && personalStore.kind !== "files") await useFiles();
    await extras(st).catch(() => {});
  };
  const st = await d.permissions.state().catch(() => ({}));
  await apply(st);
  const ask = ["overlay"].filter((n) => st[n] === "prompt");   // one question; the hotkey and menu bar item are switched on under Ajustes
  if (ask.length) offer("poner el diario en mi escritorio", async () => {     // asked from a click, never on load
    hint.textContent = "";
    await apply(await d.permissions.request(ask).catch(() => ({})));
  });
}

// ---------------------------------------------------------------- start
navigator.storage?.persist?.().catch(() => {});        // ask the browser not to evict the diary
addEventListener("lwa-storage-lost", () => say("este navegador no conservará los logros al cerrar la página", 0));
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch((error) => {
    console.error("No se pudo activar el modo sin conexión del diario.", error);
    say("no se pudo activar el modo sin conexión", 0);
  });
}
const savedName = prefs.get("name", "");
if (!savedName || savedName === "pequeños logros") prefs.set("name", DEFAULT_NAME);
const savedCover = prefs.get("cover", "red"), initialCover = savedCover === "pink" ? "pink" : "red";
if (savedCover !== initialCover) prefs.set("cover", initialCover);
await loadArt(initialCover).catch(() => loadArt("black"));   // a cover whose art is not here yet
placePages();
document.fonts?.ready.then(() => { if (book.state === "shut") settle(); });   // the card's height changes with its font
await hello({ open: openDiary, done() { settle(); whenIdle(() => setWins(app.wins, app.store, { jump: false })); } });
settle();
// test hook: hold the motion at any point, and look at state
window.__lwa = { app, book, pages, writeWin, ui, turn: turnDebug, pose(v) { book.state = v >= 1 ? "open" : v > 0 ? "moving" : "shut"; bookEl.classList.toggle("busy", v > 0); book.t = v; draw(); } };
await loadWins();
await restoreCloudSession();
const exampleId = prefs.get("example", null), example = app.wins.find((w) => w.id === exampleId);
if (app.store.kind !== "cloud" && example && example.kind === "screenshot" && example.image && prefs.get("exampleArtVersion", 0) < 1) {
  try {
    const blob = await (await fetch("art/example.png")).blob();
    await app.store.replaceImage(example, blob);
    prefs.set("exampleArtVersion", 1);
    whenIdle(() => setWins(app.wins, app.store, { jump: false }));
  } catch (e) { say("no se pudo actualizar la imagen de ejemplo: " + (e.message || e)); }
}
// An empty diary gets one example win taped in, once, so it is clear what goes here. It can be removed like any other.
if (app.store.kind !== "cloud" && !app.wins.length && !prefs.get("example", null)) {
  try {
    const blob = await (await fetch("art/example.png")).blob();
    const w = await app.store.add({ kind: "screenshot", text: "esto me alegró la semana", blob });
    prefs.set("example", w.id);
    prefs.set("exampleArtVersion", 1);
    await loadWins();
  } catch { /* the diary just starts empty */ }
}
await lightUp().catch(() => {});
// A new version reloads the page: a half-typed note comes back where it was.
const draft = prefs.get("draft", null), at = draft ? app.wins.findIndex((w) => w.id === draft.id) : -1;
if (at >= 0 && book.state === "shut") { await openDiary(); whenIdle(() => { show(Math.floor(at / 2)); openZoom(draft.id, draft.text); }); }
