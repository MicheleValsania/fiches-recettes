import { useMemo, type RefObject } from "react";

import { t, type Lang } from "../i18n";
import type { FicheListItem } from "../utils/db";
import { libraryCategories, libraryTitles, orderLibrary, type LibrarySort } from "../utils/library";

type Props = {
  lang: Lang;
  locale: string;
  items: FicheListItem[];
  /** Vue des archives plutôt que des fiches actives. */
  archived: boolean;
  /** Recherche, catégorie et tri restent dans App : ils survivent à l'ouverture d'une fiche. */
  query: string;
  onQueryChange: (value: string) => void;
  categoryQuery: string;
  onCategoryQueryChange: (value: string) => void;
  sort: LibrarySort;
  onSortChange: (value: LibrarySort) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  busy: boolean;
  importBusy: boolean;
  onToggleArchives: () => void;
  onExportAllJson: () => void;
  onExportAllPdfZip: () => void;
  onBack: () => void;
  /** Ouvre la fiche ; la liste ordonnée sert aux boutons précédent / suivant de l'éditeur. */
  onOpen: (item: FicheListItem, ordered: FicheListItem[], index: number) => void;
  onArchive: (item: FicheListItem, archived: boolean) => void;
  onDelete: (item: FicheListItem) => void;
};

/** Écran « Bibliothèque fiches » (ou archives) : recherche, tri, exports, archivage. */
export function LibraryPage({
  lang,
  locale,
  items,
  archived,
  query,
  onQueryChange,
  categoryQuery,
  onCategoryQueryChange,
  sort,
  onSortChange,
  searchRef,
  busy,
  importBusy,
  onToggleArchives,
  onExportAllJson,
  onExportAllPdfZip,
  onBack,
  onOpen,
  onArchive,
  onDelete,
}: Props) {
  const ordered = useMemo(() => orderLibrary(items, { query, categoryQuery, sort }), [items, query, categoryQuery, sort]);
  const titleOptions = useMemo(() => libraryTitles(items), [items]);
  const categoryOptions = useMemo(() => libraryCategories(items), [items]);

  return (
        <section className="library">
          <div className="library-header">
            <div>
              <h2 className="section-title">
                {t(lang, archived ? "app.sectionArchivesTitle" : "app.sectionLibraryTitle")}
              </h2>
              <p className="muted">{t(lang, archived ? "app.sectionArchivesDesc" : "app.sectionLibraryDesc")}</p>
            </div>
            <div className="library-actions">
              <input
                className="input"
                placeholder={t(lang, "app.searchTitle")}
                list="library-titles"
                value={query}
                ref={searchRef}
                onChange={(e) => onQueryChange(e.target.value)}
              />
              <datalist id="library-titles">
                {titleOptions.map((title) => (
                  <option key={title} value={title} />
                ))}
              </datalist>
              <input
                className="input"
                placeholder={t(lang, "app.searchCategory")}
                list="library-categories"
                value={categoryQuery}
                onChange={(e) => onCategoryQueryChange(e.target.value)}
              />
              <select
                className="input"
                value={sort}
                onChange={(e) => onSortChange(e.target.value as LibrarySort)}
              >
                <option value="updated">{t(lang, "app.sort.updated")}</option>
                <option value="alphabetical">{t(lang, "app.sort.alphabetical")}</option>
                <option value="publication">{t(lang, "app.sort.publication")}</option>
              </select>
              <datalist id="library-categories">
                {categoryOptions.map((category) => (
                  <option key={category} value={category} />
                ))}
              </datalist>
              <button
                className={`btn btn-outline ${archived ? "compact-toggle--active" : ""}`}
                onClick={onToggleArchives}
                disabled={busy}
                aria-pressed={archived}
              >
                {t(lang, archived ? "app.showActive" : "app.showArchives")}
              </button>
              <button className="btn btn-outline" onClick={onExportAllJson} disabled={busy}>
                {t(lang, "app.exportAllJson")}
              </button>
              <button className="btn btn-outline" onClick={onExportAllPdfZip} disabled={busy}>
                {t(lang, "app.exportAllPdfZip")}
              </button>
              <button
                className="btn btn-outline"
                onClick={onBack}
                disabled={importBusy}
              >
                {t(lang, "app.backToEditor")}
              </button>
            </div>
          </div>

          <div className="library-list library-list--index">
            {ordered.length === 0 ? (
              <div className="library-empty">
                {t(lang, items.length ? "app.noResults" : archived ? "app.noArchives" : "app.noFiches")}
              </div>
            ) : (
              ordered.map((item, idx) => (
                <div key={item.id} className="library-index-row">
                  <button
                    className="library-index-title"
                    onClick={() => onOpen(item, ordered, idx)}
                    disabled={busy}
                  >
                    <div className="library-title">{item.title || t(lang, "app.untitled")}</div>
                    <div className="library-meta">
                      {item.category?.trim() ? `${item.category} | ` : ""}
                      {t(lang, "app.updatedAt", { value: new Date(item.updatedAt).toLocaleString(locale) })}
                    </div>
                  </button>
                  <button
                    className="btn btn-ghost btn-compact library-archive"
                    onClick={() => onArchive(item, !archived)}
                    disabled={busy}
                    title={t(lang, archived ? "app.restoreHint" : "app.archiveHint")}
                  >
                    {t(lang, archived ? "app.restore" : "app.archive")}
                  </button>
                  <button
                    className="icon-button icon-button--ghost library-delete"
                    onClick={() => onDelete(item)}
                    disabled={busy}
                    aria-label={t(lang, "app.deleteFicheAria")}
                    data-tooltip={t(lang, "app.delete")}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                      <path
                        d="M9 3h6l1 2h4v2H4V5h4l1-2zm1 6h2v9h-2V9zm4 0h2v9h-2V9zM6 7h12l-1 14H7L6 7z"
                        fill="currentColor"
                      />
                    </svg>
                  </button>
                </div>
              ))
            )}
          </div>
        </section>
  );
}
