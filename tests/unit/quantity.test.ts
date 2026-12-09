import assert from "node:assert/strict";
import test from "node:test";

import { ingredientCostIssue, parseQuantity } from "../../src/utils/costing.ts";

const read = (text: string) => parseQuantity(text);

test("plain quantities keep working", () => {
  assert.deepEqual(read("500 ml"), { value: 500, unit: "ml" });
  assert.deepEqual(read("500ml"), { value: 500, unit: "ml" });
  assert.deepEqual(read("1,5 kg"), { value: 1.5, unit: "kg" });
  assert.deepEqual(read("0.25 L"), { value: 0.25, unit: "l" });
  assert.deepEqual(read("3"), { value: 3 });
  assert.equal(read(""), null);
  assert.equal(read("QS"), null);
});

test("fractions are read as fractions", () => {
  assert.deepEqual(read("1/2 l"), { value: 0.5, unit: "l" });
  assert.deepEqual(read("1 1/2 kg"), { value: 1.5, unit: "kg" });
  assert.deepEqual(read("½ l"), { value: 0.5, unit: "l" });
  assert.deepEqual(read("1½ kg"), { value: 1.5, unit: "kg" });
  assert.deepEqual(read("¾ pc"), { value: 0.75, unit: "pc" });
});

test("thousands written with a space are understood; with a dot they are ambiguous", () => {
  assert.deepEqual(read("1 000 g"), { value: 1000, unit: "g" });
  assert.deepEqual(read("1 000 g"), { value: 1000, unit: "g" }); // espace insécable
  assert.deepEqual(read("2'500 g"), { value: 2500, unit: "g" });
  assert.equal(read("1.000 g")?.ambiguous, "thousands");
  assert.equal(read("12.500 kg")?.ambiguous, "thousands");
  // Une décimale qui n'a pas trois chiffres n'est pas ambiguë.
  assert.deepEqual(read("1.25 kg"), { value: 1.25, unit: "kg" });
  assert.deepEqual(read("0.500 kg"), { value: 0.5, unit: "kg" });
});

test("multiplied packs are counted", () => {
  assert.deepEqual(read("2 x 500 g"), { value: 1000, unit: "g" });
  assert.deepEqual(read("3x250g"), { value: 750, unit: "g" });
  assert.deepEqual(read("4 × 1,5 l"), { value: 6, unit: "l" });
});

test("approximations and common unit words", () => {
  assert.deepEqual(read("env. 200 g"), { value: 200, unit: "g" });
  assert.deepEqual(read("~ 200 g"), { value: 200, unit: "g" });
  assert.deepEqual(read("200 grammes"), { value: 200, unit: "g" });
  assert.deepEqual(read("2 kilos"), { value: 2, unit: "kg" });
  assert.deepEqual(read("1 litre"), { value: 1, unit: "l" });
  assert.deepEqual(read("2 dl"), { value: 20, unit: "cl" });
  assert.deepEqual(read("3 pièces"), { value: 3, unit: "pc" });
  assert.deepEqual(read("6 u"), { value: 6, unit: "pc" });
  assert.deepEqual(read("2 unités"), { value: 2, unit: "pc" });
  assert.deepEqual(read("200 gr."), { value: 200, unit: "g" });
  assert.deepEqual(read("2 cs"), { value: 2, unknownUnit: "cs" });
});

test("ranges and two quantities are not guessed", () => {
  assert.equal(read("2-3 kg")?.ambiguous, "range");
  assert.equal(read("2 à 3 kg")?.ambiguous, "range");
  assert.equal(read("1 kg 200 g")?.ambiguous, "several");
});

test("an ambiguous quantity has no cost and says why", () => {
  const line = { name: "Farine", qty: "1.000 g", supplier: "M", supplierProductId: "p", unitPrice: 1, unitPriceUnit: "kg" as const };
  assert.deepEqual(ingredientCostIssue(line), { code: "ambiguousQty", reason: "thousands" });
  assert.equal(ingredientCostIssue({ ...line, qty: "1 000 g" }), null);
});
