import { API_BASE, apiFetch } from "./apiBase";

export type Supplier = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

export type SupplierProduct = {
  id: string;
  supplierId: string;
  name: string;
  supplierCode: string | null;
  sourcePrice: number | null;
  sourceUnit: string | null;
  unitPrice: number | null;
  unit: string | null;
  updatedAt: string;
};

export async function listSuppliers(): Promise<Supplier[]> {
  const res = await apiFetch(`${API_BASE}/suppliers`);
  if (!res.ok) throw new Error("Errore lista fornitori");
  return res.json();
}

export async function upsertSupplier(name: string): Promise<Supplier> {
  const res = await apiFetch(`${API_BASE}/suppliers`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) throw new Error("Errore salvataggio fornitore");
  return res.json();
}

export async function listSupplierProducts(supplierId: string): Promise<SupplierProduct[]> {
  const res = await apiFetch(`${API_BASE}/suppliers/${supplierId}/products`);
  if (!res.ok) throw new Error("Errore lista prodotti fornitore");
  return res.json();
}

export type PriceSource = "manual" | "csv";

export async function upsertSupplierProduct(
  supplierId: string,
  name: string,
  supplierCode: string | null,
  sourcePrice: number | null,
  sourceUnit: string | null,
  unitPrice: number | null,
  unit: string | null,
  priceSource: PriceSource = "manual"
): Promise<SupplierProduct> {
  const res = await apiFetch(`${API_BASE}/suppliers/${supplierId}/products`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, supplierCode, sourcePrice, sourceUnit, unitPrice, unit, priceSource }),
  });
  if (!res.ok) throw new Error("Errore salvataggio prodotto fornitore");
  return res.json();
}

export async function updateSupplierProduct(
  supplierId: string,
  productId: string,
  supplierCode: string | null,
  sourcePrice: number | null,
  sourceUnit: string | null,
  unitPrice: number | null,
  unit: string | null
): Promise<SupplierProduct> {
  const res = await apiFetch(`${API_BASE}/suppliers/${supplierId}/products/${productId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ supplierCode, sourcePrice, sourceUnit, unitPrice, unit }),
  });
  if (!res.ok) throw new Error("Errore aggiornamento prodotto");
  return res.json();
}

export async function renameSupplier(supplierId: string, name: string): Promise<Supplier> {
  const res = await apiFetch(`${API_BASE}/suppliers/${supplierId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (res.status === 409) throw new Error("Nome fornitore già esistente");
  if (!res.ok) throw new Error("Errore aggiornamento fornitore");
  return res.json();
}

export async function renameSupplierProduct(
  supplierId: string,
  productId: string,
  name: string
): Promise<SupplierProduct> {
  const res = await apiFetch(`${API_BASE}/suppliers/${supplierId}/products/${productId}/name`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (res.status === 409) throw new Error("Nome prodotto già esistente");
  if (!res.ok) throw new Error("Errore rinomina prodotto");
  return res.json();
}

export async function deleteSupplier(supplierId: string): Promise<void> {
  const res = await apiFetch(`${API_BASE}/suppliers/${supplierId}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error("Errore eliminazione fornitore");
}

export async function deleteSupplierProduct(supplierId: string, productId: string): Promise<void> {
  const res = await apiFetch(`${API_BASE}/suppliers/${supplierId}/products/${productId}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error("Errore eliminazione prodotto");
}

export type MergeResult = {
  fichesUpdated: number;
  productsMoved?: number;
  productsMerged?: number;
  historyMoved?: number;
};

async function postMerge(path: string, into: string): Promise<MergeResult> {
  const res = await apiFetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ into }),
  });
  if (!res.ok) throw new Error("Fusion échouée");
  return res.json();
}

/** Fusionne le fournisseur `supplierId` dans `into` (produits, historique et fiches suivent). */
export const mergeSupplier = (supplierId: string, into: string) => postMerge(`/suppliers/${supplierId}/merge`, into);

/** Fusionne un produit dans un autre produit du même fournisseur. */
export const mergeSupplierProduct = (supplierId: string, productId: string, into: string) =>
  postMerge(`/suppliers/${supplierId}/products/${productId}/merge`, into);

export type PriceChange = {
  id: string;
  productId: string;
  productName: string;
  supplierId: string;
  supplierName: string;
  previousUnitPrice: number | string | null;
  unitPrice: number | string | null;
  unit: string | null;
  changePct: number | string | null;
  source: "manual" | "csv" | "cookops";
  documentRef: string | null;
  effectiveDate: string | null;
  flagged: boolean;
  acknowledgedAt: string | null;
  createdAt: string;
  affectedFiches: number;
};

export async function listPriceChanges(pendingOnly: boolean): Promise<PriceChange[]> {
  const res = await apiFetch(`${API_BASE}/price-changes?pending=${pendingOnly ? "true" : "false"}&limit=100`);
  if (!res.ok) throw new Error("Errore variazioni prezzi");
  return res.json();
}

export async function acknowledgePriceChange(changeId: string): Promise<void> {
  const res = await apiFetch(`${API_BASE}/price-changes/${changeId}/acknowledge`, { method: "POST" });
  if (!res.ok) throw new Error("Errore conferma variazione prezzo");
}

export type PriceHistoryEntry = {
  id: string;
  previousUnitPrice: number | string | null;
  previousUnit: string | null;
  unitPrice: number | string | null;
  unit: string | null;
  changePct: number | string | null;
  source: "manual" | "csv" | "cookops";
  sourceUnitPrice: number | string | null;
  sourceUnit: string | null;
  documentRef: string | null;
  effectiveDate: string | null;
  flagged: boolean;
  acknowledgedAt: string | null;
  createdAt: string;
};

export async function getPriceHistory(supplierId: string, productId: string): Promise<PriceHistoryEntry[]> {
  const res = await apiFetch(`${API_BASE}/suppliers/${supplierId}/products/${productId}/price-history`);
  if (!res.ok) throw new Error("Errore storico prezzi");
  return res.json();
}
