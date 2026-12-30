import type { FicheTechnique, IngredientLine } from "../types/fiche.ts";
import { reviewState } from "./foodSafety.ts";
import { computeFicheUnitCost, computeFoodCostSummary, parseQtyUnit } from "./costing.ts";

export const MAX_SUB_RECIPE_DEPTH = 5;

export type PriceInfo = { unitPrice: number | null; unit: string | null };

export type SubRecipeCost = {
  ficheId: string;
  title: string;
  /** Cost of one unit of the sub-recipe (per batch-yield unit, or per portion as "pc"). */
  unitPrice: number | null;
  unit: string | null;
  totalCost: number | null;
  complete: boolean;
  /** Lignes de la sous-recette dont le coût manque (ou sous-recettes elles-mêmes incomplètes). */
  missing?: string[];
  /** Allergènes de la sous-recette lue (utils/subRecipeAllergens.ts) ; absent si elle n'a pas pu l'être. */
  safety?: { allergens: string[]; validated: boolean; ingredients: IngredientLine[] };
  error?: "missing" | "cycle" | "depth" | "no_yield";
};

export type SubRecipeDeps = {
  loadFiche: (ficheId: string) => Promise<FicheTechnique | null>;
  /** Returns a lookup of catalog prices for the product ingredients of a fiche. */
  buildPriceLookup: (ingredients: IngredientLine[]) => Promise<(ingredient: IngredientLine) => PriceInfo | null>;
};

export function collectSubFicheIds(ingredients: IngredientLine[]): string[] {
  const ids = new Set<string>();
  for (const ingredient of ingredients) {
    const id = ingredient.subFicheId?.trim();
    if (id) ids.add(id);
  }
  return [...ids];
}

function withPrice(ingredient: IngredientLine, price: PriceInfo | null): IngredientLine {
  const unit = parseQtyUnit(price?.unit);
  if (!price || price.unitPrice == null || !unit) {
    return { ...ingredient, unitPrice: undefined, unitPriceUnit: undefined };
  }
  return { ...ingredient, unitPrice: price.unitPrice, unitPriceUnit: unit };
}

/**
 * Resolve the unit cost of every sub-recipe reachable from `ingredients`.
 * Each fiche is loaded once; cycles and excessive nesting are reported instead of looping.
 */
export async function resolveSubRecipeCosts(
  ingredients: IngredientLine[],
  deps: SubRecipeDeps,
  rootFicheId?: string
): Promise<Record<string, SubRecipeCost>> {
  const results: Record<string, SubRecipeCost> = {};
  const fiches = new Map<string, Promise<FicheTechnique | null>>();

  const loadOnce = (ficheId: string) => {
    if (!fiches.has(ficheId)) fiches.set(ficheId, deps.loadFiche(ficheId).catch(() => null));
    return fiches.get(ficheId)!;
  };

  async function compute(ficheId: string, stack: string[]): Promise<SubRecipeCost> {
    if (stack.includes(ficheId)) {
      return { ficheId, title: "", unitPrice: null, unit: null, totalCost: null, complete: false, error: "cycle" };
    }
    if (stack.length > MAX_SUB_RECIPE_DEPTH) {
      return { ficheId, title: "", unitPrice: null, unit: null, totalCost: null, complete: false, error: "depth" };
    }
    const cached = results[ficheId];
    if (cached) return cached;

    const fiche = await loadOnce(ficheId);
    if (!fiche) {
      return { ficheId, title: "", unitPrice: null, unit: null, totalCost: null, complete: false, error: "missing" };
    }

    const lookup = await deps.buildPriceLookup(fiche.ingredients ?? []);
    let subRecipesComplete = true;
    const incompleteSubRecipes: IngredientLine[] = [];
    const priced: IngredientLine[] = [];
    for (const ingredient of fiche.ingredients ?? []) {
      if (ingredient.subFicheId) {
        const nested = await compute(ingredient.subFicheId, [...stack, ficheId]);
        if (!nested.complete) {
          subRecipesComplete = false;
          incompleteSubRecipes.push(ingredient);
        }
        priced.push(withPrice(ingredient, nested));
      } else {
        priced.push(withPrice(ingredient, lookup(ingredient)));
      }
    }

    const summary = computeFoodCostSummary(priced);
    const unitCost = computeFicheUnitCost(summary.total, fiche);
    const missing = [...new Set([...summary.incompleteIngredients, ...incompleteSubRecipes].map((i) => i.name || i.displayName || "?"))];
    const result: SubRecipeCost = {
      ficheId,
      title: fiche.title,
      unitPrice: unitCost?.unitPrice ?? null,
      unit: unitCost?.unit ?? null,
      totalCost: summary.total,
      complete: summary.complete && subRecipesComplete && unitCost != null,
      ...(missing.length ? { missing } : {}),
      safety: {
        allergens: fiche.allergens ?? [],
        validated: reviewState(fiche) === "validated",
        ingredients: fiche.ingredients ?? [],
      },
      ...(summary.total != null && unitCost == null ? { error: "no_yield" as const } : {}),
    };
    results[ficheId] = result;
    return result;
  }

  const rootStack = rootFicheId ? [rootFicheId] : [];
  for (const ficheId of collectSubFicheIds(ingredients)) {
    const result = await compute(ficheId, rootStack);
    results[ficheId] = result;
  }
  return results;
}
