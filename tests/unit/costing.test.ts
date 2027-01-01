import assert from "node:assert/strict";
import test from "node:test";

import type { FicheTechnique, IngredientLine } from "../../src/types/fiche.ts";
import {
  ingredientCostIssue,
  computeFicheUnitCost,
  computeFoodCostSummary,
  computeIngredientCost,
  computeSellingMetrics,
  yieldFactor,
} from "../../src/utils/costing.ts";
import { resolveSubRecipeCosts, type PriceInfo } from "../../src/utils/subRecipeCosts.ts";

const close = (actual: number | null | undefined, expected: number) => {
  assert.ok(actual != null, "value expected");
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
};

function fiche(id: string, ingredients: IngredientLine[], extra: Partial<FicheTechnique> = {}): FicheTechnique {
  return {
    id,
    title: id,
    portions: 1,
    allergens: [],
    equipment: [],
    ingredients,
    steps: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...extra,
  };
}

test("ingredient cost converts units and applies yield", () => {
  close(computeIngredientCost({ name: "Beurre", qty: "200 g", unitPrice: 12, unitPriceUnit: "kg" }), 2.4);
  // 150 g net fillet at 70% yield -> 214.3 g bought at 20 EUR/kg
  close(
    computeIngredientCost({ name: "Cabillaud", qty: "150 g", unitPrice: 20, unitPriceUnit: "kg", yieldPct: 70 }),
    3 / 0.7
  );
  assert.equal(computeIngredientCost({ name: "Sel", qty: "1 pincee", unitPrice: 1, unitPriceUnit: "kg" }), null);
});

test("yield factor ignores invalid values", () => {
  assert.equal(yieldFactor(undefined), 1);
  assert.equal(yieldFactor(0), 1);
  assert.equal(yieldFactor(150), 1);
  assert.equal(yieldFactor(80), 0.8);
});

test("fiche unit cost uses batch yield, then portions", () => {
  assert.deepEqual(computeFicheUnitCost(12, { portions: 10, batchYieldQty: 5, batchYieldUnit: "l" }), {
    unitPrice: 2.4,
    unit: "l",
  });
  assert.deepEqual(computeFicheUnitCost(12, { portions: 4 }), { unitPrice: 3, unit: "pc" });
  assert.equal(computeFicheUnitCost(null, { portions: 4 }), null);
  assert.equal(computeFicheUnitCost(12, { portions: 0 }), null);
});

test("selling metrics are computed on the price excluding VAT", () => {
  const metrics = computeSellingMetrics(4, 22, 10);
  assert.ok(metrics);
  close(metrics.priceHt, 20);
  close(metrics.foodCostPct, 20);
  close(metrics.marginHt, 16);
  close(metrics.coefficient, 5);
  assert.equal(computeSellingMetrics(4, null), null);
  assert.equal(computeSellingMetrics(null, 22), null);
  close(computeSellingMetrics(4, 22, undefined)?.priceHt, 20);
});

test("sub-recipe costs resolve recursively and feed the parent fiche", async () => {
  const prices: Record<string, PriceInfo> = {
    Os: { unitPrice: 4, unit: "kg" },
    Vin: { unitPrice: 6, unit: "l" },
    Beurre: { unitPrice: 12, unit: "kg" },
  };
  const fiches: Record<string, FicheTechnique> = {
    fond: fiche("fond", [{ name: "Os", qty: "3 kg" }], { batchYieldQty: 5, batchYieldUnit: "l" }),
    sauce: fiche(
      "sauce",
      [
        { name: "Fond brun", qty: "1 l", subFicheId: "fond" },
        { name: "Vin", qty: "50 cl" },
      ],
      { portions: 10 }
    ),
  };
  let loads = 0;
  const deps = {
    loadFiche: async (id: string) => {
      loads += 1;
      return fiches[id] ?? null;
    },
    buildPriceLookup: async () => (ingredient: IngredientLine) => prices[ingredient.name] ?? null,
  };

  const plat: IngredientLine[] = [
    { name: "Sauce", qty: "2 pc", subFicheId: "sauce" },
    { name: "Fond brun", qty: "100 ml", subFicheId: "fond" },
    { name: "Beurre", qty: "20 g" },
  ];
  const costs = await resolveSubRecipeCosts(plat, deps, "plat");

  // fond: 3 kg x 4 = 12 EUR for 5 l -> 2.4 EUR/l
  close(costs.fond.unitPrice, 2.4);
  assert.equal(costs.fond.unit, "l");
  // sauce: 1 l fond (2.4) + 0.5 l vin (3) = 5.4 EUR for 10 portions
  close(costs.sauce.unitPrice, 0.54);
  assert.equal(costs.sauce.unit, "pc");
  assert.equal(costs.sauce.complete, true);
  assert.equal(loads, 2, "each fiche is loaded once");

  const priced = plat.map((ingredient) => {
    const info = ingredient.subFicheId ? costs[ingredient.subFicheId] : prices[ingredient.name];
    return { ...ingredient, unitPrice: info?.unitPrice ?? undefined, unitPriceUnit: info?.unit as IngredientLine["unitPriceUnit"] };
  });
  close(computeFoodCostSummary(priced).total, 2 * 0.54 + 0.24 + 0.24);
});

test("cycles, missing fiches and missing yields are reported", async () => {
  const fiches: Record<string, FicheTechnique> = {
    a: fiche("a", [{ name: "B", qty: "1 pc", subFicheId: "b" }]),
    b: fiche("b", [{ name: "A", qty: "1 pc", subFicheId: "a" }]),
    noYield: fiche("noYield", [{ name: "Os", qty: "1 kg" }], { portions: 0 }),
  };
  const deps = {
    loadFiche: async (id: string) => fiches[id] ?? null,
    buildPriceLookup: async () => (ingredient: IngredientLine) =>
      ingredient.name === "Os" ? { unitPrice: 4, unit: "kg" } : null,
  };

  const costs = await resolveSubRecipeCosts(
    [
      { name: "A", qty: "1 pc", subFicheId: "a" },
      { name: "Ghost", qty: "1 pc", subFicheId: "ghost" },
      { name: "Self", qty: "1 pc", subFicheId: "root" },
      { name: "NoYield", qty: "1 pc", subFicheId: "noYield" },
    ],
    deps,
    "root"
  );

  assert.equal(costs.a.complete, false);
  assert.equal(costs.ghost.error, "missing");
  assert.equal(costs.root.error, "cycle");
  assert.equal(costs.noYield.error, "no_yield");
  assert.equal(costs.noYield.unitPrice, null);
});

test("explains why an ingredient has no cost", () => {
  const priced = (qty: string, unitPriceUnit: IngredientLine["unitPriceUnit"]): IngredientLine => ({
    name: "Crème Debic 5 L",
    qty,
    supplier: "Metro",
    supplierProductId: "p1",
    unitPrice: 4.9,
    unitPriceUnit,
  });
  // Le cas de la crème : prix au kg, quantité en ml.
  assert.deepEqual(ingredientCostIssue(priced("500 ml", "kg")), {
    code: "unitMismatch",
    qtyUnit: "ml",
    priceUnit: "kg",
  });
  assert.equal(ingredientCostIssue(priced("500 ml", "l")), null);
  assert.equal(ingredientCostIssue(priced("2", "pc")), null);
  assert.deepEqual(ingredientCostIssue(priced("500", "l")), { code: "missingUnit", priceUnit: "l" });
  // Prix à la pièce : « 0.03 » sans unité n'est pas 0,03 pièce, mais « 0.5 pc » reste valable.
  assert.deepEqual(ingredientCostIssue(priced("0.03", "pc")), { code: "missingUnit", priceUnit: "pc" });
  assert.equal(computeIngredientCost(priced("0.03", "pc")), null);
  assert.equal(ingredientCostIssue(priced("0.5 pc", "pc")), null);
  assert.deepEqual(ingredientCostIssue(priced("2 cs", "l")), {
    code: "unknownUnit",
    qtyUnit: "cs",
    priceUnit: "l",
  });
  assert.deepEqual(ingredientCostIssue(priced("", "l")), { code: "noQty" });
  assert.deepEqual(ingredientCostIssue({ name: "Sel", qty: "5 g" }), { code: "noSupplier" });
  assert.deepEqual(ingredientCostIssue({ name: "Sel", qty: "5 g", supplier: "Metro" }), { code: "noProduct" });
  assert.deepEqual(
    ingredientCostIssue({ name: "Sel", qty: "5 g", supplier: "Metro", supplierProductId: "p2" }),
    { code: "noPrice" }
  );
  assert.deepEqual(ingredientCostIssue({ name: "Fond", qty: "1 l", subFicheId: "f1" }), { code: "subRecipe" });
});

test("a line marked not costed counts as 0 and keeps the cost complete", () => {
  const water = { name: "eau", qty: "1 l", notCosted: true };
  assert.equal(computeIngredientCost(water), 0);
  assert.equal(ingredientCostIssue(water), null);
  const summary = computeFoodCostSummary([
    { name: "Huile", qty: "100 ml", unitPrice: 10, unitPriceUnit: "l" as const },
    water,
    { name: "sel", qty: "QS", notCosted: true },
  ]);
  assert.equal(summary.complete, true);
  assert.equal(summary.total, 1);
  assert.equal(summary.calculatedCount, 3);
});
