import { useMemo, useState, type RefObject } from "react";

import { t, type Lang } from "../i18n";

export type ProductIndexItem = {
  id: string;
  name: string;
  supplierId: string;
  supplierName: string;
  unitPrice: number | null;
  unit: string | null;
  updatedAt: string;
};

type Props = {
  lang: Lang;
  locale: string;
  products: ProductIndexItem[];
  /** Champ de recherche, pour le raccourci clavier de l'application. */
  searchRef: RefObject<HTMLInputElement | null>;
  onBack: () => void;
};

const formatUnitPrice = (value: number | null, unit: string | null) => {
  if (value == null) return "-";
  return unit ? `${value} ${unit}` : String(value);
};

/** Écran « Produits » : tous les produits de tous les fournisseurs, avec recherche. */
export function ProductsPage({ lang, locale, products, searchRef, onBack }: Props) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return products;
    return products.filter((p) => p.name.toLowerCase().includes(q) || p.supplierName.toLowerCase().includes(q));
  }, [products, query]);

  return (
    <section className="library">
      <div className="library-header">
        <div>
          <h2 className="section-title">{t(lang, "app.sectionProductsTitle")}</h2>
          <p className="muted">{t(lang, "app.sectionProductsDesc")}</p>
        </div>
        <div className="library-actions">
          <input
            className="input"
            placeholder={t(lang, "app.searchProductOrSupplier")}
            value={query}
            ref={searchRef}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button className="btn btn-outline" onClick={onBack}>
            {t(lang, "app.backToEditor")}
          </button>
        </div>
      </div>

      <div className="library-list library-list--index">
        {filtered.length > 0 ? (
          <div className="product-index-row product-index-row--header">
            <div className="product-index-name">{t(lang, "app.productHeaderName")}</div>
            <div className="product-index-supplier">{t(lang, "app.productHeaderSupplier")}</div>
            <div className="product-index-price">{t(lang, "app.productHeaderPrice")}</div>
            <div className="product-index-updated">{t(lang, "app.productHeaderUpdated")}</div>
          </div>
        ) : null}
        {filtered.length === 0 ? (
          <div className="library-empty">{t(lang, products.length ? "app.noResults" : "app.noProducts")}</div>
        ) : (
          filtered.map((product) => (
            <div key={product.id} className="product-index-row">
              <div className="product-index-name">{product.name}</div>
              <div className="product-index-supplier">{product.supplierName}</div>
              <div className="product-index-price">{formatUnitPrice(product.unitPrice, product.unit)}</div>
              <div className="product-index-updated">{new Date(product.updatedAt).toLocaleDateString(locale)}</div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
