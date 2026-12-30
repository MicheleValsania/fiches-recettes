import { useMemo, type Dispatch, type RefObject, type SetStateAction } from "react";

import { t, type Lang } from "../i18n";
import type { NewProductDraft, ProductEdit } from "../utils/productEdits";
import type { SupplierProduct } from "../utils/suppliers";
import { GuideLink } from "./LegalLinks";
import PriceHistory from "./PriceHistory";

const UNIT_OPTIONS: Array<[string, string]> = [
  ["kg", "EUR/kg"],
  ["g", "EUR/g"],
  ["l", "EUR/l"],
  ["ml", "EUR/ml"],
  ["cl", "EUR/cl"],
  ["pc", "EUR/pz"],
];

type Props = {
  lang: Lang;
  products: SupplierProduct[];
  busy: boolean;
  nameEdit: string;
  onNameEditChange: (value: string) => void;
  onRename: (name: string) => void;
  query: string;
  onQueryChange: (value: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  newProduct: NewProductDraft;
  onNewProductChange: (patch: Partial<NewProductDraft>) => void;
  onAddProduct: () => void;
  edits: Record<string, ProductEdit>;
  setEdits: Dispatch<SetStateAction<Record<string, ProductEdit>>>;
  onUpdateProduct: (
    productId: string,
    supplierCode: string | null,
    sourcePrice: number | null,
    sourceUnit: string | null,
    price: number | null,
    unit: string | null
  ) => void;
  onSaveProduct: (product: SupplierProduct) => void;
  openHistory: Record<string, boolean>;
  setOpenHistory: Dispatch<SetStateAction<Record<string, boolean>>>;
  canMerge: boolean;
  onMergeProduct: (product: SupplierProduct) => void;
  onDeleteProduct: (productId: string) => void;
  onExportOrderPdf: () => void;
  onBack: () => void;
};

/** Écran d'un fournisseur : son nom, ses produits, leurs prix et leur historique. */
export function SupplierDetailPage({
  lang,
  products,
  busy,
  nameEdit,
  onNameEditChange,
  onRename,
  query,
  onQueryChange,
  searchRef,
  newProduct,
  onNewProductChange,
  onAddProduct,
  edits,
  setEdits,
  onUpdateProduct,
  onSaveProduct,
  openHistory,
  setOpenHistory,
  canMerge,
  onMergeProduct,
  onDeleteProduct,
  onExportOrderPdf,
  onBack,
}: Props) {
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return products;
    return products.filter((p) => p.name.toLowerCase().includes(q));
  }, [products, query]);

  // Un champ modifié : les autres gardent leur saisie (le nom reprend celui du produit s'il n'y en a pas).
  const editField = (product: SupplierProduct, field: keyof ProductEdit, value: string) =>
    setEdits((prev) => ({
      ...prev,
      [product.id]: {
        name: prev[product.id]?.name ?? product.name,
        supplierCode: prev[product.id]?.supplierCode ?? "",
        sourcePrice: prev[product.id]?.sourcePrice ?? "",
        sourceUnit: prev[product.id]?.sourceUnit ?? "",
        unitPrice: prev[product.id]?.unitPrice ?? "",
        unit: prev[product.id]?.unit ?? "",
        [field]: value,
      },
    }));

  // En quittant un champ de code, prix ou unité : enregistrement immédiat.
  const commit = (productId: string) => {
    const edit = edits[productId];
    const supplierCode = edit?.supplierCode?.trim() ? edit.supplierCode.trim() : null;
    const sourcePrice = edit?.sourcePrice === "" ? null : Number(edit?.sourcePrice);
    const sourceUnit = edit?.sourceUnit ? edit.sourceUnit : null;
    const price = edit?.unitPrice === "" ? null : Number(edit?.unitPrice);
    const unit = edit?.unit ? edit.unit : null;
    onUpdateProduct(productId, supplierCode, sourcePrice, sourceUnit, price, unit);
  };

  const unitOptions = (emptyLabel: string) => (
    <>
      <option value="">{emptyLabel}</option>
      {UNIT_OPTIONS.map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </>
  );

  const missingCodes = products.filter((product) => !product.supplierCode?.trim()).length;

  return (
    <section className="library">
      <div className="library-header">
        <div>
          <h2 className="section-title">{t(lang, "app.sectionSupplierDetailTitle")}</h2>
          <div className="supplier-title-row">
            <input
              className="input"
              value={nameEdit}
              onChange={(e) => onNameEditChange(e.target.value)}
              onBlur={() => onRename(nameEdit)}
              placeholder={t(lang, "app.supplierNamePlaceholder")}
              disabled={busy}
            />
            <button className="btn btn-outline" onClick={() => onRename(nameEdit)} disabled={busy}>
              {t(lang, "app.saveName")}
            </button>
          </div>
        </div>
        <div className="library-actions">
          <input
            className="input"
            placeholder={t(lang, "app.searchProduct")}
            value={query}
            ref={searchRef}
            onChange={(e) => onQueryChange(e.target.value)}
          />
          <button className="btn btn-outline" onClick={onExportOrderPdf} disabled={busy}>
            {t(lang, "app.exportSupplierOrderPdf")}
          </button>
          <button className="btn btn-outline" onClick={onBack}>
            {t(lang, "app.backToSuppliers")}
          </button>
        </div>
      </div>

      <div className="supplier-add">
        <input
          className="input"
          placeholder={t(lang, "app.supplierCodePlaceholder")}
          value={newProduct.code}
          onChange={(e) => onNewProductChange({ code: e.target.value })}
        />
        <input
          className="input"
          placeholder={t(lang, "app.productPlaceholder")}
          value={newProduct.name}
          onChange={(e) => onNewProductChange({ name: e.target.value })}
        />
        <input
          className="input input-price"
          type="number"
          min={0}
          step="0.01"
          placeholder={t(lang, "app.originalPricePlaceholder")}
          value={newProduct.sourcePrice}
          onChange={(e) => onNewProductChange({ sourcePrice: e.target.value })}
        />
        <select
          className="input input-unit"
          value={newProduct.sourceUnit}
          onChange={(e) => onNewProductChange({ sourceUnit: e.target.value })}
        >
          {unitOptions(t(lang, "app.originalUnitLabel"))}
        </select>
        <input
          className="input input-price"
          type="number"
          min={0}
          step="0.01"
          placeholder={t(lang, "app.unitPricePlaceholder")}
          value={newProduct.price}
          onChange={(e) => onNewProductChange({ price: e.target.value })}
        />
        <select className="input input-unit" value={newProduct.unit} onChange={(e) => onNewProductChange({ unit: e.target.value })}>
          {unitOptions(t(lang, "app.unitLabel"))}
        </select>
        <button className="btn btn-primary supplier-add-btn" onClick={onAddProduct} disabled={busy}>
          {t(lang, "app.addProduct")}
        </button>
      </div>
      <p className="field-help">
        {t(lang, "help.prices")} <GuideLink lang={lang} section="fournisseurs" />
      </p>

      {missingCodes > 0 ? (
        <div className="toolbar-hint missing-codes-hint">{t(lang, "app.missingSupplierCodes", { count: missingCodes })}</div>
      ) : null}

      <div className="library-list supplier-products-list" data-tour="supplier-products">
        {filtered.length === 0 ? (
          <div className="library-empty">{t(lang, products.length ? "app.noResults" : "app.noSupplierProducts")}</div>
        ) : (
          filtered.map((product) => (
            <div key={product.id} className="library-card supplier-product">
              <input
                className={`input ${product.supplierCode?.trim() ? "" : "input-missing-code"}`}
                value={edits[product.id]?.supplierCode ?? ""}
                onChange={(e) => editField(product, "supplierCode", e.target.value)}
                onBlur={() => commit(product.id)}
                placeholder={t(lang, "app.supplierCodePlaceholder")}
              />
              <div className="supplier-product-row">
                <input
                  className="input supplier-product-name-input"
                  value={edits[product.id]?.name ?? product.name}
                  onChange={(e) => editField(product, "name", e.target.value)}
                  disabled={busy}
                />
                <input
                  className="input input-price"
                  type="number"
                  min={0}
                  step="0.01"
                  value={edits[product.id]?.sourcePrice ?? ""}
                  onChange={(e) => editField(product, "sourcePrice", e.target.value)}
                  onBlur={() => commit(product.id)}
                  placeholder={t(lang, "app.originalPricePlaceholder")}
                />
                <select
                  className="input input-unit"
                  value={edits[product.id]?.sourceUnit ?? ""}
                  onChange={(e) => editField(product, "sourceUnit", e.target.value)}
                  onBlur={() => commit(product.id)}
                >
                  {unitOptions(t(lang, "app.originalUnitLabel"))}
                </select>
                <input
                  className="input input-price"
                  type="number"
                  min={0}
                  step="0.01"
                  value={edits[product.id]?.unitPrice ?? ""}
                  onChange={(e) => editField(product, "unitPrice", e.target.value)}
                  onBlur={() => commit(product.id)}
                  placeholder={t(lang, "app.pricePlaceholder")}
                />
                <select
                  className="input input-unit"
                  value={edits[product.id]?.unit ?? ""}
                  onChange={(e) => editField(product, "unit", e.target.value)}
                  onBlur={() => commit(product.id)}
                >
                  {unitOptions(t(lang, "app.unitLabel"))}
                </select>
                <button className="btn btn-outline" onClick={() => onSaveProduct(product)} disabled={busy}>
                  {t(lang, "app.save")}
                </button>
                <button
                  className="btn btn-ghost"
                  type="button"
                  aria-expanded={Boolean(openHistory[product.id])}
                  onClick={() => setOpenHistory((prev) => ({ ...prev, [product.id]: !prev[product.id] }))}
                >
                  {t(lang, openHistory[product.id] ? "priceHistory.hide" : "priceHistory.show")}
                </button>
                {canMerge && products.length > 1 ? (
                  <button className="btn btn-ghost" onClick={() => onMergeProduct(product)} disabled={busy}>
                    {t(lang, "app.merge")}
                  </button>
                ) : null}
                <button className="btn btn-ghost" onClick={() => onDeleteProduct(product.id)} disabled={busy}>
                  {t(lang, "app.delete")}
                </button>
              </div>
              {openHistory[product.id] ? (
                <div className="supplier-product-history">
                  <PriceHistory lang={lang} supplierId={product.supplierId} productId={product.id} refreshKey={product.updatedAt} />
                </div>
              ) : null}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
