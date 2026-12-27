// Every collection: the folders of documents, the account books and the notebooks, each with its first page, description and size.
import { catalog, crumbs, dataUrl, esc, fetchJSON, footer, header, plural, sources } from "./core.js";
import { VOLUME_KINDS, folderEntry, volumeEntry, volumeKind } from "./cards.js";

const STEP = 50;

async function render() {
  header("collections.html");
  footer();
  const [data, { dataset }, volumes] = await Promise.all([catalog(), sources(), dataUrl("volumes.json").then(fetchJSON).catch(() => [])]);
  const page = document.getElementById("page");
  const groups = Object.values(VOLUME_KINDS).map((kind) => ({ ...kind, items: volumes.filter((v) => volumeKind(v.collection).tab === kind.tab) }))
    .filter((group) => group.items.length);
  // A reader arriving from a volume's page lands on the list they came from.
  const shown = groups.some((g) => `#${g.tab}` === location.hash) ? location.hash.slice(1) : "folders";
  const tabs = [{ tab: "folders", plural: "Folders of documents" }, ...groups];
  const counts = [plural(data.folders.length, "folder") + " of documents", ...groups.map((g) => plural(g.items.length, g.name.toLowerCase()))];
  page.innerHTML = `${crumbs([["Home", "index.html"], ["Collections", null]])}
    <div class="page-head"><h1>Collections</h1><p>Documents are kept in the folders they were filed in; account books and notebooks are read scan by scan.
      ${esc(counts.slice(0, -1).join(", "))}${counts.length > 1 ? " and " : ""}${esc(counts[counts.length - 1])} so far.</p></div>
    ${groups.length ? `<div class="segmented collection-switch" role="radiogroup" aria-label="Show">
      ${tabs.map((t) => `<label><input type="radio" name="kind" value="${t.tab}"${shown === t.tab ? " checked" : ""}><span>${esc(t.plural)}</span></label>`).join("")}</div>` : ""}
    <label class="field topic-find volume-find"><span class="sr-only">Find a collection by title, ID or subject</span>
      <input id="volume-find" type="search" autocomplete="off" placeholder="Find by title, ID or subject"></label>
    <p class="muted" id="found" aria-live="polite"></p>
    <div class="results" id="list"></div>
    <p class="more-row"><button type="button" class="btn" id="more" hidden>Show more</button></p>`;
  const lists = { folders: { items: data.folders, entry: folderEntry }, ...Object.fromEntries(groups.map((g) => [g.tab, { items: g.items, entry: volumeEntry }])) };
  const textOf = (item) => [item.id, item.title, item.description, item.date, ...(item.subjects || [])].join(" ").toLowerCase();
  const find = page.querySelector("#volume-find");
  let tab = shown;
  let limit = STEP;
  // Only a batch is drawn at once: 1,300 entries together made the page slow on phones.
  const draw = () => {
    const words = find.value.toLowerCase().split(/\s+/).filter(Boolean);
    const found = lists[tab].items.filter((item) => words.every((word) => textOf(item).includes(word)));
    page.querySelector("#list").innerHTML = found.slice(0, limit).map((item) => lists[tab].entry(item, dataset[0])).join("");
    page.querySelector("#found").textContent = words.length ? (found.length ? `${found.length.toLocaleString()} found` : "Nothing here matches. Try fewer words.") : "";
    page.querySelector("#more").hidden = found.length <= limit;
  };
  find.addEventListener("input", () => { limit = STEP; draw(); });
  page.querySelector("#more").addEventListener("click", () => { limit += STEP; draw(); });
  draw();
  page.querySelectorAll("input[name=kind]").forEach((radio) => radio.addEventListener("change", () => {
    tab = radio.value;
    limit = STEP;
    draw();
    history.replaceState(null, "", tab === "folders" ? location.pathname : `#${tab}`);
  }));
}

render().catch((error) => { document.getElementById("page").innerHTML = `<div class="notice warn">Collections could not be loaded: ${esc(error.message)}</div>`; });
