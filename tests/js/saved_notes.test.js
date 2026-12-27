import assert from "node:assert/strict";
import test from "node:test";
import { setNote } from "../../web/js/saved.js";

for (const [name, list] of [
  ["removed", []],
  ["edited in another tab", [{ id: "A", note: "newer" }]],
]) {
  test(`a note cannot silently replace an item ${name}`, (t) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, "localStorage", previous);
      else delete globalThis.localStorage;
    });
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
      getItem: () => JSON.stringify(list),
      setItem: () => assert.fail("conflicting save wrote to storage"),
    } });
    assert.equal(setNote("A", "mine", "original"), false);
  });
}
