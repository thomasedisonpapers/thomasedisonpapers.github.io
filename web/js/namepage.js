// One person, company or place: whom they corresponded with, then their documents with the full search tools.
import { crumbs, dataUrl, esc, fetchJSON, footer, header, icon, param, plural } from "./core.js";
import { KINDS, loadName, similarNames } from "./names.js";
import { mountResults } from "./results.js";

const kind = location.pathname.endsWith("place.html") ? "places" : "people";
const { page: self, list, one, many, noun } = KINDS[kind];
const ROLES = [["wrote", "Wrote"], ["received", "Received"], ["mentioned", "Mentioned in"]];

async function render() {
  header(list);
  footer();
  const page = document.getElementById("page");
  const entry = await loadName(kind, param("id"));
  if (!entry) {
    page.innerHTML = `${crumbs([["Home", "index.html"], [many, list], ["Not found", null]])}
      <div class="empty-state"><h1>No such ${esc(noun)}</h1><p><a href="${list}">See every ${esc(noun)}</a></p></div>`;
    return;
  }
  document.title = `${entry.title} · The Edison Papers`;
  const roles = entry.roles || {};
  const role = Object.hasOwn(roles, param("role")) ? param("role") : "";
  const href = (id, r = "") => `${self}?id=${encodeURIComponent(id)}${r ? `&role=${r}` : ""}`;
  const tab = (r, label, n) => `<a href="${esc(href(entry.id, r))}"${r === role ? ' aria-current="page"' : ""}>${label} <span>${n.toLocaleString()}</span></a>`;
  page.innerHTML = `${crumbs([["Home", "index.html"], [many, list], [entry.title, null]])}
    <div class="page-head"><p class="eyebrow">${esc(one)}</p><h1>${esc(entry.title)}</h1>
      <p>Named in ${plural(entry.count, "document")} and scans.</p></div>
    ${kind === "people" ? `<nav class="role-tabs" aria-label="Which documents">${tab("", "All", entry.count)}${ROLES.filter(([r]) => roles[r]).map(([r, l]) => tab(r, l, roles[r].length)).join("")}</nav>` : ""}
    ${entry.with?.length ? `<section class="name-block"><h2>Corresponded with</h2><div class="chips">${entry.with.map(([id, title, n]) =>
      `<a class="chip" href="${esc(href(id))}">${esc(title)} <span class="muted">${n.toLocaleString()}</span></a>`).join("")}</div></section>` : ""}
    <section class="name-block" id="similar" hidden><h2>Possibly the same person</h2>
      <p class="muted">Similar names in the records. They have not been confirmed as one person.</p><div class="chips"></div></section>
    <div id="search-root"></div>`;
  if (kind === "people") {
    dataUrl("people.json").then(fetchJSON).then((all) => {
      const near = similarNames(entry, all);
      const box = page.querySelector("#similar");
      box.hidden = !near.length;
      box.querySelector(".chips").innerHTML = near.map(([id, title, n]) => `<a class="chip" href="${esc(href(id))}">${icon("user")}${esc(title)} <span class="muted">${n.toLocaleString()}</span></a>`).join("");
    }).catch(() => { /* The page is complete without suggestions. */ });
  }
  await mountResults(document.getElementById("search-root"), { within: role ? roles[role] : entry.ordinals, placeholder: `Search these documents` });
}

render().catch((error) => { document.getElementById("page").innerHTML = `<div class="notice warn">This page could not be loaded: ${esc(error.message)}</div>`; });
