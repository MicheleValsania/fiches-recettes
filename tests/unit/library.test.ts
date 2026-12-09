import assert from "node:assert/strict";
import test from "node:test";

import { libraryCategories, libraryTitles, orderLibrary } from "../../src/utils/library.ts";

const items = [
  { id: "a", title: "Pesto", category: "Sauce", createdAt: "2026-01-03", updatedAt: "2026-02-01" },
  { id: "b", title: "Bobun", category: "Plat", createdAt: "2026-01-01", updatedAt: "2026-03-01" },
  { id: "c", title: "pizza rouge", category: "Pizza", createdAt: "2026-01-02", updatedAt: "2026-01-15" },
  { id: "d", title: "", createdAt: "2026-01-04", updatedAt: "2026-01-01" },
];
const ids = (list: Array<{ id: string }>) => list.map((i) => i.id);

test("sorts by last update, title or creation", () => {
  const none = { query: "", categoryQuery: "" };
  assert.deepEqual(ids(orderLibrary(items, { ...none, sort: "updated" })), ["b", "a", "c", "d"]);
  assert.deepEqual(ids(orderLibrary(items, { ...none, sort: "alphabetical" })), ["d", "b", "a", "c"]);
  assert.deepEqual(ids(orderLibrary(items, { ...none, sort: "publication" })), ["d", "a", "c", "b"]);
});

test("filters by title and category, ignoring case, without touching the input", () => {
  assert.deepEqual(ids(orderLibrary(items, { query: "P", categoryQuery: "", sort: "alphabetical" })), ["a", "c"]);
  assert.deepEqual(ids(orderLibrary(items, { query: "p", categoryQuery: "sauce", sort: "updated" })), ["a"]);
  assert.deepEqual(ids(items), ["a", "b", "c", "d"]);
});

test("search suggestions are distinct, trimmed and sorted", () => {
  assert.deepEqual(libraryTitles([...items, { title: " Pesto ", createdAt: "", updatedAt: "" }]), ["Bobun", "Pesto", "pizza rouge"]);
  assert.deepEqual(libraryCategories(items), ["Pizza", "Plat", "Sauce"]);
});
