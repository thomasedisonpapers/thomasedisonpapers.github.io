// My list: documents a reader keeps, with notes, in this browser only; nothing is sent anywhere.
import { esc, icon, validId } from "./core.js";

const KEY = "edison.saved";
const LIMIT = 1000;
const FIELDS = ["id", "title", "date", "type", "author", "recipient", "folder", "folder_title", "status", "description", "thumb", "thumb_from", "pages", "kind", "volume", "scan"];
const BROWSER = typeof document !== "undefined";
// What each Save button on the page stands for, so the markup carries only an ID.
const shown = new Map();

/** The stored list, with anything malformed left out, since any script or extension can write to storage. */
export function parseSaved(text) {
  let list;
  try { list = JSON.parse(text || "[]"); } catch { return []; }
  const seen = new Set();
  return (Array.isArray(list) ? list : []).filter((item) => item && validId(item.id) && !seen.has(item.id) && seen.add(item.id))
    .map((item) => ({ ...pick(item), note: typeof item.note === "string" ? item.note.slice(0, 5000) : "" }));
}

function pick(s) {
  const out = {};
  for (const key of FIELDS) if (typeof s[key] === "string" || typeof s[key] === "number") out[key] = s[key];
  return out;
}

export function readSaved() {
  try { return parseSaved(localStorage.getItem(KEY)); } catch { return []; }
}

function write(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { return false; }
  document.dispatchEvent(new CustomEvent("saved-changed"));
  return true;
}

/** The list with each entry as the archive describes it today, notes kept; `gone` marks one looked up and no longer there. */
export function withCurrent(list, asked, found) {
  const current = new Map(found.map((s) => [s.id, s]));
  return list.map((item) => {
    if (current.has(item.id)) return { ...current.get(item.id), note: item.note };
    return asked.includes(item.id) ? { ...item, gone: true } : item;
  });
}

export const hasNote = (id) => readSaved().some((item) => item.id === id && item.note.trim());
export const isSaved = (id) => readSaved().some((item) => item.id === id);

/** Adds documents at the end, keeping the notes of those already there; false when the browser refuses or the list is full. */
export function addSaved(items) {
  const list = readSaved();
  const have = new Set(list.map((item) => item.id));
  const fresh = items.filter((s) => validId(s.id) && !have.has(s.id)).map((s) => ({ ...pick(s), note: "" }));
  return list.length + fresh.length <= LIMIT && write([...list, ...fresh]);
}

export function removeSaved(id) {
  return write(readSaved().filter((item) => item.id !== id));
}

// Compare with the note the reader started editing. Another tab may have changed or removed it.
export function setNote(id, note, expected) {
  const list = readSaved();
  const item = list.find((entry) => entry.id === id);
  if (!item || item.note !== expected) return false;
  item.note = String(note).slice(0, 5000);
  return write(list);
}

export function clearSaved() {
  return write([]);
}

const inner = (on) => `${icon(on ? "bookmark-check" : "bookmark")}<span>${on ? "Saved" : "Save"}</span>`;

/** A Save button for a listing or a page; one listener below serves them all. */
export function saveButton(s, extra = "") {
  if (!validId(s.id)) return "";
  shown.set(s.id, s);
  const on = BROWSER && isSaved(s.id);
  return `<button type="button" class="save-button ${extra}" data-save="${esc(s.id)}" aria-pressed="${on}" aria-label="Save ${esc(s.title || s.id)} to My list">${inner(on)}</button>`;
}

/** Points an existing button at another item, as a volume's reader does when it turns to the next scan. */
export function retarget(button, s) {
  shown.set(s.id, s);
  button.dataset.save = s.id;
  paint(button);
}

function paint(button) {
  const on = isSaved(button.dataset.save);
  delete button.dataset.sure;
  button.setAttribute("aria-label", `Save ${shown.get(button.dataset.save)?.title || button.dataset.save} to My list`);
  button.setAttribute("aria-pressed", String(on));
  button.innerHTML = inner(on);
}

if (BROWSER) {
  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-save]");
    // Doing anything else withdraws the question.
    document.querySelectorAll("[data-save][data-sure]").forEach((b) => { if (b !== button) paint(b); });
    if (!button) return;
    const id = button.dataset.save;
    // A second press confirms, because a note cannot be brought back.
    if (!button.dataset.sure && hasNote(id)) {
      button.dataset.sure = "1";
      button.setAttribute("aria-label", "Remove from My list, and its note?");
      button.querySelector("span").textContent = "Remove, and its note?";
      return;
    }
    const done = isSaved(id) ? removeSaved(id) : addSaved([shown.get(id) || { id }]);
    if (!done) button.querySelector("span").textContent = readSaved().length >= LIMIT ? "My list is full" : "This browser blocks saving";
  });
  document.addEventListener("saved-changed", () => document.querySelectorAll("[data-save]").forEach(paint));
  // Another tab changed the list.
  window.addEventListener("storage", (event) => { if (event.key === KEY || event.key === null) document.dispatchEvent(new CustomEvent("saved-changed")); });
}
