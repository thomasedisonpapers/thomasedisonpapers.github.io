// The research tools: names, citations, My list and finding words in a transcription.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { openingWords } from "../../web/js/account.js";
import { bibtex, citable, coins, csv, plainCitation, ris } from "../../web/js/cite.js";
import { formatDate, hasManifest, holdings } from "../../web/js/core.js";
import { hasPage, nameId, nameLinks, nameShard, similarNames } from "../../web/js/names.js";
import { wireMobileSwitch } from "../../web/js/reader.js";
import { hasNote, parseSaved, withCurrent } from "../../web/js/saved.js";
import { parseQuery } from "../../web/js/search.js";
import { findAcross, findRanges, findTerms, termsOf } from "../../web/js/texttools.js";

const FIXTURE = JSON.parse(readFileSync(new URL("../fixtures/names.json", import.meta.url), "utf-8"));
const LETTER = citable({ id: "CE85002", title: "Letter from Rau", date: "1885-01-05", type: "Letter", author: "Rau, Louis", recipient: "Insull, Samuel" }, "https://x.example/document.html?id=CE85002");
const NOW = new Date(2026, 11, 26);

for (const { name, id, shard } of FIXTURE) {
  test(`the site finds "${name.slice(0, 30)}" where the builder put it`, () => {
    assert.deepEqual([nameId(name), nameShard(nameId(name))], [id, shard]);
  });
}

test("a name in a record cannot inject markup through its link", () => {
  assert.doesNotMatch(nameLinks('<img src=x> "onload'), /<img/);
});

test("a lone first name is not linked, since it has no page", () => {
  assert.equal(hasPage("Mother", "people"), false);
});

test("an initial suggests the full name it may stand for", () => {
  assert.deepEqual(similarNames({ id: "a", title: "Edison, Thomas A." }, [["b", "Edison, Thomas Alva", 9], ["c", "Edison, Mina", 5]]).map(([id]) => id), ["b"]);
});

test("a date with an unknown day is written without it", () => {
  assert.equal(formatDate("1885-10-00"), "October 1885");
});

test("a date the catalogue wrote in words is left as it is", () => {
  assert.equal(formatDate("about 1880"), "about 1880");
});

test("volume scans are counted apart from documents", () => {
  assert.deepEqual(holdings({ documents: 89265, openings: 87765 }), { papers: 1500, scans: 87765 });
});

test("a citation gives the author, title, date, ID and address", () => {
  assert.match(plainCitation(LETTER, NOW), /^Rau, Louis, “Letter from Rau”, January 5, 1885, Document CE85002, .*https:\/\/x\.example/);
});

test("a letter is exported to reference managers as a letter", () => {
  assert.match(ris(LETTER, NOW), /^TY {2}- PCOMM\r\n/);
});

test("a line break in a title cannot start a new RIS field", () => {
  assert.doesNotMatch(ris({ ...LETTER, title: "a\nER  - " }, NOW), /\nER {2}- \r\n.*\nER/s);
});

test("BibTeX escapes the characters LaTeX treats as commands", () => {
  assert.match(bibtex({ ...LETTER, title: "Lamps & 50% \\input" }, NOW), /Lamps \\& 50\\% \\textbackslash\{\}input/);
});

test("a company author is kept whole in BibTeX", () => {
  assert.match(bibtex({ ...LETTER, author: "Edison General Electric Co" }, NOW), /author = \{\{Edison General Electric Co\}\}/);
});

test("a title that looks like a formula is not run by a spreadsheet", () => {
  assert.match(csv([{ ...LETTER, title: "=1+1" }]), /"'=1\+1"/);
});

test("the citation data for Zotero stays inside its attribute", () => {
  assert.doesNotMatch(coins({ ...LETTER, title: '"><script>' }), /<script>/);
});

test("a damaged saved list opens as an empty one", () => {
  assert.deepEqual(parseSaved("{not json"), []);
});

test("a saved entry with an unsafe ID is dropped", () => {
  assert.deepEqual(parseSaved(JSON.stringify([{ id: "../x" }, { id: "A1" }])).map((s) => s.id), ["A1"]);
});

test("words joined by OR are looked for separately", () => {
  assert.deepEqual(findTerms("Storage Battery OR lamp"), ["storage battery", "lamp"]);
});

test("a match is found across a line break", () => {
  assert.deepEqual(findRanges("the storage\n battery", ["storage battery"]), [[4, 20]]);
});

test("an accented word is found by its plain spelling, at its own place", () => {
  assert.deepEqual(findRanges("à la Société", ["societe"]), [[5, 12]]);
});

test("overlapping matches are marked once", () => {
  assert.deepEqual(findRanges("phonographs", ["phonograph", "graph"]), [[0, 10]]);
});

test("excluded words are not marked in the documents a search finds", () => {
  assert.equal(termsOf(parseQuery("phonograph -cement")), "phonograph");
});

test("a table's cells are searched along with a scan's lines", () => {
  assert.match(openingWords({ pages: [{ lines: ["Menlo"], tables: [{ caption: "Cash", rows: [["Ott", "5"]] }] }] }), /Menlo\nCash\nOtt 5/);
});

// The rest came from the December 2026 review of the research tools.
const marked = (text, query) => findRanges(text, findTerms(termsOf(parseQuery(query)))).map(([a, b]) => text.slice(a, b));

test("a search for a plural marks the singular it found", () => {
  assert.deepEqual(marked("One storage battery", "batteries"), ["battery"]);
});

test("a phrase with an apostrophe is marked where it was found", () => {
  assert.deepEqual(marked("Edison\u2019s lamp burns", "\"Edison's lamp\""), ["Edison\u2019s lamp"]);
});

test("a hyphenated word is marked where it was found", () => {
  assert.deepEqual(marked("We co-operate", "co-operate"), ["co-operate"]);
});

test("a phrase running over two lines is marked in both", () => {
  assert.deepEqual(findAcross([{ text: "the storage" }, { text: "battery" }], ["storage battery"]), [[[0, 4, 11], [1, 0, 7]]]);
});

test("a word partly in italics is marked whole", () => {
  assert.deepEqual(findAcross([{ text: "phono" }, { text: "graph", joined: true }], ["phonograph"]), [[[0, 0, 5], [1, 0, 5]]]);
});

test("the ends of two table cells are not read as one word", () => {
  assert.deepEqual(findAcross([{ text: "cash" }, { text: "book" }], ["cashbook"]), []);
});

test("a table's column headings are searched along with its cells", () => {
  assert.match(openingWords({ pages: [{ tables: [{ columns: ["Date", "Amount"], rows: [] }] }] }), /Date Amount/);
});

test("the people and places named on a scan are searched with its lines", () => {
  assert.match(openingWords({ pages: [{ people: ["Ott, John"], places: ["Menlo Park"] }] }), /Ott, John\nMenlo Park/);
});

test("a phone opens on the text when it arrives from a search", () => {
  const pressed = [];
  wireMobileSwitch({ querySelectorAll: () => [], querySelector: (selector) => ({ click: () => pressed.push(selector) }) }, true);
  assert.deepEqual(pressed, ["input[name=show][value=text]"]);
});

test("a document whose scans have no known size offers no IIIF manifest", () => {
  assert.equal(hasManifest({ pages: [{ n: 1, view: "a.jpg" }] }), false);
});

test("a document with one measured scan offers its IIIF manifest", () => {
  assert.equal(hasManifest({ pages: [{ n: 1, view: "a.jpg" }, { n: 2, view: "b.jpg", width: 10, height: 20 }] }), true);
});

test("a saved document shows its present status and keeps its note", () => {
  assert.deepEqual(withCurrent([{ id: "A", status: "draft", note: "mine" }], ["A"], [{ id: "A", status: "approved" }]), [{ id: "A", status: "approved", note: "mine" }]);
});

test("a saved document that has left the archive says so", () => {
  assert.equal(withCurrent([{ id: "A", note: "" }], ["A"], [])[0].gone, true);
});

test("a document saved after the list was looked up is not called gone", () => {
  assert.equal(withCurrent([{ id: "B", note: "" }], ["A"], [])[0].gone, undefined);
});

test("removing a saved document asks first when it has a note", (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => JSON.stringify([{ id: "A", note: "mine" }, { id: "B" }]) } });
  assert.deepEqual([hasNote("A"), hasNote("B")], [true, false]);
});

for (const company of ["Thomas A. Edison, Inc.", "Lamson Asphalt and Chemical Co., Inc."]) {
  test(`BibTeX keeps "${company}" as one name`, () => {
    assert.ok(bibtex({ ...LETTER, author: company }, NOW).includes(`author = {{${company}}}`));
  });
}

test("a person's name with two commas keeps one in BibTeX", () => {
  assert.match(bibtex({ ...LETTER, author: "Meadowcroft, William, H" }, NOW), /author = \{Meadowcroft, William H\}/);
});
