// My list: the reader's saved documents and notes, with exports and a link that shares the list.
import { crumbs, dataUrl, esc, fetchJSON, footer, header, icon, indexMeta, param, plural, sources, summaries, validId } from "./core.js";
import { documentEntry, entryHref } from "./cards.js";
import { FORMATS, citable, download } from "./cite.js";
import { addSaved, clearSaved, readSaved, setNote, withCurrent } from "./saved.js";
import { Index, fold } from "./search.js";

const SHARE_LIMIT = 100;
const absolute = (s) => new URL(entryHref(s), location.href).href;

async function lookUp(ids) {
  const meta = await indexMeta();
  const index = new Index(await dataUrl("index/"), meta.shards, (url) => fetchJSON(url));
  const ordinals = await Promise.all(ids.map(async (id) => [...(await index.term(fold(id), meta.fields.id)).keys()]));
  const found = await summaries(ordinals.flat());
  return ids.map((id) => found.find((s) => s.id === id)).filter(Boolean);
}

async function render() {
  header("saved.html");
  footer();
  const { dataset } = await sources();
  const page = document.getElementById("page");
  const linked = [...new Set(param("ids").split(",").filter(validId))].slice(0, SHARE_LIMIT);
  const shared = linked.length ? await lookUp(linked) : null;
  let asked = [];
  let found = [];
  const items = () => shared || withCurrent(readSaved(), asked, found);
  const entry = (s) => `${documentEntry(s, dataset[0])}${s.gone ? `<p class="saved-gone">This is no longer in the archive. What you see is how it was when you saved it.</p>` : ""}`;
  const draw = () => {
    const list = items();
    page.innerHTML = `${crumbs([["Home", "index.html"], [shared ? "Shared list" : "My list", null]])}
      <div class="page-head"><h1>${shared ? "Shared list" : "My list"}</h1><p>${shared
        ? `${plural(list.length, "item")} someone shared with you.${list.length < linked.length ? ` ${linked.length - list.length} could not be found.` : ""}`
        : "Documents you save are kept in this browser, on this device only. Export them to keep a copy or use them elsewhere."}</p></div>
      ${list.length ? `<div class="list-tools">
        ${shared ? `<button type="button" class="btn primary" id="keep">${icon("bookmark")}Add all to My list</button>` : ""}
        ${Object.entries(FORMATS).map(([key, f]) => `<button type="button" class="btn" data-format="${key}">${icon("download")}${esc(f.label)}</button>`).join("")}
        ${shared ? "" : `<button type="button" class="btn" id="share">${icon("copy")}<span>Copy link to this list</span></button><button type="button" class="btn link" id="clear">Remove all</button>`}
        <span class="muted" id="list-status" aria-live="polite"></span></div>
      <div class="results saved-list">${list.map((s) => `<div class="saved-row"><div class="saved-entry">${entry(s)}</div>${shared ? "" : `<label class="note"><span>Your note</span>
        <textarea data-note="${esc(s.id)}" rows="2" maxlength="5000" placeholder="Why this matters to you">${esc(s.note)}</textarea></label>`}</div>`).join("")}</div>`
      : `<div class="empty-state"><h2>Nothing saved yet</h2><p>Choose <strong>Save</strong> on any document or search result and it will be kept here.</p>
        <p><a class="btn primary" href="search.html">Search the archive</a></p></div>`}`;
    const status = (text) => { page.querySelector("#list-status").textContent = text; };
    page.querySelectorAll("[data-format]").forEach((b) => b.addEventListener("click", () => {
      download(items().map((s) => ({ ...citable(s, absolute(s)), note: s.note || "" })), b.dataset.format, "edison-papers-list");
    }));
    page.querySelectorAll("[data-note]").forEach((box, index) => {
      // Set the value directly so an initial newline survives HTML textarea parsing.
      box.value = box.defaultValue = list[index].note;
      box.addEventListener("change", () => {
        if (!setNote(box.dataset.note, box.value, box.defaultValue)) {
          status("Note not saved. The item changed or storage is unavailable. Copy your note before reloading.");
          return;
        }
        box.defaultValue = box.value;
        refreshList();
        status("Note saved");
      });
    });
    page.querySelector("#keep")?.addEventListener("click", () => status(addSaved(shared) ? "Added to My list" : "Your list is full, or this browser blocks saving"));
    page.querySelector("#share")?.addEventListener("click", async () => {
      const ids = readSaved().map((s) => s.id);
      const url = new URL(`saved.html?ids=${ids.slice(0, SHARE_LIMIT).join(",")}`, location.href).href;
      try { await navigator.clipboard.writeText(url); status(`Link copied${ids.length > SHARE_LIMIT ? `, with the first ${SHARE_LIMIT} items` : ""}. Your notes are not included.`); }
      catch { status(url); }
    });
    page.querySelector("#clear")?.addEventListener("click", (event) => {
      // A second press confirms, because notes cannot be brought back.
      const button = event.currentTarget;
      if (button.dataset.sure) { clearSaved(); return; }
      button.dataset.sure = "1";
      button.textContent = "Remove everything, notes included?";
    });
  };
  function hasDraft() {
    return [...page.querySelectorAll("[data-note]")].some((box) => box.value !== box.defaultValue);
  }
  // Only the descriptions are replaced, so a note being written is never disturbed.
  async function refreshEntries() {
    const ids = readSaved().map((s) => s.id);
    if (!ids.length) return;
    // The list as it was saved still reads well when the archive cannot be reached.
    try { found = await lookUp(ids); } catch { return; }
    asked = ids;
    const now = new Map(items().map((s) => [s.id, s]));
    page.querySelectorAll(".saved-row").forEach((row) => {
      const s = now.get(row.querySelector("[data-note]").dataset.note);
      if (s) row.querySelector(".saved-entry").innerHTML = entry(s);
    });
  }
  function refreshList() {
    if (shared || hasDraft()) return;
    const list = readSaved();
    const boxes = page.querySelectorAll("[data-note]");
    if (list.length !== boxes.length || list.some((item, i) => item.id !== boxes[i].dataset.note)) {
      draw();
      return;
    }
    boxes.forEach((box, i) => {
      if (box.defaultValue !== list[i].note) box.value = box.defaultValue = list[i].note;
    });
  }
  draw();
  if (!shared) refreshEntries();
  document.addEventListener("saved-changed", refreshList);
  window.addEventListener("beforeunload", (event) => {
    if (hasDraft()) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
}

render().catch((error) => { document.getElementById("page").innerHTML = `<div class="notice warn">The list could not be loaded: ${esc(error.message)}</div>`; });
