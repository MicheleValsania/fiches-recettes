import { useEffect, useEffectEvent, useState } from "react";

import type { FicheTechnique, IngredientLine } from "../types/fiche";
import { priceWithSubRecipes, type PriceIndex } from "../utils/catalog";
import { EMPTY_PRICE_INDEX, loadPriceIndex, loadSubRecipeCosts } from "../utils/ficheCosting";
import type { SubRecipeCost } from "../utils/subRecipeCosts";

/**
 * Prix de la fiche ouverte : index du catalogue (recalculé quand les lignes changent) et coûts
 * des sous-recettes (recalculés seulement quand les sous-recettes liées changent).
 */
const NO_SUB_RECIPE_COSTS: Record<string, SubRecipeCost> = {};

export function useFicheCosting(fiche: FicheTechnique) {
  const [priceIndex, setPriceIndex] = useState<PriceIndex>(EMPTY_PRICE_INDEX);
  const [subRecipeCosts, setSubRecipeCosts] = useState<Record<string, SubRecipeCost>>({});

  const readPriceIndex = useEffectEvent((ingredients: IngredientLine[]) => loadPriceIndex(ingredients));
  // Les coûts des sous-recettes ne dépendent pas des quantités de la fiche.
  const readSubRecipeCosts = useEffectEvent(() => loadSubRecipeCosts(fiche));
  const subFicheKey = fiche.ingredients.map((ing) => ing.subFicheId ?? "").join("|");
  const hasSubRecipes = subFicheKey.replace(/\|/g, "") !== "";

  useEffect(() => {
    let active = true;
    if (!hasSubRecipes) return; // aucun coût à calculer : voir subRecipeCosts plus bas
    (async () => {
      try {
        const next = await readSubRecipeCosts();
        if (active) setSubRecipeCosts(next);
      } catch {
        if (active) setSubRecipeCosts({});
      }
    })();
    return () => {
      active = false;
    };
  }, [subFicheKey, hasSubRecipes, fiche.id]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const next = await readPriceIndex(fiche.ingredients);
        if (active) setPriceIndex(next);
      } catch {
        if (active) setPriceIndex(EMPTY_PRICE_INDEX);
      }
    })();
    return () => {
      active = false;
    };
  }, [fiche.ingredients]);

  /** Relit les prix du catalogue (après une modification de tarif). */
  const rebuildPriceIndex = async (ingredients: IngredientLine[]) => setPriceIndex(await loadPriceIndex(ingredients));

  // Sans sous-recette, aucun coût : pas de valeurs restées d'une fiche précédente.
  const costs = hasSubRecipes ? subRecipeCosts : NO_SUB_RECIPE_COSTS;
  const getPriceForIngredient = (ing: IngredientLine) => priceWithSubRecipes(priceIndex, costs, ing);

  return { subRecipeCosts: costs, getPriceForIngredient, rebuildPriceIndex };
}
