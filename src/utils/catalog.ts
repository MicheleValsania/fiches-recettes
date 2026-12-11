// Catalogue fournisseurs vu depuis une fiche : retrouver le prix d'une ligne, et relier
// une ligne au produit du même nom. Sans appel réseau : l'application, l'import JSON et
// les scripts d'administration fournissent les listes eux-mêmes.

import type { IngredientLine } from "../types/fiche.ts";
import { normalizeName } from "./nameMatch.ts";
import type { SubRecipeCost } from "./subRecipeCosts.ts";

export type CatalogSupplier = { id: string; name: string };
export type CatalogProduct = {
  id: string;
  name: string;
  unitPrice: number | string | null;
  unit: string | null;
  supplierCode?: string | null;
};

export type PriceMatch = {
  unitPrice: number | null;
  unit: string | null;
  supplierCode: string | null;
  /** Produit du catalogue trouvé (absent pour le prix d'une sous-recette). */
  productId?: string;
};
export type PriceIndex = {
  byProductId: Record<string, PriceMatch>;
  bySupplierKey: Record<string, PriceMatch>;
};

/** Index des prix : par id de produit, par « id fournisseur::nom » et par « nom fournisseur::nom ». */
export function buildPriceIndex(
  entries: Array<{ supplierId: string; supplier?: CatalogSupplier; products: CatalogProduct[] }>
): PriceIndex {
  const byProductId: Record<string, PriceMatch> = {};
  const bySupplierKey: Record<string, PriceMatch> = {};
  for (const { supplierId, supplier, products } of entries) {
    for (const p of products) {
      const info = {
        unitPrice: p.unitPrice == null ? null : Number(p.unitPrice),
        unit: p.unit ?? null,
        supplierCode: p.supplierCode ?? null,
        productId: p.id,
      };
      byProductId[p.id] = info;
      bySupplierKey[`${supplierId}::${normalizeName(p.name)}`] = info;
      if (supplier) bySupplierKey[`${normalizeName(supplier.name)}::${normalizeName(p.name)}`] = info;
    }
  }
  return { byProductId, bySupplierKey };
}

/** Prix d'une ligne : par le produit relié, sinon par le fournisseur et le nom. */
export function priceFromIndex(index: PriceIndex, ing: IngredientLine): PriceMatch | null {
  if (ing.supplierProductId && index.byProductId[ing.supplierProductId]) {
    return index.byProductId[ing.supplierProductId];
  }
  if (ing.supplierId) return index.bySupplierKey[`${ing.supplierId}::${normalizeName(ing.name)}`] || null;
  if (ing.supplier) return index.bySupplierKey[`${normalizeName(ing.supplier)}::${normalizeName(ing.name)}`] || null;
  return null;
}

export type CatalogLoaders = {
  listSuppliers: () => Promise<CatalogSupplier[]>;
  listSupplierProducts: (supplierId: string) => Promise<CatalogProduct[]>;
};

/** Index des prix limité aux fournisseurs cités par ces lignes (par id ou par nom). */
export async function buildPriceIndexForIngredients(
  ingredients: IngredientLine[],
  { listSuppliers, listSupplierProducts }: CatalogLoaders
): Promise<PriceIndex> {
  const supplierIds = new Set<string>();
  const supplierNames = new Set<string>();
  for (const ing of ingredients) {
    if (ing.supplierId) supplierIds.add(ing.supplierId);
    else if (ing.supplier?.trim()) supplierNames.add(normalizeName(ing.supplier));
  }
  if (supplierIds.size === 0 && supplierNames.size === 0) return { byProductId: {}, bySupplierKey: {} };

  const suppliers = await listSuppliers();
  const byName = new Map(suppliers.map((s) => [normalizeName(s.name), s]));
  for (const name of supplierNames) {
    const match = byName.get(name);
    if (match) supplierIds.add(match.id);
  }

  const entries = [];
  for (const id of supplierIds) {
    entries.push({ supplierId: id, supplier: suppliers.find((s) => s.id === id), products: await listSupplierProducts(id) });
  }
  return buildPriceIndex(entries);
}

/** Prix d'une ligne : coût unitaire de la sous-recette, sinon prix du catalogue. */
export function priceWithSubRecipes(
  index: PriceIndex,
  subCosts: Record<string, SubRecipeCost>,
  ing: IngredientLine
): PriceMatch | null {
  if (ing.subFicheId) {
    const cost = subCosts[ing.subFicheId];
    return cost ? { unitPrice: cost.unitPrice, unit: cost.unit, supplierCode: null } : null;
  }
  return priceFromIndex(index, ing);
}

/**
 * Relie au catalogue les lignes qui ne le sont pas : fournisseur retrouvé par son id ou son nom,
 * produit retrouvé par son nom. Une ligne sans correspondance reste telle quelle.
 */
export async function linkIngredientsToCatalog(
  ingredients: IngredientLine[],
  suppliers: CatalogSupplier[],
  loadProducts: (supplierId: string) => Promise<CatalogProduct[]>
): Promise<IngredientLine[]> {
  const supplierByName = new Map(suppliers.map((s) => [normalizeName(s.name), s]));
  const cache = new Map<string, Promise<CatalogProduct[]>>();
  const productsOf = (id: string) => {
    if (!cache.has(id)) cache.set(id, loadProducts(id));
    return cache.get(id)!;
  };

  return Promise.all(
    ingredients.map(async (ing) => {
      if (ing.subFicheId !== undefined || !ing.name.trim()) return ing;
      const supplier = ing.supplierId
        ? suppliers.find((s) => s.id === ing.supplierId)
        : ing.supplier
          ? supplierByName.get(normalizeName(ing.supplier))
          : undefined;
      if (!supplier) return ing;
      const match = (await productsOf(supplier.id)).find((p) => normalizeName(p.name) === normalizeName(ing.name));
      if (!match) return ing;
      return { ...ing, supplierId: supplier.id, supplierProductId: match.id };
    })
  );
}
