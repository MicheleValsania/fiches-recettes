import { useCallback, useEffect, useState } from "react";

import { fillTemplate, type Lang } from "../i18n";
import AuditPanel from "./AuditPanel";
import McpTokensPanel from "./McpTokensPanel";
import MembersPanel from "./MembersPanel";
import {
  ApiError,
  createCategory,
  createSite,
  deleteCategory,
  deleteSite,
  getSettings,
  listCategories,
  listSites,
  updateCategory,
  updateSettings,
  updateSite,
  type CategoryListItem,
  type Site,
} from "../utils/db";

// Paramètres de l'établissement : nom, points de vente, catégories, membres, registre et jetons IA personnels.
// Réservé aux propriétaires et administrateurs (le serveur le vérifie aussi).

type Props = { lang: Lang; onBack: () => void; onNameChange: (name: string) => void };

const copies = {
  fr: {
    title: "Paramètres",
    back: "Retour à l'éditeur",
    establishment: "Établissement",
    name: "Nom",
    save: "Enregistrer",
    saved: "Enregistré.",
    sitesTitle: "Points de vente et catégories",
    sitesIntro:
      "Chaque point de vente regroupe ses catégories dans le choix de la fiche. Renommer une catégorie met à jour toutes ses fiches.",
    newSite: "Nouveau point de vente…",
    addSite: "Ajouter",
    newCategory: "Nouvelle catégorie…",
    addCategory: "Ajouter",
    up: "Monter",
    down: "Descendre",
    moveTo: "Déplacer vers",
    remove: "Supprimer",
    empty: "Aucune catégorie.",
    noSites: "Aucun point de vente : ajoutez-en un pour créer des catégories.",
    duplicate: "Ce nom existe déjà ici.",
    invalid: "Nom invalide (1 à 80 caractères).",
    siteNotEmpty: "Déplacez ou supprimez d'abord les catégories de ce point de vente.",
    confirmDeleteSite: "Supprimer le point de vente « {name} » ?",
    confirmDeleteCategory: "Supprimer la catégorie « {name} » ?",
    inUse: "{count} fiche(s) utilisent « {name} ». Choisissez où les déplacer :",
    noCategory: "Sans catégorie",
    confirmMove: "Déplacer et supprimer",
    cancel: "Annuler",
    renamed: "Catégorie renommée : {count} fiche(s) mise(s) à jour.",
    error: "L'opération a échoué. Réessayez.",
    forbidden: "Seuls le propriétaire et les administrateurs peuvent modifier ces paramètres.",
  },
  it: {
    title: "Impostazioni",
    back: "Torna all'editor",
    establishment: "Locale",
    name: "Nome",
    save: "Salva",
    saved: "Salvato.",
    sitesTitle: "Punti vendita e categorie",
    sitesIntro:
      "Ogni punto vendita raggruppa le sue categorie nella scelta della fiche. Rinominare una categoria aggiorna tutte le sue fiches.",
    newSite: "Nuovo punto vendita…",
    addSite: "Aggiungi",
    newCategory: "Nuova categoria…",
    addCategory: "Aggiungi",
    up: "Su",
    down: "Giù",
    moveTo: "Sposta in",
    remove: "Elimina",
    empty: "Nessuna categoria.",
    noSites: "Nessun punto vendita: aggiungine uno per creare le categorie.",
    duplicate: "Questo nome esiste già qui.",
    invalid: "Nome non valido (da 1 a 80 caratteri).",
    siteNotEmpty: "Sposta o elimina prima le categorie di questo punto vendita.",
    confirmDeleteSite: "Eliminare il punto vendita « {name} »?",
    confirmDeleteCategory: "Eliminare la categoria « {name} »?",
    inUse: "{count} fiche usano « {name} ». Scegli dove spostarle:",
    noCategory: "Senza categoria",
    confirmMove: "Sposta ed elimina",
    cancel: "Annulla",
    renamed: "Categoria rinominata: {count} fiche aggiornate.",
    error: "Operazione non riuscita. Riprova.",
    forbidden: "Solo il proprietario e gli amministratori possono modificare queste impostazioni.",
  },
  en: {
    title: "Settings",
    back: "Back to editor",
    establishment: "Business",
    name: "Name",
    save: "Save",
    saved: "Saved.",
    sitesTitle: "Outlets and categories",
    sitesIntro:
      "Each outlet groups its categories in the sheet's category list. Renaming a category updates all its sheets.",
    newSite: "New outlet…",
    addSite: "Add",
    newCategory: "New category…",
    addCategory: "Add",
    up: "Up",
    down: "Down",
    moveTo: "Move to",
    remove: "Delete",
    empty: "No categories.",
    noSites: "No outlets yet: add one to create categories.",
    duplicate: "This name already exists here.",
    invalid: "Invalid name (1 to 80 characters).",
    siteNotEmpty: "Move or delete this outlet's categories first.",
    confirmDeleteSite: "Delete the outlet « {name} »?",
    confirmDeleteCategory: "Delete the category « {name} »?",
    inUse: "{count} sheet(s) use « {name} ». Choose where to move them:",
    noCategory: "No category",
    confirmMove: "Move and delete",
    cancel: "Cancel",
    renamed: "Category renamed: {count} sheet(s) updated.",
    error: "The operation failed. Please try again.",
    forbidden: "Only the owner and administrators can change these settings.",
  },
} satisfies Record<Lang, Record<string, string>>;

const fill = fillTemplate;

export default function SettingsPage({ lang, onBack, onNameChange }: Props) {
  const c = copies[lang];
  const [name, setName] = useState("");
  const [canManage, setCanManage] = useState(true);
  const [sites, setSites] = useState<Site[]>([]);
  const [categories, setCategories] = useState<CategoryListItem[]>([]);
  const [newSite, setNewSite] = useState("");
  const [newCategory, setNewCategory] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [pendingDelete, setPendingDelete] = useState<{ category: CategoryListItem; count: number; target: string } | null>(
    null
  );

  const load = () => Promise.all([getSettings(), listSites(), listCategories()]);
  const apply = useCallback(([settings, siteList, categoryList]: Awaited<ReturnType<typeof load>>) => {
    setName(settings.name);
    setCanManage(settings.canManage);
    setSites(siteList);
    setCategories(categoryList);
  }, []);
  const reload = async () => apply(await load());

  useEffect(() => {
    let active = true;
    load()
      .then((data) => {
        if (active) apply(data);
      })
      .catch(() => {
        if (active) setMessage(c.error);
      });
    return () => {
      active = false;
    };
  }, [apply, c.error]);

  const siteOf = (category: CategoryListItem) => category.siteId ?? category.pointVente;
  const inSite = (siteId: string) =>
    categories.filter((item) => siteOf(item) === siteId).sort((a, b) => a.sortOrder - b.sortOrder);

  const explain = (problem: unknown) => {
    const code = problem instanceof ApiError ? problem.code : "";
    if (code === "duplicate_name") return c.duplicate;
    if (code === "invalid_name") return c.invalid;
    if (code === "site_not_empty") return c.siteNotEmpty;
    if (code === "manager_only") return c.forbidden;
    return c.error;
  };

  const run = async (action: () => Promise<unknown>, success = "") => {
    setMessage("");
    try {
      await action();
      await reload();
      if (success) setMessage(success);
    } catch (problem) {
      setMessage(explain(problem));
    }
  };

  // Échange l'ordre de deux éléments voisins (sortOrder distincts garantis par la réécriture).
  const swap = async <T extends { id: string }>(
    list: T[],
    index: number,
    offset: -1 | 1,
    save: (id: string, order: number) => Promise<unknown>
  ) => {
    const other = index + offset;
    if (other < 0 || other >= list.length) return;
    const reordered = [...list];
    [reordered[index], reordered[other]] = [reordered[other], reordered[index]];
    await run(() => Promise.all(reordered.map((item, order) => save(item.id, order))));
  };

  const removeCategory = async (category: CategoryListItem) => {
    if (!window.confirm(fill(c.confirmDeleteCategory, { name: category.displayName }))) return;
    setMessage("");
    try {
      await deleteCategory(category.id);
      await reload();
    } catch (problem) {
      if (problem instanceof ApiError && problem.code === "category_in_use") {
        setPendingDelete({ category, count: Number(problem.details.count) || 0, target: "none" });
      } else {
        setMessage(explain(problem));
      }
    }
  };

  return (
    <section className="library settings">
      <div className="library-header">
        <h2 className="section-title">{c.title}</h2>
        <button className="btn btn-outline" type="button" onClick={onBack}>
          {c.back}
        </button>
      </div>

      {!canManage ? <p className="settings-message">{c.forbidden}</p> : null}
      {message ? (
        <p className="settings-message" role="status">
          {message}
        </p>
      ) : null}

      <fieldset className="settings-block" disabled={!canManage}>
        <legend>{c.establishment}</legend>
        <form
          className="settings-inline"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const saved = await updateSettings(name);
              onNameChange(saved.name);
            }, c.saved);
          }}
        >
          <label className="field">
            <span className="field-label">{c.name}</span>
            <input className="input" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
          </label>
          <button className="btn btn-outline" type="submit">
            {c.save}
          </button>
        </form>
      </fieldset>

      <fieldset className="settings-block" disabled={!canManage}>
        <legend>{c.sitesTitle}</legend>
        <p className="field-help">{c.sitesIntro}</p>
        {sites.length === 0 ? <p className="muted">{c.noSites}</p> : null}

        {sites.map((site, siteIndex) => {
          const items = inSite(site.id);
          return (
            <div className="settings-site" key={site.id}>
              <div className="settings-row settings-row--site">
                <input
                  className="input"
                  defaultValue={site.name}
                  maxLength={80}
                  aria-label={c.name}
                  onBlur={(event) => {
                    const value = event.target.value.trim();
                    if (value && value !== site.name) void run(() => updateSite(site.id, { name: value }));
                  }}
                />
                <button type="button" className="btn btn-ghost" title={c.up} disabled={siteIndex === 0}
                  onClick={() => swap(sites, siteIndex, -1, (id, sortOrder) => updateSite(id, { sortOrder }))}>↑</button>
                <button type="button" className="btn btn-ghost" title={c.down} disabled={siteIndex === sites.length - 1}
                  onClick={() => swap(sites, siteIndex, 1, (id, sortOrder) => updateSite(id, { sortOrder }))}>↓</button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    if (window.confirm(fill(c.confirmDeleteSite, { name: site.name }))) void run(() => deleteSite(site.id));
                  }}
                >
                  {c.remove}
                </button>
              </div>

              <ul className="settings-categories">
                {items.length === 0 ? <li className="muted">{c.empty}</li> : null}
                {items.map((category, index) => (
                  <li className="settings-row" key={category.id}>
                    <input
                      className="input"
                      defaultValue={category.displayName}
                      maxLength={80}
                      aria-label={c.name}
                      onBlur={(event) => {
                        const value = event.target.value.trim();
                        if (!value || value === category.displayName) return;
                        void (async () => {
                          setMessage("");
                          try {
                            const result = await updateCategory(category.id, { name: value });
                            await reload();
                            setMessage(fill(c.renamed, { count: result.fichesUpdated }));
                          } catch (problem) {
                            event.target.value = category.displayName;
                            setMessage(explain(problem));
                          }
                        })();
                      }}
                    />
                    <button type="button" className="btn btn-ghost" title={c.up} disabled={index === 0}
                      onClick={() => swap(items, index, -1, (id, sortOrder) => updateCategory(id, { sortOrder }))}>↑</button>
                    <button type="button" className="btn btn-ghost" title={c.down} disabled={index === items.length - 1}
                      onClick={() => swap(items, index, 1, (id, sortOrder) => updateCategory(id, { sortOrder }))}>↓</button>
                    {sites.length > 1 ? (
                      <select
                        className="input input-unit"
                        aria-label={c.moveTo}
                        value={site.id}
                        onChange={(event) => void run(() => updateCategory(category.id, { siteId: event.target.value }))}
                      >
                        {sites.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.id === site.id ? option.name : `${c.moveTo} ${option.name}`}
                          </option>
                        ))}
                      </select>
                    ) : null}
                    <button type="button" className="btn btn-ghost" onClick={() => removeCategory(category)}>
                      {c.remove}
                    </button>
                  </li>
                ))}
              </ul>

              <form
                className="settings-inline"
                onSubmit={(event) => {
                  event.preventDefault();
                  const value = (newCategory[site.id] ?? "").trim();
                  if (!value) return;
                  void run(async () => {
                    await createCategory(value, site.id);
                    setNewCategory((prev) => ({ ...prev, [site.id]: "" }));
                  });
                }}
              >
                <input
                  className="input"
                  placeholder={c.newCategory}
                  maxLength={80}
                  value={newCategory[site.id] ?? ""}
                  onChange={(event) => setNewCategory((prev) => ({ ...prev, [site.id]: event.target.value }))}
                />
                <button className="btn btn-outline" type="submit">
                  {c.addCategory}
                </button>
              </form>
            </div>
          );
        })}

        <form
          className="settings-inline settings-new-site"
          onSubmit={(event) => {
            event.preventDefault();
            const value = newSite.trim();
            if (!value) return;
            void run(async () => {
              await createSite(value);
              setNewSite("");
            });
          }}
        >
          <input className="input" placeholder={c.newSite} maxLength={80} value={newSite} onChange={(event) => setNewSite(event.target.value)} />
          <button className="btn btn-outline" type="submit">
            {c.addSite}
          </button>
        </form>
      </fieldset>

      {canManage ? <MembersPanel lang={lang} /> : null}
      {canManage ? <AuditPanel lang={lang} /> : null}
      <McpTokensPanel lang={lang} />

      {pendingDelete ? (
        <div className="setup-backdrop no-print" role="presentation">
          <section className="setup-modal setup-modal--small" role="dialog" aria-modal="true">
            <p>{fill(c.inUse, { count: pendingDelete.count, name: pendingDelete.category.displayName })}</p>
            <select
              className="input"
              value={pendingDelete.target}
              onChange={(event) => setPendingDelete({ ...pendingDelete, target: event.target.value })}
            >
              <option value="none">{c.noCategory}</option>
              {sites.map((site) => (
                <optgroup key={site.id} label={site.name}>
                  {inSite(site.id)
                    .filter((item) => item.id !== pendingDelete.category.id)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.displayName}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            <div className="setup-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setPendingDelete(null)}>
                {c.cancel}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const { category, target } = pendingDelete;
                  setPendingDelete(null);
                  void run(() => deleteCategory(category.id, target));
                }}
              >
                {c.confirmMove}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  );
}
