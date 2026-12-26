import { $, ui } from "./util.js";
import { photoList } from "./storage.js";

const panel = $("stats"), closeButton = $("sClose");
let readWins = () => [], previousFocus = null;

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

function formatDate(date) {
  return new Intl.DateTimeFormat("es", { day: "numeric", month: "long", year: "numeric" }).format(date);
}

function render() {
  const wins = readWins(), validDates = wins.map((win) => new Date(win.createdAt)).filter((date) => !Number.isNaN(date.getTime()));
  const photos = wins.reduce((count, win) => count + (win.kind === "screenshot" ? photoList(win).length : 0), 0);
  const days = new Set(validDates.map((date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`));
  const year = new Date().getFullYear(), monthly = Array(12).fill(0);
  validDates.forEach((date) => { if (date.getFullYear() === year) monthly[date.getMonth()]++; });
  const max = Math.max(1, ...monthly);

  $("sTotal").textContent = String(wins.length);
  $("sPhotos").textContent = String(photos);
  $("sNotes").textContent = String(wins.filter((win) => win.kind === "note").length);
  $("sDays").textContent = String(days.size);
  $("sYearTitle").textContent = `logros en ${year}`;

  const months = $("sMonths");
  months.replaceChildren(...monthly.map((count, index) => {
    const item = document.createElement("li");
    item.className = "sMonth";
    const label = document.createElement("span");
    label.textContent = MONTHS[index];
    const bar = document.createElement("span");
    bar.className = "sBar";
    bar.setAttribute("role", "img");
    bar.setAttribute("aria-label", `${MONTHS[index]}: ${count} ${count === 1 ? "logro" : "logros"}`);
    bar.style.setProperty("--bar", count ? `${Math.max(8, count / max * 100)}%` : "0%");
    item.append(label, bar);
    return item;
  }));

  const range = $("sRange");
  if (!validDates.length) range.textContent = "Aún no hay logros guardados.";
  else {
    validDates.sort((a, b) => a - b);
    range.textContent = `Aquí desde ${formatDate(validDates[0])} · el más reciente, ${formatDate(validDates[validDates.length - 1])}.`;
  }
}

export function initStats(getWins) {
  readWins = getWins;
  closeButton.addEventListener("click", closeStats);
  panel.addEventListener("click", (event) => { if (event.target === panel) closeStats(); });
  addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) { event.stopPropagation(); closeStats(); }
  });
}

export function openStats() {
  if (!panel.hidden || ui.modal) return;
  render();
  previousFocus = document.activeElement;
  panel.hidden = false;
  ui.modal++;
  closeButton.focus();
}

export function closeStats() {
  if (panel.hidden) return;
  panel.hidden = true;
  ui.modal--;
  if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
}
