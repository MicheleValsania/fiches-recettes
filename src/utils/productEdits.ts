// Saisie des produits d'un fournisseur : les champs sont du texte jusqu'à l'enregistrement.

import type { SupplierProduct } from "./suppliers";

/** Valeurs en cours de saisie d'un produit (texte des champs). */
export type ProductEdit = {
  name: string;
  supplierCode: string;
  sourcePrice: string;
  sourceUnit: string;
  unitPrice: string;
  unit: string;
};

export const productEditFrom = (p: SupplierProduct): ProductEdit => ({
  name: p.name,
  supplierCode: p.supplierCode ?? "",
  sourcePrice: p.sourcePrice == null ? "" : String(p.sourcePrice),
  sourceUnit: p.sourceUnit ?? "",
  unitPrice: p.unitPrice == null ? "" : String(p.unitPrice),
  unit: p.unit ?? "",
});

/** Nouveau produit en cours de saisie. */
export type NewProductDraft = {
  code: string;
  name: string;
  sourcePrice: string;
  sourceUnit: string;
  price: string;
  unit: string;
};

export const EMPTY_NEW_PRODUCT: NewProductDraft = { code: "", name: "", sourcePrice: "", sourceUnit: "", price: "", unit: "" };
