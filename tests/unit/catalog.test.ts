import assert from "node:assert/strict";
import test from "node:test";

import { buildPriceIndex, linkIngredientsToCatalog, priceFromIndex } from "../../src/utils/catalog.ts";

const suppliers = [
  { id: "s1", name: "Primeur" },
  { id: "s2", name: "Sysco" },
];
const products: Record<string, Array<{ id: string; name: string; unitPrice: number | null; unit: string | null }>> = {
  s1: [{ id: "p1", name: "Crème liquide 35 %", unitPrice: 4.9, unit: "l" }],
  s2: [{ id: "p2", name: "Avocat Cube", unitPrice: 8, unit: "kg" }],
};

test("prices are found by product id, then by supplier id or name and product name", () => {
  const index = buildPriceIndex(suppliers.map((s) => ({ supplierId: s.id, supplier: s, products: products[s.id] })));
  assert.equal(priceFromIndex(index, { name: "x", qty: "", supplierProductId: "p1" })?.unitPrice, 4.9);
  assert.equal(priceFromIndex(index, { name: "avocat cube", qty: "", supplierId: "s2" })?.unit, "kg");
  assert.equal(priceFromIndex(index, { name: "CREME LIQUIDE 35 %", qty: "", supplier: "primeur" })?.unitPrice, 4.9);
  assert.equal(priceFromIndex(index, { name: "Avocat Cube", qty: "", supplier: "Primeur" }), null);
});

test("imported lines are linked by name; other lines stay as they are", async () => {
  const calls: string[] = [];
  const linked = await linkIngredientsToCatalog(
    [
      { name: "Avocat cube", qty: "50 g", supplier: "SYSCO" },
      { name: "Crème liquide 35 %", qty: "1 l", supplier: "Primeur" },
      { name: "Sel", qty: "2 g" },
      { name: "Farine", qty: "1 kg", supplier: "Primeur" },
      { name: "Fond", qty: "1 l", subFicheId: "f1" },
    ],
    suppliers,
    async (id) => {
      calls.push(id);
      return products[id];
    }
  );
  assert.deepEqual(
    linked.map((l) => [l.supplierId ?? null, l.supplierProductId ?? null]),
    [["s2", "p2"], ["s1", "p1"], [null, null], [null, null], [null, null]]
  );
  assert.deepEqual(calls.sort(), ["s1", "s2"]); // chaque fournisseur n'est chargé qu'une fois
});
