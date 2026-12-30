import assert from "node:assert/strict";
import test from "node:test";

import type { FicheTechnique, IngredientLine } from "../../src/types/fiche.ts";
import { safetyFingerprint } from "../../src/utils/foodSafety.ts";
import { compareSubRecipeAllergens } from "../../src/utils/subRecipeAllergens.ts";
import { resolveSubRecipeCosts } from "../../src/utils/subRecipeCosts.ts";

const fiche = (id: string, allergens: string[], ingredients: IngredientLine[] = [], validated = true): FicheTechnique => {
  const base = { id, title: id, portions: 1, allergens, equipment: [], ingredients, steps: [], createdAt: "", updatedAt: "" };
  return validated ? { ...base, validation: { validatedAt: "", validatedBy: null, fingerprint: safetyFingerprint(base) } } : base;
};
const sub = (id: string): IngredientLine => ({ name: id, qty: "1 pc", subFicheId: id });

async function compare(root: FicheTechnique, bases: FicheTechnique[]) {
  const byId = new Map(bases.map((item) => [item.id, item]));
  const costs = await resolveSubRecipeCosts(
    root.ingredients,
    { loadFiche: async (id) => byId.get(id) ?? null, buildPriceLookup: async () => () => null },
    root.id
  );
  return compareSubRecipeAllergens(root, costs);
}

test("missing allergens come from every level, once, with the bases they come from", async () => {
  const root = fiche("Plat", ["poisson"], [sub("Sauce"), sub("Fond")]);
  const result = await compare(root, [fiche("Sauce", ["Lait", "Poissons", "Gluten"], [sub("Fond")]), fiche("Fond", ["blé", "Céleri"])]);
  assert.deepEqual(result, {
    pending: false,
    missing: [
      { id: "gluten", sources: ["Sauce", "Fond"] },
      { id: "milk", sources: ["Sauce"] },
      { id: "celery", sources: ["Fond"] },
    ],
    unchecked: [],
  });
});

test("no silent all-clear: bases that prove nothing are listed", async () => {
  const internal: IngredientLine = { name: "Fond de pizza", qty: "1 pc", supplier: "interne" };
  const root = fiche("Plat", [], [sub("Brouillon"), sub("Texte"), sub("Perdue"), sub("Sauce"), internal]);
  const result = await compare(root, [
    fiche("Brouillon", [], [], false),
    fiche("Texte", ["A verifier"]),
    fiche("Sauce", [], [sub("Perdue au fond")]),
  ]);
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.unchecked, [
    { name: "Brouillon", reason: "not_validated" },
    { name: "Texte", reason: "unknown_text" },
    { name: "Perdue", reason: "unreadable" },
    { name: "Perdue au fond", reason: "unreadable" },
    { name: "Fond de pizza", reason: "internal_product" },
  ]);
});

test("while the bases are loading nothing is claimed; a cycle does not loop", async () => {
  const root = fiche("Plat", [], [sub("Sauce")]);
  assert.deepEqual(compareSubRecipeAllergens(root, {}), { pending: true, missing: [], unchecked: [] });
  const looped = await compare(root, [fiche("Sauce", ["Soja"], [sub("Plat")])]);
  assert.deepEqual(looped.missing, [{ id: "soy", sources: ["Sauce"] }]);
});
