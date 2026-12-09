// Import des tarifs fournisseurs (CSV) : regroupe les lignes, rattache chaque fournisseur et
// chaque produit à l'existant (identique, ou ressemblant après confirmation), puis enregistre.
// Sans appel réseau direct : l'application fournit l'API et la fenêtre de confirmation.

import { t, type Lang } from "../i18n.ts";
import type { SupplierCsvItem } from "./csvImport.ts";
import { looksSimilar, normalizeName as normalize } from "./nameMatch.ts";

type SupplierLike = { id: string; name: string };
type ProductLike = {
  id: string;
  name: string;
  supplierCode: string | null;
  sourcePrice: number | string | null;
  sourceUnit: string | null;
  unitPrice: number | string | null;
  unit: string | null;
};

export type CsvImportDeps<S extends SupplierLike, P extends ProductLike> = {
  listSuppliers: () => Promise<S[]>;
  listSupplierProducts: (supplierId: string) => Promise<P[]>;
  upsertSupplier: (name: string) => Promise<S>;
  upsertSupplierProduct: (
    supplierId: string,
    name: string,
    supplierCode: string | null,
    sourcePrice: number | null,
    sourceUnit: string | null,
    unitPrice: number | null,
    unit: string | null,
    priceSource: "csv"
  ) => Promise<P>;
  /** Question oui / non à la personne (window.confirm dans l'application). */
  confirm: (message: string) => boolean;
};

export type CsvImportResult = { imported: number; suppliers: number; notes: string };

/** Texte d'un fichier : UTF-8, ou Windows-1252 quand l'UTF-8 donne des caractères cassés (Excel). */
export async function readFileText(file: Blob): Promise<string> {
  const buffer = await file.arrayBuffer();
  const utf8 = new TextDecoder("utf-8").decode(buffer);
  if (/[ÃÂ�]/.test(utf8)) {
    try {
      return new TextDecoder("windows-1252").decode(buffer);
    } catch {
      return utf8;
    }
  }
  return utf8;
}

/** Une ligne par produit et fournisseur : les valeurs des lignes suivantes complètent ou remplacent. */
export function mergeCsvRows(items: SupplierCsvItem[]): SupplierCsvItem[] {
  const merged = new Map<string, SupplierCsvItem>();
  for (const item of items) {
    const key = `${normalize(item.supplier)}::${normalize(item.product)}`;
    const previous = merged.get(key);
    if (!previous) {
      merged.set(key, item);
      continue;
    }
    merged.set(key, {
      supplier: previous.supplier,
      product: previous.product,
      supplierCode: item.supplierCode ?? previous.supplierCode,
      sourcePrice: item.sourcePrice ?? previous.sourcePrice,
      sourceUnit: item.sourceUnit ?? previous.sourceUnit,
      unitPrice: item.unitPrice ?? previous.unitPrice,
      unit: item.unit ?? previous.unit,
    });
  }
  return Array.from(merged.values());
}

const toNumber = (value: number | string | null | undefined) => (value == null ? null : Number(value));

/** Enregistre les lignes ; demande confirmation pour un nom seulement ressemblant. */
export async function importSupplierCsvItems<S extends SupplierLike, P extends ProductLike>(
  rows: SupplierCsvItem[],
  deps: CsvImportDeps<S, P>,
  lang: Lang
): Promise<CsvImportResult> {
  const existingSuppliers = await deps.listSuppliers();
  const suppliersByKey = new Map<string, S>();
  for (const s of existingSuppliers) suppliersByKey.set(normalize(s.name), s);

  const uniqueItems = mergeCsvRows(rows);
  const uniqueSuppliers = Array.from(new Set(uniqueItems.map((item) => item.supplier.trim()).filter(Boolean)));

  const supplierImportCount = new Map<string, number>();
  for (const item of uniqueItems) {
    const key = normalize(item.supplier);
    supplierImportCount.set(key, (supplierImportCount.get(key) ?? 0) + 1);
  }

  // Fournisseurs : existant identique, existant ressemblant (si la personne le confirme), sinon nouveau.
  const supplierMap = new Map<string, S>();
  const supplierChoice = new Map<string, S | null>();
  let supplierApplyAll: boolean | null = null;
  let supplierApplyAllLabel = "";

  for (const name of uniqueSuppliers) {
    const key = normalize(name);
    const existing = suppliersByKey.get(key);
    if (existing) {
      supplierMap.set(key, existing);
      continue;
    }

    const similar = existingSuppliers.find((candidate) => looksSimilar(name, candidate.name, "supplier")) ?? null;
    if (similar) {
      if (!supplierChoice.has(key)) {
        let useExisting: boolean;
        if (supplierApplyAll !== null) {
          useExisting = supplierApplyAll;
        } else {
          const count = supplierImportCount.get(key) ?? 0;
          useExisting = deps.confirm(t(lang, "confirm.importSupplierSimilar", { existing: similar.name, incoming: name, count }));
          if (deps.confirm(t(lang, "confirm.importSupplierApplyAll"))) {
            supplierApplyAll = useExisting;
            supplierApplyAllLabel = useExisting
              ? t(lang, "status.importSupplierUseExistingAll")
              : t(lang, "status.importSupplierCreateAll");
          }
        }
        supplierChoice.set(key, useExisting ? similar : null);
      }
      const chosen = supplierChoice.get(key);
      if (chosen) {
        supplierMap.set(key, chosen);
        continue;
      }
    }

    const created = await deps.upsertSupplier(name);
    supplierMap.set(key, created);
    supplierMap.set(normalize(created.name), created);
  }

  // Produits : même nom (sans casse) → ce produit ; ressemblant → au choix ; les valeurs absentes
  // de la ligne gardent celles du produit existant.
  const productsCache = new Map<string, P[]>();
  const productChoice = new Map<string, { useExisting: boolean; existingName?: string }>();
  let productApplyAll: boolean | null = null;
  let productApplyAllLabel = "";

  let imported = 0;
  for (const item of uniqueItems) {
    const supplier = supplierMap.get(normalize(item.supplier));
    if (!supplier) continue;

    if (!productsCache.has(supplier.id)) productsCache.set(supplier.id, await deps.listSupplierProducts(supplier.id));
    const existingProducts = productsCache.get(supplier.id) || [];
    const productKey = normalize(item.product);
    const existingProduct = existingProducts.find((p) => normalize(p.name) === productKey);

    let productNameToUse = item.product;
    if (existingProduct && existingProduct.name !== item.product) {
      productNameToUse = existingProduct.name;
    } else {
      const similarProduct = existingProducts.find((p) => looksSimilar(item.product, p.name, "product"));
      if (similarProduct) {
        const choiceKey = `${supplier.id}::${productKey}`;
        if (!productChoice.has(choiceKey)) {
          let useExisting: boolean;
          if (productApplyAll !== null) {
            useExisting = productApplyAll;
          } else {
            useExisting = deps.confirm(
              t(lang, "confirm.importProductSimilar", {
                supplier: supplier.name,
                existing: similarProduct.name,
                incoming: item.product,
                price: item.unitPrice ?? "-",
                unit: item.unit ?? "",
              })
            );
            if (deps.confirm(t(lang, "confirm.importProductApplyAll"))) {
              productApplyAll = useExisting;
              productApplyAllLabel = useExisting
                ? t(lang, "status.importProductUpdateAll")
                : t(lang, "status.importProductCreateAll");
            }
          }
          productChoice.set(choiceKey, { useExisting, existingName: similarProduct.name });
        }
        const choice = productChoice.get(choiceKey);
        if (choice?.useExisting && choice.existingName) productNameToUse = choice.existingName;
      }
    }

    const existingByName = existingProducts.find((p) => normalize(p.name) === normalize(productNameToUse));
    const created = await deps.upsertSupplierProduct(
      supplier.id,
      productNameToUse,
      item.supplierCode ?? existingByName?.supplierCode ?? null,
      item.sourcePrice ?? toNumber(existingByName?.sourcePrice),
      item.sourceUnit ?? existingByName?.sourceUnit ?? null,
      item.unitPrice ?? toNumber(existingByName?.unitPrice),
      item.unit ?? existingByName?.unit ?? null,
      "csv"
    );
    if (created && productsCache.has(supplier.id)) {
      const next = (productsCache.get(supplier.id) || []).filter((p) => p.id !== created.id);
      next.push(created);
      productsCache.set(supplier.id, next);
    }
    imported += 1;
  }

  return {
    imported,
    suppliers: uniqueSuppliers.length,
    notes: [supplierApplyAllLabel, productApplyAllLabel].filter(Boolean).join(" "),
  };
}
