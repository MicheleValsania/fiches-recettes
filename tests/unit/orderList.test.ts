import assert from "node:assert/strict";
import test from "node:test";

import type { FicheTechnique } from "../../src/types/fiche.ts";
import { buildPriceIndex } from "../../src/utils/catalog.ts";
import { buildOrderList, type OrderProduct } from "../../src/utils/orderList.ts";

const supplier = { id: "s1", name: "Primeur" };
const catalog = [
  { id: "p-creme", name: "Crème 35 %", unitPrice: 5, unit: "l", supplierCode: "CR" },
  { id: "p-sucre", name: "Sucre", unitPrice: 1.2, unit: "kg", supplierCode: null },
  { id: "p-oeuf", name: "Oeuf", unitPrice: 0.3, unit: "pc", supplierCode: null },
  { id: "p-sel", name: "Sel", unitPrice: 0.5, unit: "kg", supplierCode: null },
  { id: "p-vide", name: "Sans unité", unitPrice: 1, unit: null, supplierCode: null },
];
const products = new Map<string, OrderProduct>(
  catalog.map((p) => [p.id, { id: p.id, name: p.name, supplierId: "s1", supplierName: "Primeur", supplierCode: p.supplierCode, unit: p.unit }])
);
const priceIndex = buildPriceIndex([{ supplierId: "s1", supplier, products: catalog }]);

const fiche = (id: string, extra: Partial<FicheTechnique>): FicheTechnique =>
  ({ id, title: id, portions: 1, ingredients: [], steps: [], allergens: [], equipment: [], ...extra }) as unknown as FicheTechnique;

const fiches: Record<string, FicheTechnique> = {
  caramel: fiche("caramel", {
    portions: 1,
    batchYieldQty: 1,
    batchYieldUnit: "kg",
    ingredients: [
      { name: "Sucre", qty: "800 g", supplierId: "s1", supplierProductId: "p-sucre" },
      { name: "Crème 35 %", qty: "40 cl", supplierId: "s1" },
    ],
  }),
  panna: fiche("panna", {
    portions: 4,
    ingredients: [
      { name: "Crème 35 %", qty: "500 ml", supplierId: "s1", supplierProductId: "p-creme" },
      { name: "Caramel", qty: "100 g", subFicheId: "caramel" },
      { name: "Oeufs", qty: "2", supplierId: "s1", supplierProductId: "p-oeuf", yieldPct: 50 },
      { name: "Sel", qty: "1 g", supplierId: "s1", supplierProductId: "p-sel", notCosted: true },
      { name: "Eau", qty: "1 l", notCosted: true },
      { name: "Vanille", qty: "2-3 g", supplierId: "s1" },
      { name: "Sucre", qty: "1 l", supplierId: "s1", supplierProductId: "p-sucre" },
      { name: "Truc", qty: "1 kg", supplierId: "s1", supplierProductId: "p-vide" },
    ],
  }),
  boucle: fiche("boucle", { ingredients: [{ name: "Boucle", qty: "1", subFicheId: "boucle" }] }),
  zero: fiche("zero", { portions: 0 }),
  jus: fiche("jus", { portions: 10, ingredients: [{ name: "Fond brun", qty: "50 cl" }] }),
  plat: fiche("plat", { portions: 1, ingredients: [{ name: "Jus", qty: "2", subFicheId: "jus" }] }),
};
const loaders = { loadFiche: async (id: string) => fiches[id] ?? null, priceIndex, products };

test("production lines become purchase lines in product units, sub-recipes expanded by yield", async () => {
  const list = await buildOrderList([{ ficheId: "panna", portions: 8 }], loaders);
  const byId = Object.fromEntries(list.lines.map((line) => [line.id, line]));

  // 8 portions = 2 fiches. Crème : 2 × 0,5 l + caramel 2 × 100 g = 0,2 kg de caramel → 0,2 × 40 cl = 0,08 l.
  assert.equal(byId["p-creme"].qtyNet, 1.08);
  assert.equal(byId["p-creme"].unit, "l");
  assert.equal(byId["p-creme"].supplierCode, "CR");
  // Sucre du caramel : 0,2 × 0,8 kg ; la ligne « 1 l » de sucre n'est pas convertible.
  assert.equal(byId["p-sucre"].qtyNet, 0.16);
  // Oeufs : 4 nets, rendement 50 % → 8 bruts.
  assert.equal(byId["p-oeuf"].qtyNet, 4);
  assert.equal(byId["p-oeuf"].qtyGross, 8);
  // « Non chiffré » mais relié : reste à acheter.
  assert.equal(byId["p-sel"].qtyNet, 0.002);
  assert.equal(byId["p-sel"].notCosted, true);
  assert.deepEqual(byId["p-creme"].fiches, [{ id: "panna", title: "panna", qtyNet: 1.08, qtyGross: 1.08 }]);

  assert.deepEqual(
    list.unresolved.map((line) => [line.ingredient, line.reason, line.notCosted ?? false]),
    [
      ["Eau", "not_linked", true],
      ["Vanille", "ambiguous_qty", false],
      ["Sucre", "unit_mismatch", false],
      ["Truc", "product_without_unit", false],
    ]
  );
  assert.deepEqual(list.preparations, []);
});

test("without expansion, sub-recipes are listed as preparations; cycles and bad fiches are reported", async () => {
  const list = await buildOrderList(
    [
      { ficheId: "panna", portions: 4 },
      { ficheId: "boucle", portions: 1 },
      { ficheId: "zero", portions: 1 },
      { ficheId: "absente", portions: 1 },
    ],
    loaders,
    { expandSubRecipes: false }
  );
  assert.deepEqual(list.preparations, [{ ficheId: "caramel", title: "caramel", qty: 0.1, unit: "kg" }]);
  assert.equal(list.lines.find((line) => line.id === "p-creme")?.qtyNet, 0.5);
  const reasons = list.unresolved.map((line) => line.reason);
  assert.ok(reasons.includes("sub_recipe_cycle"));
  assert.ok(reasons.includes("no_portions"));
  assert.ok(reasons.includes("fiche_not_found"));
});

test("each product line keeps the share of every planned fiche; unresolved lines say how much is needed", async () => {
  const list = await buildOrderList(
    [
      { ficheId: "panna", portions: 8 },
      { ficheId: "caramel", portions: 2 },
    ],
    loaders
  );
  const sucre = list.lines.find((line) => line.id === "p-sucre")!;
  // panna: 2 fiches × 100 g of caramel = 0,2 kg → 0,16 kg of sugar; caramel itself: 2 × 0,8 kg.
  assert.deepEqual(sucre.fiches, [
    { id: "panna", title: "panna", qtyNet: 0.16, qtyGross: 0.16 },
    { id: "caramel", title: "caramel", qtyNet: 1.6, qtyGross: 1.6 },
  ]);
  assert.equal(sucre.qtyNet, 1.76);

  const byIngredient = Object.fromEntries(list.unresolved.map((line) => [`${line.ingredient}|${line.root?.id}`, line]));
  // Not linked: 1 l of water per fiche × 2 fiches, in the unit written on the fiche.
  assert.deepEqual(byIngredient["Eau|panna"].needed, { qtyNet: 2, qtyGross: 2, unit: "l" });
  // Unit mismatch inside the plan, still quantified.
  assert.deepEqual(byIngredient["Sucre|panna"].needed, { qtyNet: 2, qtyGross: 2, unit: "l" });
  // Ambiguous quantity: no figure invented.
  assert.equal(byIngredient["Vanille|panna"].needed, undefined);
});

test("an unresolved line inside a sub-recipe points to the planned fiche and is scaled", async () => {
  // 3 plats × 2 portions of jus = 6 / 10 of the jus fiche → 0,6 × 50 cl.
  const list = await buildOrderList([{ ficheId: "plat", portions: 3 }], loaders);
  const fond = list.unresolved.find((line) => line.ingredient === "Fond brun")!;
  assert.equal(fond.ficheId, "jus");
  assert.deepEqual(fond.root, { id: "plat", title: "plat" });
  assert.deepEqual(fond.needed, { qtyNet: 30, qtyGross: 30, unit: "cl" });
});

