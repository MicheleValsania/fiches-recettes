// Coûts d'une fiche avec l'API de l'application : index des prix et coûts des sous-recettes.

import type { FicheTechnique, IngredientLine } from "../types/fiche";
import { buildPriceIndexForIngredients, type PriceIndex } from "./catalog";
import { loadFicheFromDb } from "./db";
import { subRecipeCostsFor } from "./ficheCostReport";
import type { SubRecipeCost } from "./subRecipeCosts";
import { listSupplierProducts, listSuppliers } from "./suppliers";

export const EMPTY_PRICE_INDEX: PriceIndex = { byProductId: {}, bySupplierKey: {} };

export const loadPriceIndex = (ingredients: IngredientLine[]) =>
  buildPriceIndexForIngredients(ingredients, { listSuppliers, listSupplierProducts });

/** Coût unitaire de chaque sous-recette citée par la fiche (sous-recettes imbriquées comprises). */
export const loadSubRecipeCosts = (target: FicheTechnique): Promise<Record<string, SubRecipeCost>> =>
  subRecipeCostsFor(target, { listSuppliers, listSupplierProducts, loadFiche: loadFicheFromDb });
