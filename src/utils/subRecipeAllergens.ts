// Allergènes des sous-recettes (tous niveaux) comparés à ceux de la fiche ouverte.
// Un avertissement seulement : rien n'est coché à la place de la personne, rien ne bloque la validation.

import type { FicheTechnique, IngredientLine } from "../types/fiche.ts";
import { ALLERGENS, findAllergen, unknownAllergens } from "./allergens.ts";
import { normalizeName } from "./nameMatch.ts";
import { INTERNAL_SUPPLIER } from "./subRecipeConversion.ts";
import type { SubRecipeCost } from "./subRecipeCosts.ts";

/**
 * Pourquoi l'absence d'avertissement ne suffit pas pour cette base :
 * pas validée, texte d'allergène non reconnu, fiche illisible, ou simple produit du fournisseur « Interne ».
 */
export type UncheckedReason = "not_validated" | "unknown_text" | "unreadable" | "internal_product";
export type SubRecipeAllergens = {
  /** Les sous-recettes sont encore en cours de lecture (ou leur lecture a échoué). */
  pending: boolean;
  missing: Array<{ id: string; sources: string[] }>;
  unchecked: Array<{ name: string; reason: UncheckedReason }>;
};

const lineName = (line: Pick<IngredientLine, "name" | "displayName">) => line.name?.trim() || line.displayName?.trim() || "?";

export function compareSubRecipeAllergens(
  fiche: Pick<FicheTechnique, "id" | "allergens" | "ingredients">,
  subRecipes: Record<string, SubRecipeCost>
): SubRecipeAllergens {
  const declared = new Set(fiche.allergens.map((text) => findAllergen(text)?.id));
  const sources = new Map<string, Set<string>>();
  const unchecked = new Map<string, UncheckedReason>();
  const seen = new Set<string>();
  let pending = false;

  const visit = (lines: IngredientLine[], top: boolean) => {
    for (const line of lines) {
      const id = line.subFicheId?.trim();
      if (!id) {
        if (normalizeName(line.supplier ?? "") === normalizeName(INTERNAL_SUPPLIER)) unchecked.set(lineName(line), "internal_product");
        continue;
      }
      if (seen.has(id)) continue;
      seen.add(id);
      const base = subRecipes[id];
      if (!base && top) {
        pending = true;
        continue;
      }
      if (!base?.safety) {
        unchecked.set(lineName(line), "unreadable");
        continue;
      }
      const name = base.title.trim() || lineName(line);
      for (const text of base.safety.allergens) {
        const allergen = findAllergen(text);
        if (!allergen || declared.has(allergen.id)) continue;
        sources.set(allergen.id, (sources.get(allergen.id) ?? new Set()).add(name));
      }
      if (unknownAllergens(base.safety.allergens).length) unchecked.set(name, "unknown_text");
      else if (!base.safety.validated) unchecked.set(name, "not_validated");
      visit(base.safety.ingredients, false);
    }
  };
  visit(fiche.ingredients, true);

  return {
    pending,
    missing: ALLERGENS.flatMap(({ id }) => (sources.has(id) ? [{ id, sources: [...sources.get(id)!] }] : [])),
    unchecked: [...unchecked].map(([name, reason]) => ({ name, reason })),
  };
}
