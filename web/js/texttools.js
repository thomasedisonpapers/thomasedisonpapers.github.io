// Tools above a transcription: find words in it, and make its type larger or smaller.
import { esc, icon } from "./core.js";
import { fold, stem, tokenize } from "./search.js";

const SIZE_KEY = "archive-text-size";
const SIZES = [0.9, 1, 1.15, 1.3, 1.5];

/** The wordings to look for: "OR" separates alternatives, and anything else is matched as typed. */
export function findTerms(text) {
  return [...new Set(String(text || "").split(/\s+OR\s+/).map((t) => t.replace(/"/g, "").replace(/\s+/g, " ").trim().toLowerCase()).filter((t) => t.length > 1))].slice(0, 12);
}

// A long account book repeats the same words, so each is stemmed once.
const STEMS = new Map();
function stemOf(word) {
  if (!STEMS.has(word)) STEMS.set(word, stem(word));
  return STEMS.get(word);
}

/** Where the terms appear in `text`, as typed or in another form of the same words, as non-overlapping [start, end] pairs. */
export function findRanges(text, terms) {
  // Folding can change a character's length, so each folded character remembers where it came from.
  let plain = "";
  const from = [];
  let at = 0;
  for (const ch of text) {
    const folded = /\s/.test(ch) ? " " : fold(ch);
    if (!(folded === " " && plain.endsWith(" "))) for (const c of folded) { plain += c; from.push(at); }
    at += ch.length;
  }
  from.push(text.length);
  const typed = [];
  for (const term of terms) {
    const needle = fold(term);
    for (let i = needle ? plain.indexOf(needle) : -1; i !== -1; i = plain.indexOf(needle, i + needle.length)) typed.push([from[i], from[i + needle.length]]);
  }
  // Read as the search index reads them, so whatever a search found is also found here.
  const words = [...plain.matchAll(/[a-z0-9]+/g)].filter((m) => tokenize(m[0]).length).map((m) => ({ stem: stemOf(m[0]), at: m.index, end: m.index + m[0].length }));
  const formed = [];
  for (const wanted of terms.map((term) => tokenize(term).map(stemOf)).filter((list) => list.length)) {
    for (let i = 0; i + wanted.length <= words.length; i++) {
      if (wanted.every((w, n) => words[i + n].stem === w)) formed.push([from[words[i].at], from[words[i + wanted.length - 1].end]]);
    }
  }
  const exact = apart(typed);
  return apart([...exact, ...clearOf(formed, exact)]);
}

function apart(ranges) {
  let end = -1;
  return ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]).filter((range) => {
    if (range[0] < end || range[1] <= range[0]) return false;
    end = range[1];
    return true;
  });
}

// Both lists run in order, so one pass is enough even for a whole scan of figures.
function clearOf(ranges, taken) {
  let n = 0;
  return ranges.sort((a, b) => a[0] - b[0]).filter(([start, end]) => {
    while (n < taken.length && taken[n][1] <= start) n++;
    return n === taken.length || taken[n][0] >= end;
  });
}

/** Matches across a run of text pieces, each as its [piece, start, end] parts; `joined` says a piece continues the word before it. */
export function findAcross(pieces, terms) {
  let text = "";
  const starts = pieces.map((piece, n) => {
    if (n && !piece.joined) text += "\n";
    const at = text.length;
    text += piece.text;
    return at;
  });
  let first = 0;
  return findRanges(text, terms).map(([start, end]) => {
    while (starts[first] + pieces[first].text.length <= start) first++;
    const parts = [];
    for (let n = first; n < pieces.length && starts[n] < end; n++) {
      const part = [n, Math.max(0, start - starts[n]), Math.min(pieces[n].text.length, end - starts[n])];
      // Spacing between table cells cannot hold a mark.
      if (pieces[n].text.slice(part[1], part[2]).trim()) parts.push(part);
    }
    return parts;
  }).filter((parts) => parts.length);
}

// The text on show in reading order, noting where a line, cell or paragraph ends and so a word cannot carry on.
function textPieces(root) {
  const pieces = [];
  let joined = false;
  const walk = (element) => {
    for (const child of element.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        pieces.push({ node: child, text: child.data, joined });
        joined = true;
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.matches("br, button, .notice")) { joined = false; continue; }
        const inline = getComputedStyle(child).display === "inline";
        if (!inline) joined = false;
        walk(child);
        if (!inline) joined = false;
      }
    }
  };
  walk(root);
  return pieces;
}

/** The words of a parsed search worth marking in a document; exclusions and catalogue-only fields are left out. */
export function termsOf(query) {
  const words = query.clauses.filter((c) => !c.negate).flatMap((c) => c.alts)
    .filter((a) => !a.field || ["text", "title", "names", "place"].includes(a.field)).map((a) => a.words.join(" "));
  return [...new Set(words)].slice(0, 8).join(" OR ");
}

export function textTools({ value = "", unit = "document" } = {}) {
  return `<div class="text-tools"><label class="field text-find">${icon("search")}<span class="sr-only">Find in this ${esc(unit)}</span>
      <input type="search" data-find placeholder="Find in this ${esc(unit)}" autocomplete="off" value="${esc(value)}"></label>
    <span class="find-count" aria-live="polite"></span>
    <button type="button" class="btn small" data-find-step="-1" hidden>Previous</button><button type="button" class="btn small" data-find-step="1" hidden>Next</button>
    <span class="spacer"></span>
    <button type="button" class="btn small" data-size="-1" aria-label="Smaller text">Smaller</button><button type="button" class="btn small" data-size="1" aria-label="Larger text">Larger</button></div>`;
}

export class TextTools {
  /** `target` holds the transcription; `onFind(terms)` runs when the words change, for a volume to list its other scans. */
  constructor(root, target, { onFind = null } = {}) {
    this.root = root;
    this.target = target;
    this.onFind = onFind;
    this.box = root.querySelector("[data-find]");
    // Each match is a list of marks, since one phrase can run over several lines.
    this.marks = [];
    this.current = -1;
    let wait = 0;
    this.box.addEventListener("input", () => { clearTimeout(wait); wait = setTimeout(() => this.refresh(true), 150); });
    this.box.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); this.step(event.shiftKey ? -1 : 1); }
    });
    root.querySelectorAll("[data-find-step]").forEach((b) => b.addEventListener("click", () => this.step(Number(b.dataset.findStep))));
    root.querySelectorAll("[data-size]").forEach((b) => b.addEventListener("click", () => this.resize(Number(b.dataset.size))));
    let saved = 1;
    try { saved = Number(localStorage.getItem(SIZE_KEY)) || 1; } catch { /* storage can be blocked */ }
    this.size = Math.max(0, SIZES.indexOf(saved) === -1 ? 1 : SIZES.indexOf(saved));
    this.resize(0);
    this.refresh(Boolean(this.box.value));
  }

  resize(by) {
    this.size = Math.max(0, Math.min(SIZES.length - 1, this.size + by));
    this.target.style.setProperty("--text-size", String(SIZES[this.size]));
    this.root.querySelector("[data-size='-1']").disabled = this.size === 0;
    this.root.querySelector("[data-size='1']").disabled = this.size === SIZES.length - 1;
    if (by) try { localStorage.setItem(SIZE_KEY, String(SIZES[this.size])); } catch { /* the size still applies to this page */ }
  }

  // Marks every match in the text on show; called again whenever that text is replaced.
  refresh(scroll = false) {
    for (const mark of this.target.querySelectorAll("mark.found")) mark.replaceWith(...mark.childNodes);
    this.target.normalize();
    const terms = findTerms(this.box.value);
    this.marks = [];
    if (terms.length) {
      const pieces = textPieces(this.target);
      this.marks = findAcross(pieces, terms).map((parts) => parts.map(([n, start, end]) => ({ node: pieces[n].node, start, end })));
      // From the end backwards, so earlier positions in the same node stay valid.
      for (const parts of [...this.marks].reverse()) {
        for (let n = parts.length - 1; n >= 0; n--) {
          const { node, start, end } = parts[n];
          const range = document.createRange();
          range.setStart(node, start);
          range.setEnd(node, end);
          const mark = document.createElement("mark");
          mark.className = "found";
          range.surroundContents(mark);
          parts[n] = mark;
        }
      }
    }
    this.current = this.marks.length ? 0 : -1;
    this.show(scroll);
    this.root.querySelectorAll("[data-find-step]").forEach((b) => { b.hidden = this.marks.length < 2; });
    if (this.onFind) this.onFind(terms);
  }

  step(by) {
    if (!this.marks.length) return;
    this.current = (this.current + by + this.marks.length) % this.marks.length;
    this.show(true);
  }

  show(scroll) {
    this.marks.forEach((parts, n) => parts.forEach((mark) => mark.classList.toggle("current", n === this.current)));
    const typed = findTerms(this.box.value).length > 0;
    this.root.querySelector(".find-count").textContent = !typed ? "" : this.marks.length ? `${this.current + 1} of ${this.marks.length}` : "No matches";
    const mark = this.marks[this.current]?.[0];
    const pane = mark && scroll && mark.closest(".text-scroll");
    // Only the text scrolls, so the page itself stays where the reader left it.
    if (pane) pane.scrollTop += mark.getBoundingClientRect().top - pane.getBoundingClientRect().top - pane.clientHeight / 3;
  }
}
