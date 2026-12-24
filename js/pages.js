// What is on the pages. Oldest first, one win per page, then 40 blank spreads.
// Win text is only ever set with textContent; pictures are blob: URLs from storage.
// Each page of each spread is its own element; the spreads either side of the open one are built
// ahead of time and parked in a hidden holder, so a page can be picked up instantly.
import { $, prefs } from "./util.js";
import { book } from "./book.js";

const PER = 2, BLANK = 40;
const TILT = [-1.2, 1, 1.4, -0.9];
const TAPE = ["#d9bd85", "#8fbcae"];
const DAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
                "septiembre", "octubre", "noviembre", "diciembre"];

export const pages = { wins: [], store: null, spread: 0, pending: null };   // pending: a win whose print has not landed yet
export const slots = [$("slotL"), $("slotR")];
const holder = $("pre");
const built = new Map();                              // "spread:side" -> element

export const written = () => Math.ceil(pages.wins.length / PER);          // spreads with something on them
export const spreadCount = () => Math.max(1, written()) + BLANK;
export const latest = () => Math.max(0, written() - 1);

const make = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

// Longer captions give the photo less height so both remain readable on one page.
function size(img, win) {
  const w = win.width || 4, h = win.height || 3, k = Math.min(27 / w, (win.text.length > 20 ? 12.2 : 14.5) / h);
  img.style.width = `calc(var(--u) * ${(w * k).toFixed(2)})`;
  img.style.aspectRatio = `${w} / ${h}`;
}

function note(text) {
  const e = make("span", "note", text);
  e.style.setProperty("--note-scale", Math.max(1.25, 2.5 * (1 - text.length / 560)).toFixed(3));
  return e;
}

function slot(win, index) {
  const s = make("div", "slot");
  s.dataset.id = win.id;
  if (pages.pending === win.id) s.classList.add("pending");
  const d = new Date(win.createdAt);
  const date = make("span", "date", `${DAYS[d.getDay()]} ${d.getDate()}`);
  if (win.kind === "screenshot" && win.image) {
    s.classList.add("photo");
    const print = make("div", "print");
    print.style.setProperty("--tilt", TILT[index % 4] + "deg");
    const tape = make("div", "tape");
    tape.style.setProperty("--tape", TAPE[index % 2]);
    const img = make("img");
    img.loading = "lazy";
    img.decoding = "async";
    img.alt = ""; img.draggable = false;
    size(img, win);
    const store = pages.store;
    img.onerror = () => {                              // the link did not load: try the picture another way, once each
      const step = (img.dataset.tried = String(+(img.dataset.tried || 0) + 1));
      const shipped = () => { if (win.id === prefs.get("example", null)) img.src = "art/example.png"; };
      if (step === "1" && store.plain) store.plain(win).then((u) => (u ? (img.src = u) : shipped()), shipped);
      else if (step === "1" || step === "2") { img.dataset.tried = "3"; shipped(); }
    };
    store.url(win).then((u) => { if (u) img.src = u; }).catch(() => {});
    print.append(tape, img);
    const cap = make("div", "cap");
    cap.append(date, win.text ? note(win.text) : make("span", "add", "+ nota"));
    s.append(print, cap);
  } else {                                           // a text-only win is written straight onto the page
    s.classList.add("text");
    s.append(make("div", "cap", null), make("div", "written", win.text));
    s.firstChild.append(date);
  }
  return s;
}

function emptySlot(index) {
  const s = make("div", "slot empty");
  if (index === pages.wins.length) {
    s.classList.add("next");
    const b = make("div", "plus");
    b.append(make("span", "cross", "+"), make("span", null, "añadir logro"));
    s.append(b);
  }
  return s;
}

// One page of one spread. side 0 = left, 1 = right.
function build(spread, side) {
  const el = make("div", "page " + (side ? "right" : "left"));
  const first = spread * PER + side;
  const win = pages.wins[first];
  if (side === 0) {
    const lead = pages.wins[spread * PER];
    el.append(make("div", "month", lead ? MONTHS[new Date(lead.createdAt).getMonth()] : ""));
  }
  el.append(win ? slot(win, first) : emptySlot(first));
  if (!pages.wins.length && spread === 0 && side === 1)
    el.append(make("div", "firstline", matchMedia("(pointer: coarse)").matches ? "toca el recuadro para pegar una foto" : "suelta una captura sobre el libro y quedará pegada aquí"));
  if (side === 1) el.append(make("div", "aa", "Aa"));

  el.dataset.spread = spread;
  return el;
}

export function pageEl(spread, side) {
  const key = spread + ":" + side;
  if (!built.has(key)) { const el = build(spread, side); built.set(key, el); holder.append(el); }
  return built.get(key);
}
export const stash = (el) => { if (el) holder.append(el); };

// Keep the open spread and its neighbours built; drop the rest.
export function tidy() {
  const keep = new Set();
  for (let s = pages.spread - 1; s <= pages.spread + 1; s++) {
    if (s < 0 || s >= spreadCount()) continue;
    for (const side of [0, 1]) { keep.add(s + ":" + side); pageEl(s, side); }
  }
  for (const [key, el] of built) if (!keep.has(key)) { el.remove(); built.delete(key); }
  $("flat").classList.toggle("marked", pages.spread === latest());   // the ribbon keeps your place: the latest spread
}

export function show(spread = pages.spread) {
  pages.spread = Math.max(0, Math.min(spread, spreadCount() - 1));
  for (const side of [0, 1]) {
    const old = slots[side].firstElementChild, el = pageEl(pages.spread, side);
    if (old !== el) { slots[side].replaceChildren(el); stash(old); }
  }
  tidy();
}

// Put the page boxes where the render says the paper is, as fractions of the flat book.
export function placePages() {
  const O = book.meta.open, pc = (v) => (v * 100).toFixed(3) + "%";
  for (const [el, b] of [[slots[0], O.leftPage], [slots[1], O.rightPage], [holder, O.rightPage]]) {
    el.style.left = pc(b.x); el.style.top = pc(b.y); el.style.width = pc(b.w); el.style.height = pc(b.h);
  }
}

// Only call when no page is in the air (turn.js whenIdle).
export function setWins(wins, store, { jump = true } = {}) {
  pages.wins = wins; pages.store = store;
  for (const el of built.values()) el.remove();
  built.clear();
  slots.forEach((s) => s.replaceChildren());
  show(jump ? latest() : pages.spread);
}

export const slotFor = (id) => slots.map((s) => [...s.querySelectorAll(".slot[data-id]")].find((e) => e.dataset.id === id)).find(Boolean);

// A note changed: rewrite just that caption, wherever the win is built.
export function patchCaption(win) {
  for (const el of document.querySelectorAll(".slot[data-id]")) {
    if (el.dataset.id !== win.id) continue;
    const words = el.querySelector(".written"), cap = el.querySelector(".cap");
    if (words) words.textContent = win.text;
    else if (cap) {
      cap.replaceChildren(cap.firstChild, win.text ? note(win.text) : make("span", "add", "+ nota"));
      const img = el.querySelector(".print img");
      if (img) size(img, win);
    }
  }
}
