// Every person and company, or every place, by first letter, with a box to find one.
import { crumbs, dataUrl, esc, fetchJSON, footer, header } from "./core.js";
import { KINDS, nameKey } from "./names.js";

const STEP = 300;
const kind = location.pathname.endsWith("places.html") ? "places" : "people";
const { page: target, many, noun } = KINDS[kind];
const INTRO = {
  people: "Everyone the documents name as a writer, a recipient or in passing. Names are listed as the records spell them, so one person can appear more than once.",
  places: "Every place the documents name, as the records spell it.",
};

async function render() {
  header(`${kind}.html`);
  footer();
  const list = await fetchJSON(await dataUrl(`${kind}.json`));
  const letterOf = (title) => (nameKey(title)[0] || "#").replace(/[0-9]/, "#");
  const letters = [...new Set(list.map(([, title]) => letterOf(title)))].sort();
  const page = document.getElementById("page");
  page.innerHTML = `${crumbs([["Home", "index.html"], [many, null]])}
    <div class="page-head"><h1>${esc(many)}</h1><p>${esc(INTRO[kind])}</p></div>
    <div class="name-tools"><label class="field topic-find"><span class="sr-only">Find a ${noun}</span>
      <input id="find" type="search" autocomplete="off" placeholder="Find a ${noun}"></label>
      <div class="segmented" role="radiogroup" aria-label="Order"><label><input type="radio" name="order" value="most" checked><span>Most documents</span></label>
        <label><input type="radio" name="order" value="az"><span>A to Z</span></label></div></div>
    <nav class="letters" aria-label="First letter"><button type="button" data-letter="" aria-pressed="true">All</button>${letters.map((l) =>
      `<button type="button" data-letter="${esc(l)}" aria-pressed="false">${esc(l.toUpperCase())}</button>`).join("")}</nav>
    <p class="muted" id="name-count" aria-live="polite"></p><ul class="topic-list" id="names"></ul>
    <p class="more-row"><button type="button" class="btn" id="more" hidden>Show more</button></p>`;
  const state = { letter: "", words: [], order: "most", limit: STEP };
  const keys = new Map(list.map(([id, title]) => [id, nameKey(title)]));
  const draw = () => {
    const found = list.filter(([id, title]) => (!state.letter || letterOf(title) === state.letter) && state.words.every((w) => keys.get(id).includes(w)));
    if (state.order === "most") found.sort((a, b) => b[2] - a[2]);
    page.querySelector("#name-count").textContent = found.length ? `${found.length.toLocaleString()} ${noun}${found.length === 1 ? "" : "s"}` : `No ${noun} matches.`;
    page.querySelector("#names").innerHTML = found.slice(0, state.limit).map(([id, title, count]) => `<li><a href="${target}?id=${encodeURIComponent(id)}">
      <span>${esc(title)}</span><span class="count">${count.toLocaleString()}</span></a></li>`).join("");
    page.querySelector("#more").hidden = found.length <= state.limit;
  };
  const change = (changes) => { Object.assign(state, { limit: STEP }, changes); draw(); };
  page.querySelector("#find").addEventListener("input", (e) => change({ words: nameKey(e.target.value).split(" ").filter(Boolean) }));
  page.querySelectorAll("input[name=order]").forEach((r) => r.addEventListener("change", () => change({ order: r.value })));
  page.querySelectorAll("[data-letter]").forEach((b) => b.addEventListener("click", () => {
    page.querySelectorAll("[data-letter]").forEach((o) => o.setAttribute("aria-pressed", String(o === b)));
    change({ letter: b.dataset.letter, order: b.dataset.letter ? "az" : state.order });
    page.querySelector(`input[name=order][value=${state.order}]`).checked = true;
  }));
  page.querySelector("#more").addEventListener("click", () => { state.limit += STEP; draw(); });
  draw();
}

render().catch((error) => { document.getElementById("page").innerHTML = `<div class="notice warn">This list could not be loaded: ${esc(error.message)}</div>`; });
