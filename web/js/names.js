// People and places: how a name becomes a page address, and where its documents are kept.
import { dataUrl, esc, fetchJSON } from "./core.js";
import { fnv1a, fold } from "./search.js";

const SHARDS = 256;
const MAX_ID = 80;
export const NAME_ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
export const KINDS = {
  people: { page: "person.html", list: "people.html", one: "Person or company", many: "People and companies", noun: "name" },
  places: { page: "place.html", list: "places.html", one: "Place", many: "Places", noun: "place" },
};

// Kept identical to builder/names.py: tests/fixtures/names.json checks both.
export function nameKey(text) {
  return (fold(text).match(/[a-z0-9]+/g) || []).join(" ");
}

export function nameId(text) {
  const slug = nameKey(text).replace(/ /g, "-");
  return slug.length <= MAX_ID ? slug : `${slug.slice(0, MAX_ID - 9).replace(/-+$/, "")}-${fnv1a(slug).toString(16).padStart(8, "0")}`;
}

export function nameShard(id) {
  return (fnv1a(id) % SHARDS).toString(16).padStart(2, "0");
}

export function splitNames(value) {
  return (Array.isArray(value) ? value : [value]).flatMap((v) => String(v || "").split(";"))
    .map((v) => v.trim().replace(/^["“”\s]+|["“”\s]+$/g, "")).filter(Boolean);
}

const isWord = (word) => word.length > 1 && /^[a-z]+$/.test(word);
// A document's own names always have a page, except a lone word such as "Mother", which names nobody in particular.
export function hasPage(name, kind) {
  const words = nameKey(name).split(" ");
  return words.some(isWord) && (kind === "places" || words.length > 1);
}

export function nameHref(name, kind = "people") {
  return `${KINDS[kind].page}?id=${encodeURIComponent(nameId(name))}`;
}

/** Names as links to their pages, escaped; a name with no page stays plain text. */
export function nameLinks(value, kind = "people") {
  return [...new Set(splitNames(value))].map((name) => (hasPage(name, kind) ? `<a href="${esc(nameHref(name, kind))}">${esc(name)}</a>` : esc(name))).join("; ");
}

export async function loadName(kind, id) {
  if (!NAME_ID.test(id)) return null;
  const shard = await fetchJSON(await dataUrl(`${kind}/${nameShard(id)}.json`)).catch((error) => {
    // A shard nobody's name falls in is never written, so a 404 means there is no such name.
    if (/^404 /.test(error.message)) return {};
    throw error;
  });
  return Object.hasOwn(shard, id) ? shard[id] : null;
}

// "Edison, Thomas A." and "Thomas A. Edison" as a surname and given names.
function parts(title) {
  const plain = String(title).replace(/\([^)]*\)/g, " ");
  const comma = plain.indexOf(",");
  const words = nameKey(plain).split(" ").filter(Boolean);
  if (comma > 0) return { family: nameKey(plain.slice(0, comma)), given: nameKey(plain.slice(comma + 1)).split(" ").filter(Boolean) };
  return words.length === 2 || words.length === 3 ? { family: words[words.length - 1], given: words.slice(0, -1) } : null;
}

/** Other entries that may be the same person, judged by surname and matching initials; a suggestion, never a merge. */
export function similarNames(entry, list, limit = 8) {
  const own = parts(entry.title);
  if (!own || !own.given.length) return [];
  const agree = (a, b) => a === b || (Math.min(a.length, b.length) === 1 && a[0] === b[0]);
  return list.filter(([id, title]) => {
    if (id === entry.id) return false;
    const other = parts(title);
    return other && other.family === own.family && other.given.length > 0
      && own.given.every((word, n) => n >= other.given.length || agree(word, other.given[n]));
  }).sort((a, b) => b[2] - a[2]).slice(0, limit);
}
