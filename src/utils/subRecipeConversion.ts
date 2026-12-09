// Préparations de base saisies comme produits d'un fournisseur « Interne » (prix tapé à la main)
// alors que leur fiche existe : on les remplace par la sous-fiche, dont le coût suit la recette.
//
// Une ligne n'est convertie que si le coût calculé par la sous-fiche est complet et s'applique
// à la quantité de la ligne (sinon le food cost de la fiche serait perdu). Tout le reste est
// expliqué, sans rien modifier. Utilisé par scripts/sub-recipes.mjs.

import type { FicheTechnique, IngredientLine } from "../types/fiche.ts";
import { buildPriceIndex, priceFromIndex, type CatalogProduct, type CatalogSupplier } from "./catalog.ts";
import { computeIngredientCost, ingredientCostIssue, parseQtyUnit } from "./costing.ts";
import { normalizeName } from "./nameMatch.ts";
import { resolveSubRecipeCosts, type SubRecipeCost } from "./subRecipeCosts.ts";

export const INTERNAL_SUPPLIER = "Interne";

export type ConversionStatus =
  | { code: "ok" }
  | { code: "noFiche" }
  | { code: "severalFiches"; count: number }
  | { code: "subRecipe"; error: NonNullable<SubRecipeCost["error"]> }
  | { code: "incomplete"; missing: string[] }
  | { code: "unitMismatch"; qty: string; costUnit: string | null };

export type ConversionItem = {
  ficheId: string;
  ficheTitle: string;
  ingredient: string;
  qty: string;
  subFicheId?: string;
  subFicheTitle?: string;
  /** Coût de la ligne avec le prix « Interne » actuel, puis avec la sous-fiche. */
  before: number | null;
  after: number | null;
  status: ConversionStatus;
};

export type ProductWithSupplier = CatalogProduct & { supplierId: string };

function withPrice(line: IngredientLine, price: { unitPrice: number | null; unit: string | null } | null): IngredientLine {
  const unit = parseQtyUnit(price?.unit);
  if (!price || price.unitPrice == null || !unit) return { ...line, unitPrice: undefined, unitPriceUnit: undefined };
  return { ...line, unitPrice: price.unitPrice, unitPriceUnit: unit };
}

/** La ligne devenue sous-fiche, comme le bouton « Utiliser une sous-recette » de la fiche. */
export function asSubRecipeLine(line: IngredientLine, target: Pick<FicheTechnique, "id" | "title">): IngredientLine {
  const next: IngredientLine = {
    ...line,
    subFicheId: target.id,
    name: target.title,
    displayName: !line.displayName || line.displayName === line.name ? target.title : line.displayName,
  };
  for (const key of ["supplier", "supplierId", "supplierProductId", "supplierCode", "unitPrice", "unitPriceUnit", "yieldPct"] as const) {
    delete next[key];
  }
  return next;
}

/**
 * Prépare la conversion pour les fiches d'un établissement. Les fiches sont traitées dans l'ordre
 * et chaque conversion acceptée est prise en compte pour les suivantes : une sous-fiche qui
 * deviendrait circulaire est donc refusée.
 */
export async function planSubRecipeConversion(
  fiches: FicheTechnique[],
  suppliers: CatalogSupplier[],
  products: ProductWithSupplier[]
): Promise<{ items: ConversionItem[]; changed: FicheTechnique[] }> {
  const internalKey = normalizeName(INTERNAL_SUPPLIER);
  const internalIds = new Set(suppliers.filter((s) => normalizeName(s.name) === internalKey).map((s) => s.id));
  const index = buildPriceIndex(
    suppliers.map((supplier) => ({
      supplierId: supplier.id,
      supplier,
      products: products.filter((p) => p.supplierId === supplier.id),
    }))
  );
  const byTitle = new Map<string, FicheTechnique[]>();
  for (const fiche of fiches) {
    const key = normalizeName(fiche.title ?? "");
    if (!key) continue;
    byTitle.set(key, [...(byTitle.get(key) ?? []), fiche]);
  }

  const working = new Map(fiches.map((f) => [f.id, f]));
  const deps = {
    loadFiche: async (id: string) => working.get(id) ?? null,
    buildPriceLookup: async () => (line: IngredientLine) => priceFromIndex(index, line),
  };
  // La fiche `from` utilise-t-elle `to`, directement ou par ses sous-fiches ?
  const uses = (from: string, to: string, seen = new Set<string>()): boolean => {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return (working.get(from)?.ingredients ?? []).some((l) => l.subFicheId && uses(l.subFicheId, to, seen));
  };
  const isInternal = (line: IngredientLine) =>
    line.supplierId ? internalIds.has(line.supplierId) : normalizeName(line.supplier ?? "") === internalKey;

  const items: ConversionItem[] = [];
  const changedIds = new Set<string>();

  for (const original of fiches) {
    for (let i = 0; i < (original.ingredients ?? []).length; i += 1) {
      const fiche = working.get(original.id)!;
      const line = fiche.ingredients[i];
      if (!line || line.subFicheId !== undefined || !line.name?.trim() || !isInternal(line)) continue;

      const base = {
        ficheId: fiche.id,
        ficheTitle: fiche.title,
        ingredient: line.name,
        qty: line.qty ?? "",
        before: computeIngredientCost(withPrice(line, priceFromIndex(index, line))),
        after: null,
      };
      const targets = (byTitle.get(normalizeName(line.name)) ?? []).filter((f) => f.id !== fiche.id);
      if (targets.length !== 1) {
        items.push({
          ...base,
          status: targets.length ? { code: "severalFiches", count: targets.length } : { code: "noFiche" },
        });
        continue;
      }

      const target = targets[0];
      if (uses(target.id, fiche.id)) {
        items.push({ ...base, subFicheId: target.id, subFicheTitle: target.title, status: { code: "subRecipe", error: "cycle" } });
        continue;
      }
      const converted = asSubRecipeLine(line, target);
      const cost = (await resolveSubRecipeCosts([converted], deps, fiche.id))[target.id];
      const priced = withPrice(converted, cost ?? null);
      const after = computeIngredientCost(priced);
      const item = { ...base, subFicheId: target.id, subFicheTitle: target.title, after };

      if (!cost || cost.error) {
        items.push({ ...item, status: { code: "subRecipe", error: cost?.error ?? "missing" } });
      } else if (!cost.complete) {
        items.push({ ...item, status: { code: "incomplete", missing: cost.missing ?? [] } });
      } else if (after == null || ingredientCostIssue(priced)) {
        items.push({ ...item, status: { code: "unitMismatch", qty: line.qty ?? "", costUnit: cost.unit } });
      } else {
        items.push({ ...item, status: { code: "ok" } });
        const ingredients = [...fiche.ingredients];
        ingredients[i] = converted;
        working.set(fiche.id, { ...fiche, ingredients });
        changedIds.add(fiche.id);
      }
    }
  }

  return { items, changed: [...changedIds].map((id) => working.get(id)!) };
}
