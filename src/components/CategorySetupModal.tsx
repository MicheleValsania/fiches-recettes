import { useEffect, useState } from "react";

import type { Lang } from "../i18n";
import { listCategoryTemplates, setupCategories, type CategoryTemplate } from "../utils/db";

// Premier accès : l'établissement choisit comment classer ses fiches (un ou plusieurs points
// de vente, un modèle de catégories pour chacun). Tout reste modifiable dans Paramètres.

type Props = { lang: Lang; onDone: () => void };
type SiteChoice = { name: string; template: string };

const copies = {
  fr: {
    title: "Organiser vos fiches",
    intro:
      "Les catégories classent vos fiches dans la bibliothèque et sur les fiches imprimées. Choisissez un point de départ : vous pourrez tout renommer, ajouter ou supprimer ensuite dans Paramètres.",
    single: "Un seul point de vente",
    singleHint: "Un restaurant, une pizzeria, une crêperie…",
    multi: "Plusieurs points de vente",
    multiHint: "Par exemple un restaurant et un snack : les bases sont regroupées dans « Commun ».",
    chooseTemplate: "Type d'établissement",
    siteName: "Nom du point de vente",
    addSite: "+ Ajouter un point de vente",
    remove: "Retirer",
    preview: "Catégories créées",
    create: "Créer mes catégories",
    skip: "Je créerai mes catégories moi-même",
    error: "La création a échoué. Vérifiez que chaque point de vente a un nom différent.",
    loading: "Chargement…",
  },
  it: {
    title: "Organizzare le fiches",
    intro:
      "Le categorie classano le fiches nella biblioteca e sulle stampe. Scegli un punto di partenza: potrai rinominare, aggiungere o eliminare tutto in Impostazioni.",
    single: "Un solo punto vendita",
    singleHint: "Un ristorante, una pizzeria, una creperia…",
    multi: "Più punti vendita",
    multiHint: "Per esempio un ristorante e uno snack: le basi sono raccolte in « Comune ».",
    chooseTemplate: "Tipo di locale",
    siteName: "Nome del punto vendita",
    addSite: "+ Aggiungi un punto vendita",
    remove: "Rimuovi",
    preview: "Categorie create",
    create: "Crea le categorie",
    skip: "Creerò le categorie da solo",
    error: "Creazione non riuscita. Controlla che ogni punto vendita abbia un nome diverso.",
    loading: "Caricamento…",
  },
  en: {
    title: "Organise your sheets",
    intro:
      "Categories sort your sheets in the library and on printouts. Pick a starting point: you can rename, add or delete everything later in Settings.",
    single: "One outlet",
    singleHint: "A restaurant, a pizzeria, a crêperie…",
    multi: "Several outlets",
    multiHint: "For example a restaurant and a snack bar: bases are grouped under « Shared ».",
    chooseTemplate: "Type of business",
    siteName: "Outlet name",
    addSite: "+ Add an outlet",
    remove: "Remove",
    preview: "Categories created",
    create: "Create my categories",
    skip: "I'll create my own categories",
    error: "Creation failed. Check that each outlet has a different name.",
    loading: "Loading…",
  },
} satisfies Record<Lang, Record<string, string>>;

export default function CategorySetupModal({ lang, onDone }: Props) {
  const c = copies[lang];
  const [templates, setTemplates] = useState<CategoryTemplate[]>([]);
  const [mode, setMode] = useState<"single" | "multi">("single");
  const [single, setSingle] = useState<SiteChoice>({ name: "", template: "restaurant" });
  const [several, setSeveral] = useState<SiteChoice[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    listCategoryTemplates(lang)
      .then((items) => {
        if (!active) return;
        setTemplates(items);
        const name = (id: string) => items.find((item) => item.id === id)?.name ?? "";
        setSeveral([
          { name: name("restaurant"), template: "restaurant" },
          { name: name("snack"), template: "snack" },
        ]);
      })
      .catch(() => setTemplates([]));
    return () => {
      active = false;
    };
  }, [lang]);

  const templateOf = (id: string) => templates.find((item) => item.id === id);
  const choices = mode === "single" ? [single] : several;

  const submit = async (sites: SiteChoice[]) => {
    setBusy(true);
    setError("");
    try {
      await setupCategories(
        lang,
        sites.map((site) => ({ template: site.template, name: site.name.trim() || undefined }))
      );
      onDone();
    } catch (problem) {
      // Déjà configuré ailleurs (autre onglet, autre membre) : rien à refaire.
      if (problem instanceof Error && problem.message === "already_configured") onDone();
      else setError(c.error);
    } finally {
      setBusy(false);
    }
  };

  const templateSelect = (value: string, onChange: (id: string) => void) => (
    <select className="input" value={value} onChange={(event) => onChange(event.target.value)}>
      {templates.map((template) => (
        <option key={template.id} value={template.id}>
          {template.name} – {template.description}
        </option>
      ))}
    </select>
  );

  return (
    <div className="setup-backdrop no-print" role="presentation">
      <section className="setup-modal" role="dialog" aria-modal="true" aria-labelledby="setup-title">
        <h2 id="setup-title">{c.title}</h2>
        <p className="setup-intro">{c.intro}</p>

        {templates.length === 0 ? (
          <p>{c.loading}</p>
        ) : (
          <>
            <div className="setup-modes" role="radiogroup">
              {(["single", "multi"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={mode === value}
                  className={`setup-mode ${mode === value ? "is-active" : ""}`}
                  onClick={() => setMode(value)}
                >
                  <strong>{value === "single" ? c.single : c.multi}</strong>
                  <small>{value === "single" ? c.singleHint : c.multiHint}</small>
                </button>
              ))}
            </div>

            {mode === "single" ? (
              <div className="setup-sites">
                <label className="field">
                  <span className="field-label">{c.chooseTemplate}</span>
                  {templateSelect(single.template, (template) => setSingle({ ...single, template }))}
                </label>
              </div>
            ) : (
              <div className="setup-sites">
                {several.map((site, index) => (
                  <div className="setup-site-row" key={index}>
                    <label className="field">
                      <span className="field-label">{c.siteName}</span>
                      <input
                        className="input"
                        value={site.name}
                        maxLength={80}
                        onChange={(event) =>
                          setSeveral(several.map((item, i) => (i === index ? { ...item, name: event.target.value } : item)))
                        }
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{c.chooseTemplate}</span>
                      {templateSelect(site.template, (template) =>
                        setSeveral(
                          several.map((item, i) =>
                            i === index
                              ? {
                                  template,
                                  // Le nom suit le modèle tant que l'utilisateur ne l'a pas changé.
                                  name: item.name === templateOf(item.template)?.name ? templateOf(template)?.name ?? "" : item.name,
                                }
                              : item
                          )
                        )
                      )}
                    </label>
                    {several.length > 2 ? (
                      <button type="button" className="btn btn-ghost" onClick={() => setSeveral(several.filter((_, i) => i !== index))}>
                        {c.remove}
                      </button>
                    ) : null}
                  </div>
                ))}
                {several.length < 10 ? (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => setSeveral([...several, { name: "", template: "restaurant" }])}
                  >
                    {c.addSite}
                  </button>
                ) : null}
              </div>
            )}

            <details className="setup-preview">
              <summary>{c.preview}</summary>
              <ul>
                {choices.map((site, index) => {
                  const template = templateOf(site.template);
                  if (!template) return null;
                  const list = mode === "single" ? [...template.bases, ...template.carte] : template.carte;
                  return (
                    <li key={index}>
                      <strong>{(site.name || template.name).trim()}</strong> : {list.join(", ") || "–"}
                    </li>
                  );
                })}
              </ul>
            </details>

            {error ? <p className="setup-error" role="alert">{error}</p> : null}

            <div className="setup-actions">
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => submit([])}>
                {c.skip}
              </button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => submit(choices)}>
                {c.create}
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
