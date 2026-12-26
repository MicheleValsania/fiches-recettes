import assert from "node:assert/strict";
import test from "node:test";

import { diffLines } from "../../src/utils/lineDiff.ts";

const show = (before: string[], after: string[]) =>
  diffLines(before, after).map((line) => ({ same: "=", removed: "-", added: "+" })[line.kind] + line.text);

test("diffLines keeps common lines and shows every change", () => {
  assert.deepEqual(show(["a", "b", "c"], ["a", "x", "c", "d"]), ["=a", "-b", "+x", "=c", "+d"]);
  assert.deepEqual(show([], ["a"]), ["+a"]);
  assert.deepEqual(show(["a", "a"], ["a"]), ["=a", "-a"]);
  // Un ordre changé est un changement : il se voit.
  assert.deepEqual(show(["a", "b"], ["b", "a"]), ["-a", "=b", "+a"]);
});
