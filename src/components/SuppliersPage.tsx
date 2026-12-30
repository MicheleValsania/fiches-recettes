import { useMemo, type RefObject } from "react";

import { t, type Lang } from "../i18n";
import type { Supplier } from "../utils/suppliers";
import { GuideLink } from "./LegalLinks";
import PriceChangesPanel from "./PriceChangesPanel";

type Props = {
  lang: Lang;
  locale: string;
  suppliers: Supplier[];
  /** Recherche et nouveau nom restent dans App : ils survivent à un passage par la fiche fournisseur. */
  query: string;
  onQueryChange: (value: string) => void;
  newSupplierName: string;
  onNewSupplierNameChange: (value: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  importInputRef: RefObject<HTMLInputElement | null>;
  importStatus: string;
  busy: boolean;
  importBusy: boolean;
  /** Fusion réservée au propriétaire et aux administrateurs. */
  canMerge: boolean;
  onImportCsv: (files: FileList | null) => void;
  onAddSupplier: () => void;
  onOpenSupplier: (supplier: Supplier) => void;
  onMergeSupplier: (supplier: Supplier) => void;
  onDeleteSupplier: (supplier: Supplier) => void;
  onBack: () => void;
};

/** Écran « Fournisseurs » : liste, recherche, ajout, import CSV, alertes de prix. */
export function SuppliersPage({
  lang,
  locale,
  suppliers,
  query,
  onQueryChange,
  newSupplierName,
  onNewSupplierNameChange,
  searchRef,
  importInputRef,
  importStatus,
  busy,
  importBusy,
  canMerge,
  onImportCsv,
  onAddSupplier,
  onOpenSupplier,
  onMergeSupplier,
  onDeleteSupplier,
  onBack,
}: Props) {

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return suppliers;
    return suppliers.filter((s) => s.name.toLowerCase().includes(q));
  }, [suppliers, query]);

  const nameOptions = useMemo(() => {
    const names = new Set<string>();
    for (const supplier of suppliers) {
      const name = supplier.name?.trim();
      if (name) names.add(name);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [suppliers]);

  return (
    <section className="library">
      <div className="library-header">
        <div>
          <h2 className="section-title">{t(lang, "app.sectionSuppliersTitle")}</h2>
          <p className="muted">{t(lang, "app.sectionSuppliersDesc")}</p>
        </div>
        <div className="library-actions">
          <input
            className="input"
            placeholder={t(lang, "app.searchSupplier")}
            list="supplier-names"
            value={query}
            ref={searchRef}
            onChange={(e) => onQueryChange(e.target.value)}
          />
          <datalist id="supplier-names">
            {nameOptions.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          <label className="btn btn-outline file-button">
            <input
              ref={importInputRef}
              type="file"
              accept=".csv,text/csv"
              multiple
              disabled={busy || importBusy}
              onChange={(e) => onImportCsv(e.target.files)}
            />
            {t(lang, "app.importCsv")}
          </label>
          <a className="btn btn-ghost" href="/modeles/modele-tarif-fournisseur.csv" download title={t(lang, "app.csvTemplateHint")}>
            {t(lang, "app.csvTemplate")}
          </a>
          <GuideLink lang={lang} section="csv" className="toolbar-guide-link" />
          <button className="btn btn-outline" onClick={onBack}>
            {t(lang, "app.backToEditor")}
          </button>
        </div>
      </div>

      {importStatus ? <div className="toolbar-hint">{importStatus}</div> : null}

      <PriceChangesPanel lang={lang} />

      <div className="supplier-add supplier-add--simple">
        <input
          className="input"
          placeholder={t(lang, "app.newSupplierPlaceholder")}
          value={newSupplierName}
          onChange={(e) => onNewSupplierNameChange(e.target.value)}
        />
        <button className="btn btn-primary" onClick={onAddSupplier} disabled={busy}>
          {t(lang, "app.addSupplier")}
        </button>
      </div>

      <div className="library-list">
        {filtered.length === 0 ? (
          <div className="library-empty">{t(lang, suppliers.length ? "app.noResults" : "app.noSuppliers")}</div>
        ) : (
          filtered.map((supplier) => (
            <div key={supplier.id} className="library-card library-card--row">
              <button className="library-card-content" onClick={() => onOpenSupplier(supplier)} disabled={busy}>
                <div className="library-title">{supplier.name}</div>
                <div className="library-meta">
                  {t(lang, "app.updatedAt", { value: new Date(supplier.updatedAt).toLocaleString(locale) })}
                </div>
              </button>
              {canMerge && suppliers.length > 1 ? (
                <button className="btn btn-ghost" onClick={() => onMergeSupplier(supplier)} disabled={busy}>
                  {t(lang, "app.merge")}
                </button>
              ) : null}
              <button className="btn btn-ghost" onClick={() => onDeleteSupplier(supplier)} disabled={busy}>
                {t(lang, "app.delete")}
              </button>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
