import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPriceIndex,
  buildPriceIndexForIngredients,
  linkIngredientsToCatalog,
  priceFromIndex,
  priceWithSubRecipes,
} from "../../src/utils/catalog.ts";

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

test("the index of a fiche only loads the suppliers its lines name", async () => {
  const loaded: string[] = [];
  const loaders = {
    listSuppliers: async () => suppliers,
    listSupplierProducts: async (id: string) => {
      loaded.push(id);
      return products[id];
    },
  };
  const index = await buildPriceIndexForIngredients([{ name: "Avocat Cube", qty: "1 kg", supplier: "sysco" }, { name: "Sel", qty: "QS" }], loaders);
  assert.deepEqual(loaded, ["s2"]);
  assert.equal(priceFromIndex(index, { name: "avocat cube", qty: "", supplier: "Sysco" })?.unitPrice, 8);
  assert.deepEqual(await buildPriceIndexForIngredients([{ name: "Sel", qty: "QS" }], loaders), { byProductId: {}, bySupplierKey: {} });
});

test("a sub-recipe line takes the sub-recipe unit cost", () => {
  const index = buildPriceIndex([{ supplierId: "s1", supplier: suppliers[0], products: products.s1 }]);
  const costs = { f1: { ficheId: "f1", title: "Sauce", unitPrice: 9.8, unit: "kg", totalCost: 9.8, complete: true } };
  assert.deepEqual(priceWithSubRecipes(index, costs, { name: "Sauce", qty: "50 g", subFicheId: "f1" }), { unitPrice: 9.8, unit: "kg", supplierCode: null });
  assert.equal(priceWithSubRecipes(index, costs, { name: "Sauce", qty: "50 g", subFicheId: "inconnue" }), null);
  assert.equal(priceWithSubRecipes(index, costs, { name: "Crème liquide 35 %", qty: "1 l", supplierId: "s1" })?.unitPrice, 4.9);
});
