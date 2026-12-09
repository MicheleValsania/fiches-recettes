import assert from "node:assert/strict";
import test from "node:test";

import type { FicheTechnique } from "../../src/types/fiche.ts";
import { planSubRecipeConversion } from "../../src/utils/subRecipeConversion.ts";

const suppliers = [
  { id: "int", name: "Interne" },
  { id: "ats", name: "ats" },
];
const products = [
  { id: "aioli", supplierId: "int", name: "sauce aioli", unitPrice: 6, unit: "kg" },
  { id: "pesto", supplierId: "int", name: "pesto", unitPrice: 20, unit: "kg" },
  { id: "fond", supplierId: "int", name: "Fond de pizza", unitPrice: 0.5, unit: "pc" },
  { id: "huile", supplierId: "ats", name: "Huile", unitPrice: 10, unit: "l" },
  { id: "oeuf", supplierId: "ats", name: "Jaune d'oeuf", unitPrice: 8, unit: "kg" },
];

function fiche(id: string, title: string, ingredients: FicheTechnique["ingredients"], extra: Partial<FicheTechnique> = {}) {
  return { id, title, portions: 1, ingredients, steps: [], ...extra } as unknown as FicheTechnique;
}

test("converts internal products to sub-recipes only when the cost carries over", async () => {
  const fiches = [
    // Sauce : 1 kg produit, coût 0,9 l × 10 + 0,1 kg × 8 = 9,80 €/kg
    fiche("f-aioli", "Sauce aïoli", [
      { name: "Huile", qty: "900 ml", supplier: "ats", supplierId: "ats", supplierProductId: "huile" },
      { name: "Jaune d'oeuf", qty: "100 g", supplier: "ats" },
    ], { batchYieldQty: 1, batchYieldUnit: "kg" }),
    // Pesto sans rendement : coût par portion, inutilisable pour « 30 g »
    fiche("f-pesto", "pesto", [{ name: "Huile", qty: "1 l", supplier: "ats" }]),
    fiche("f-plat", "Burger", [
      { name: "sauce aioli", qty: "50 g", supplier: "Interne", supplierId: "int", supplierProductId: "aioli", displayName: "Aïoli maison" },
      { name: "pesto", qty: "30 g", supplier: "Interne" },
      { name: "Fond de pizza", qty: "1 pc", supplier: "Interne" },
      { name: "Huile", qty: "10 ml", supplier: "ats" },
    ]),
  ];

  const { items, changed } = await planSubRecipeConversion(fiches, suppliers, products);
  assert.deepEqual(items.map((i) => [i.ingredient, i.status.code]), [
    ["sauce aioli", "ok"],
    ["pesto", "unitMismatch"],
    ["Fond de pizza", "noFiche"],
  ]);
  assert.ok(Math.abs((items[0].before ?? 0) - 0.3) < 1e-9);
  assert.ok(Math.abs((items[0].after ?? 0) - 0.49) < 1e-9);

  assert.equal(changed.length, 1);
  const [aioli, pesto, fond, huile] = changed[0].ingredients;
  assert.deepEqual(aioli, { name: "Sauce aïoli", qty: "50 g", displayName: "Aïoli maison", subFicheId: "f-aioli" });
  assert.equal(pesto.subFicheId, undefined);
  assert.equal(fond.supplier, "Interne");
  assert.equal(huile.supplier, "ats");
});

test("refuses a conversion that would make two fiches use each other", async () => {
  const fiches = [
    fiche("a", "Base A", [{ name: "Base B", qty: "1 kg", supplier: "Interne" }], { batchYieldQty: 1, batchYieldUnit: "kg" }),
    fiche("b", "Base B", [{ name: "Base A", qty: "1 kg", supplier: "Interne" }], { batchYieldQty: 1, batchYieldUnit: "kg" }),
  ];
  const catalog = [
    { id: "pa", supplierId: "int", name: "Base A", unitPrice: 1, unit: "kg" },
    { id: "pb", supplierId: "int", name: "Base B", unitPrice: 1, unit: "kg" },
  ];
  const { items, changed } = await planSubRecipeConversion(fiches, suppliers, catalog);
  assert.deepEqual(items.map((i) => i.status.code), ["ok", "subRecipe"]);
  assert.equal(changed.length, 1);
});

test("an incomplete sub-recipe names the lines without a price", async () => {
  const fiches = [
    fiche("riz", "Riz pilaf", [
      { name: "Huile", qty: "10 ml", supplier: "ats" },
      { name: "eau", qty: "1 l" },
      { name: "sel fin", qty: "QS", supplier: "ats" },
    ], { batchYieldQty: 1, batchYieldUnit: "kg" }),
    fiche("plat", "Bowl", [{ name: "Riz pilaf", qty: "150 g", supplier: "Interne" }]),
  ];
  const { items, changed } = await planSubRecipeConversion(fiches, suppliers, products);
  assert.deepEqual(items.map((i) => i.status), [{ code: "incomplete", missing: ["eau", "sel fin"] }]);
  assert.equal(changed.length, 0);
});

test("water and salt marked not costed no longer block the conversion", async () => {
  const fiches = [
    fiche("riz", "Riz pilaf", [
      { name: "Huile", qty: "100 ml", supplier: "ats" },
      { name: "eau", qty: "1 l", notCosted: true },
      { name: "sel fin", qty: "QS", supplier: "ats", notCosted: true },
    ], { batchYieldQty: 1, batchYieldUnit: "kg" }),
    fiche("plat", "Bowl", [{ name: "Riz pilaf", qty: "150 g", supplier: "Interne" }]),
  ];
  const { items } = await planSubRecipeConversion(fiches, suppliers, products);
  assert.equal(items[0].status.code, "ok");
  assert.ok(Math.abs((items[0].after ?? 0) - 0.15) < 1e-9); // 1 €/kg × 150 g
});
