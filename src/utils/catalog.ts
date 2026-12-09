// Catalogue fournisseurs vu depuis une fiche : retrouver le prix d'une ligne, et relier
// une ligne au produit du même nom. Sans appel réseau : l'application, l'import JSON et
// les scripts d'administration fournissent les listes eux-mêmes.

import type { IngredientLine } from "../types/fiche.ts";
import { normalizeName } from "./nameMatch.ts";

export type CatalogSupplier = { id: string; name: string };
export type CatalogProduct = {
  id: string;
  name: string;
  unitPrice: number | string | null;
  unit: string | null;
  supplierCode?: string | null;
};

export type PriceMatch = { unitPrice: number | null; unit: string | null; supplierCode: string | null };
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
