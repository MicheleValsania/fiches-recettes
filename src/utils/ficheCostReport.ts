// Coût d'une fiche tel que l'aperçu l'affiche, à partir d'une fonction de prix par ligne.
// Pur et sans appel réseau : utilisé par l'aperçu (FichePreview) et par l'API
// (server/costing.js, GET /api/fiches/:id/costing), pour que les deux donnent le même chiffre.

import type { FicheTechnique, IngredientLine, QtyUnit } from "../types/fiche.ts";
import { buildPriceIndexForIngredients, priceFromIndex, priceWithSubRecipes, type CatalogLoaders } from "./catalog.ts";
import {
  computeFicheUnitCost,
  computeFoodCostSummary,
  computeIngredientCost,
  computeSellingMetrics,
  ingredientCostIssue,
  type FoodCostSummary,
  type IngredientCostIssue,
  type SellingMetrics,
  type UnitCost,
} from "./costing.ts";
import { resolveSubRecipeCosts, type SubRecipeCost } from "./subRecipeCosts.ts";

export type LinePrice = { unitPrice: number | null; unit: string | null } | null;
export type PriceLookup = (ingredient: IngredientLine) => LinePrice;

/** Ligne avec le prix trouvé ; sans prix trouvé, la ligne reste telle qu'enregistrée. */
export function withLinePrice(ingredient: IngredientLine, price: LinePrice): IngredientLine {
  if (!price || price.unitPrice == null || !price.unit) return ingredient;
  return { ...ingredient, unitPrice: price.unitPrice, unitPriceUnit: price.unit as QtyUnit };
}

/** Coût affiché dans la colonne « Coût » : seulement pour une ligne dont le prix a été trouvé. */
export function lineCost(ingredient: IngredientLine, price: LinePrice): number | null {
  if (!price || price.unitPrice == null || !price.unit) return null;
  return computeIngredientCost(withLinePrice(ingredient, price));
}

export type FicheCostLine = {
  name: string;
  qty: string;
  supplier: string | null;
  subFicheId: string | null;
  notCosted: boolean;
  /** Prix trouvé (catalogue ou sous-recette), null sinon (la ligne garde alors son prix enregistré, s'il y en a un). */
  unitPrice: number | null;
  unit: string | null;
  cost: number | null;
  /** Pourquoi la ligne n'a pas de coût (null si elle en a un, ou si elle est « non chiffrée »). */
  issue: IngredientCostIssue | null;
};

/** Ligne de sous-recette chiffrée en partie : elle a un coût, mais sous-estimé. */
export type PartialSubRecipe = { name: string; subFicheId: string; missing: string[] };

export type FicheCostReport = {
  summary: FoodCostSummary;
  total: number | null;
  /** Toutes les lignes chiffrées (ou « non chiffrées ») et aucune sous-recette chiffrée en partie. */
  complete: boolean;
  /** Lignes au coût complet (une sous-recette chiffrée en partie ne compte pas). */
  calculatedCount: number;
  partialSubRecipes: PartialSubRecipe[];
  perPortion: number | null;
  /** Coût d'une unité du rendement (sous-recette), si la fiche en déclare un. */
  batchUnitCost: UnitCost | null;
  selling: SellingMetrics | null;
  lines: FicheCostLine[];
};

export function ficheCostReport(
  fiche: FicheTechnique,
  getPrice: PriceLookup,
  subRecipes: Record<string, SubRecipeCost> = {}
): FicheCostReport {
  const ingredients = fiche.ingredients ?? [];
  const prices = ingredients.map((ingredient) => getPrice(ingredient));
  const priced = ingredients.map((ingredient, index) => withLinePrice(ingredient, prices[index]));
  const summary = computeFoodCostSummary(priced);
  const total = summary.total;
  const portions = Number(fiche.portions);
  const perPortion = total != null && portions ? total / portions : null;
  const partialSubRecipes: PartialSubRecipe[] = [];
  ingredients.forEach((ingredient, index) => {
    const sub = ingredient.subFicheId ? subRecipes[ingredient.subFicheId] : undefined;
    if (!sub || sub.complete || computeIngredientCost(priced[index]) == null) return;
    partialSubRecipes.push({
      name: ingredient.name || ingredient.displayName || sub.title,
      subFicheId: sub.ficheId,
      missing: sub.missing ?? [],
    });
  });

  return {
    summary,
    total,
    complete: summary.complete && partialSubRecipes.length === 0,
    calculatedCount: summary.calculatedCount - partialSubRecipes.length,
    partialSubRecipes,
    perPortion,
    batchUnitCost: fiche.batchYieldUnit ? computeFicheUnitCost(total, fiche) : null,
    selling: computeSellingMetrics(perPortion, fiche.sellingPriceTtc, fiche.vatRatePct),
    lines: ingredients.map((ingredient, index) => {
      const price = prices[index];
      const found = price && price.unitPrice != null && price.unit ? price : null;
      // Même calcul que le total : la somme des lignes chiffrées donne `total`.
      const cost = computeIngredientCost(priced[index]);
      return {
        name: ingredient.name || ingredient.displayName || "",
        qty: ingredient.qty ?? "",
        supplier: ingredient.supplier?.trim() || null,
        subFicheId: ingredient.subFicheId ?? null,
        notCosted: Boolean(ingredient.notCosted),
        unitPrice: found?.unitPrice ?? null,
        unit: found?.unit ?? null,
        cost,
        issue: cost == null ? ingredientCostIssue(priced[index]) : null,
      };
    }),
  };
}

/** Accès aux données : l'application passe par l'API, le serveur lit la base. */
export type CostingLoaders = CatalogLoaders & {
  loadFiche: (ficheId: string) => Promise<FicheTechnique | null>;
};

/** Coût unitaire de chaque sous-recette citée par la fiche (sous-recettes imbriquées comprises). */
export function subRecipeCostsFor(target: FicheTechnique, loaders: CostingLoaders): Promise<Record<string, SubRecipeCost>> {
  return resolveSubRecipeCosts(
    target.ingredients ?? [],
    {
      loadFiche: (id) => loaders.loadFiche(id).catch(() => null),
      buildPriceLookup: async (ingredients) => {
        const index = await buildPriceIndexForIngredients(ingredients, loaders);
        return (ingredient) => priceFromIndex(index, ingredient);
      },
    },
    target.id
  );
}

/** Calcul complet d'une fiche : prix du catalogue, sous-recettes, puis le même rapport que l'aperçu. */
export async function costFiche(fiche: FicheTechnique, loaders: CostingLoaders) {
  const [index, subRecipes] = await Promise.all([
    buildPriceIndexForIngredients(fiche.ingredients ?? [], loaders),
    subRecipeCostsFor(fiche, loaders),
  ]);
  return {
    report: ficheCostReport(fiche, (ingredient) => priceWithSubRecipes(index, subRecipes, ingredient), subRecipes),
    subRecipes,
  };
}
