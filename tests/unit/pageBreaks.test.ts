import assert from "node:assert/strict";
import test from "node:test";

import { choosePageBreaks } from "../../src/utils/pageBreaks.ts";

test("a short sheet stays on one page", () => {
  assert.deepEqual(choosePageBreaks(500, 1000, 900, [100, 200, 500], []), []);
});

test("pages end after the last whole block that fits", () => {
  // Lignes de 100 px ; la page 1 tient 950 px : on coupe à 900, pas au milieu de la ligne 900-1000.
  const rows: Array<[number, number]> = Array.from({ length: 20 }, (_, i) => [i * 100, i * 100 + 100]);
  const candidates = rows.map(([, b]) => b);
  assert.deepEqual(choosePageBreaks(2000, 950, 850, candidates, rows), [900, 1700]);
});

test("a break never splits an unbreakable block, even when an inner edge fits", () => {
  // Le bloc 800-1100 contient un bord intérieur à 940 : on coupe avant le bloc.
  const blocks: Array<[number, number]> = [[0, 800], [800, 1100], [1100, 1500]];
  assert.deepEqual(choosePageBreaks(1500, 1000, 1000, [800, 940, 1100, 1500], blocks), [800]);
});

test("without a usable edge, the page is cut at its limit", () => {
  assert.deepEqual(choosePageBreaks(2500, 1000, 1000, [], [[0, 2500]]), [1000, 2000]);
});
