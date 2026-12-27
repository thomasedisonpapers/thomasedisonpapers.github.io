// Citations and reference-manager files for documents and scans.
import { esc, formatDate } from "./core.js";
import { splitNames } from "./names.js";

const SITE = "The Edison Papers, Rutgers University";
const LETTERS = /^(letter|telegram|memorandum|correspondence|recommendation letter|telephone message)/i;
const clean = (value) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
const today = () => new Date();
const iso = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** What every format is written from; `url` is the document's own lasting address. */
export function citable(s, url) {
  return { id: s.id, title: s.title || s.id, date: s.date || "", type: s.type || "", author: s.author || "", recipient: s.recipient || "",
    collection: s.folder_title || s.folder?.title || "", url };
}

export const isLetter = (item) => LETTERS.test(item.type);

export function plainCitation(item, now = today()) {
  const parts = [splitNames(item.author).join("; "), `“${item.title}”`, formatDate(item.date), `Document ${item.id}`, SITE];
  return `${parts.filter(Boolean).join(", ")}. ${item.url} (accessed ${now.toLocaleDateString(undefined, { dateStyle: "long" })}).`;
}

const TEX = { "\\": "\\textbackslash{}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}" };
const tex = (value) => clean(value).replace(/[\\~^]|[&%$#_{}]/g, (c) => TEX[c] || `\\${c}`);
const yearOf = (date) => (String(date).match(/\b1[5-9]\d\d\b/) || [])[0] || "";

const COMPANY = /\b(inc|ltd|limited|co|corp|company|corporation|incorporated|bros|brothers|sons|and)\b|&/i;

// A company has no surname, so braces stop it being split into one; a person's name may hold only one comma.
function bibName(name) {
  if (!name.includes(",") || COMPANY.test(name)) return `{${tex(name)}}`;
  const [family, ...given] = name.split(",").map((part) => part.trim()).filter(Boolean);
  return given.length ? `${tex(family)}, ${tex(given.join(" "))}` : `{${tex(name)}}`;
}

export function bibtex(item, now = today()) {
  const authors = splitNames(item.author).map(bibName).join(" and ");
  const rows = [["author", authors], ["title", `{${tex(item.title)}}`], ["year", yearOf(item.date)], ["note", tex([item.type, item.collection && `Collection: ${item.collection}`,
    `Document ${item.id}`].filter(Boolean).join(". "))], ["publisher", tex(SITE)], ["url", clean(item.url).replace(/[{}\\]/g, "")], ["urldate", iso(now)]];
  return `@misc{edison-${item.id.replace(/[^A-Za-z0-9_-]/g, "")},\n${rows.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${v}}`).join(",\n")}\n}\n`;
}

export function ris(item, now = today()) {
  const [year, month = "", day = ""] = (String(item.date).match(/^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?$/) || []).slice(1).map((v) => v || "");
  const known = (v) => (Number(v) ? v.padStart(2, "0") : "");
  const rows = [["TY", isLetter(item) ? "PCOMM" : "MANSCPT"], ...splitNames(item.author).map((n) => ["AU", n]), ...splitNames(item.recipient).map((n) => ["A2", n]),
    ["TI", item.title], ["PY", year || yearOf(item.date)], ["DA", year ? `${year}/${known(month)}/${known(day)}/` : ""], ["M3", item.type], ["AN", item.id],
    ["AV", item.collection], ["DB", SITE], ["UR", item.url], ["Y2", iso(now).replace(/-/g, "/")]];
  return `${rows.filter(([, v]) => clean(v)).map(([k, v]) => `${k}  - ${clean(v)}`).join("\r\n")}\r\nER  - \r\n`;
}

const COLUMNS = ["id", "title", "date", "type", "author", "recipient", "collection", "url", "note"];
// A spreadsheet runs a cell that starts like a formula, so such text is quoted first.
const cell = (value) => { const text = clean(value); return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`; };
export function csv(items) {
  return `\ufeff${[COLUMNS, ...items.map((item) => COLUMNS.map((key) => item[key]))].map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}

/** The hidden COinS element Zotero reads from a page; one per listed document lets a reader save a whole page of results. */
export function coins(item) {
  const p = new URLSearchParams([["ctx_ver", "Z39.88-2004"], ["rft_val_fmt", "info:ofi/fmt:kev:mtx:dc"], ["rft.type", isLetter(item) ? "letter" : "manuscript"], ["rft.title", item.title]]);
  splitNames(item.author).forEach((name) => p.append("rft.creator", name));
  if (item.date) p.set("rft.date", item.date);
  p.set("rft.source", SITE);
  p.set("rft.identifier", item.url);
  return `<span class="Z3988" title="${esc(p.toString())}" hidden></span>`;
}

export const FORMATS = {
  csv: { label: "Spreadsheet (CSV)", ext: "csv", type: "text/csv", make: csv },
  ris: { label: "Zotero, EndNote (RIS)", ext: "ris", type: "application/x-research-info-systems", make: (items) => items.map((i) => ris(i)).join("") },
  bib: { label: "LaTeX (BibTeX)", ext: "bib", type: "application/x-bibtex", make: (items) => items.map((i) => bibtex(i)).join("\n") },
};

export function download(items, format, name) {
  const { ext, type, make } = FORMATS[format];
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([make(items)], { type: `${type};charset=utf-8` }));
  link.download = `${name}.${ext}`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
