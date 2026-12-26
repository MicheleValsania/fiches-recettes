import { GuideLink, type GuideSection } from "./LegalLinks";
import { useEffect, useState } from "react";
import type { Lang } from "../i18n";

// Les étapes suivent l'ordre du guide ; chacune est cochée par une action réelle (voir App.tsx).
export const ONBOARDING_STEP_IDS = [
  "example",
  "supplier",
  "products",
  "fiche",
  "link",
  "foodcost",
  "export",
  "guide",
] as const;
export type OnboardingStepId = (typeof ONBOARDING_STEP_IDS)[number];
export type OnboardingState = {
  completedSteps: OnboardingStepId[];
  tourSeen: boolean;
};

type Props = {
  lang: Lang;
  progress: OnboardingState;
  autoStart: boolean;
  onChange: (progress: OnboardingState) => void;
  /** Affiche l'éditeur quand l'étape montre un élément qui n'existe que là. */
  onShowEditor: () => void;
};

type StepText = { title: string; text: string };

type StepCopy = StepText & {
  id: OnboardingStepId;
  target: string;
  section: GuideSection;
  editorOnly?: boolean;
};

const STEP_TARGETS: Array<Omit<StepCopy, "title" | "text">> = [
  { id: "example", target: "[data-tour='library']", section: "ordre" },
  { id: "supplier", target: "[data-tour='suppliers']", section: "fournisseurs" },
  { id: "products", target: "[data-tour='suppliers']", section: "fournisseurs" },
  { id: "fiche", target: "[data-tour='new-fiche']", section: "fiche" },
  { id: "link", target: "[data-tour='ingredients']", section: "fiche", editorOnly: true },
  { id: "foodcost", target: "[data-tour='foodcost']", section: "food-cost", editorOnly: true },
  { id: "export", target: "[data-tour='export-fiche']", section: "export", editorOnly: true },
  { id: "guide", target: "[data-tour='guide-link']", section: "aide" },
];

const STEP_TEXTS: Record<Lang, StepText[]> = {
  it: [
    { title: "Apri la fiche d'esempio", text: "In Biblioteca fiches trovi « Crème mascarpone (exemple) »: guarda come ingredienti, prodotti e prezzi sono collegati." },
    { title: "Crea un fornitore", text: "Fornitori → « Nuovo fornitore ». Parti dal fornitore da cui compri di più." },
    { title: "Aggiungi i suoi prodotti", text: "Apri il fornitore e inserisci prodotto, codice, prezzo d'origine e prezzo unitario. Per un listino lungo usa « Importa CSV » con il modello." },
    { title: "Crea e salva una fiche", text: "« Nuova fiche »: titolo, categoria, porzioni, ingredienti. Poi « Salva »." },
    { title: "Collega gli ingredienti", text: "Sotto ogni ingrediente indica il fornitore e scegli il prodotto dalla lista: il costo appare subito." },
    { title: "Controlla il food cost", text: "Nell'anteprima il costo deve essere completo, senza « costo parziale ». Un avviso sotto la riga spiega cosa manca." },
    { title: "Stampa o esporta", text: "Stampa la fiche o esportala in PDF per la brigata, in JSON per conservarla o usarla con un'IA." },
    { title: "Tieni a portata la guida", text: "In fondo alla pagina: la guida completa, scaricabile in PDF o in testo per un'IA." },
  ],
  fr: [
    { title: "Ouvrir la fiche d'exemple", text: "Dans Bibliothèque fiches, ouvrez « Crème mascarpone (exemple) » : voyez comment ingrédients, produits et prix sont reliés." },
    { title: "Créer un fournisseur", text: "Fournisseurs → « Nouveau fournisseur ». Commencez par celui chez qui vous achetez le plus." },
    { title: "Ajouter ses produits", text: "Ouvrez le fournisseur et saisissez produit, code, prix origine et prix unitaire. Pour un long tarif, « Importer CSV » avec le modèle." },
    { title: "Créer et enregistrer une fiche", text: "« Nouvelle fiche » : titre, catégorie, portions, ingrédients. Puis « Enregistrer »." },
    { title: "Relier les ingrédients", text: "Sous chaque ingrédient, indiquez le fournisseur et choisissez le produit dans la liste : le coût apparaît aussitôt." },
    { title: "Vérifier le food cost", text: "Dans l'aperçu, le coût doit être complet, sans « coût partiel ». Un avertissement sous la ligne explique ce qui manque." },
    { title: "Imprimer ou exporter", text: "Imprimez la fiche ou exportez-la en PDF pour la brigade, en JSON pour la garder ou l'utiliser avec une IA." },
    { title: "Garder le guide sous la main", text: "En bas de page : le guide complet, téléchargeable en PDF ou en texte pour une IA." },
  ],
  en: [
    { title: "Open the example sheet", text: "In the library, open « Crème mascarpone (exemple) »: see how ingredients, products and prices are linked." },
    { title: "Create a supplier", text: "Suppliers → « New supplier ». Start with the one you buy from most." },
    { title: "Add its products", text: "Open the supplier and enter product, code, original price and unit price. For a long price list, use « Import CSV » with the template." },
    { title: "Create and save a sheet", text: "« New sheet »: title, category, portions, ingredients. Then « Save »." },
    { title: "Link the ingredients", text: "Under each ingredient, enter the supplier and pick the product from the list: the cost appears at once." },
    { title: "Check the food cost", text: "In the preview the cost must be complete, with no « partial cost ». A warning under the line explains what is missing." },
    { title: "Print or export", text: "Print the sheet or export it as PDF for the brigade, as JSON to keep it or use it with an AI." },
    { title: "Keep the guide at hand", text: "At the bottom of the page: the full guide, downloadable as PDF or as text for an AI." },
  ],
};

const stepsFor = (lang: Lang): StepCopy[] =>
  STEP_TARGETS.map((step, index) => ({ ...step, ...STEP_TEXTS[lang][index] }));

type Copy = {
  guide: string;
  checklist: string;
  help: string;
  progress: string;
  startTour: string;
  restartTour: string;
  close: string;
  previous: string;
  next: string;
  finish: string;
  completed: string;
  toDo: string;
  helpTitle: string;
  helpIntro: string;
  guides: Array<{ title: string; text: string }>;
};

const copies: Record<Lang, Copy> = {
  it: {
    guide: "Guida",
    checklist: "Primi passi",
    help: "Centro assistenza",
    progress: "Completato",
    startTour: "Avvia la visita guidata",
    restartTour: "Rivedi la visita",
    close: "Chiudi",
    previous: "Indietro",
    next: "Avanti",
    finish: "Termina",
    completed: "Fatto",
    toDo: "Da fare",
    helpTitle: "Lavorare con le fiches",
    helpIntro: "Guide brevi per ritrovare subito il flusso corretto.",
    guides: [
      { title: "Scheda tecnica", text: "Inserisci titolo, resa, ingredienti, procedure, allergeni, igiene e conservazione." },
      { title: "Fornitori e prezzi", text: "Crea il fornitore, aggiungi i prodotti e collega il prezzo unitario alla ricetta." },
      { title: "Food cost", text: "Le quantità e le unità determinano il costo totale e il costo per porzione." },
      { title: "Stampa ed export", text: "Controlla l'anteprima, poi stampa oppure genera PDF e JSON." },
    ],
  },
  fr: {
    guide: "Guide",
    checklist: "Premiers pas",
    help: "Centre d'aide",
    progress: "Terminé",
    startTour: "Démarrer la visite guidée",
    restartTour: "Revoir la visite",
    close: "Fermer",
    previous: "Précédent",
    next: "Suivant",
    finish: "Terminer",
    completed: "Fait",
    toDo: "À faire",
    helpTitle: "Travailler avec les fiches",
    helpIntro: "Des guides courts pour retrouver immédiatement le bon parcours.",
    guides: [
      { title: "Fiche technique", text: "Saisissez titre, rendement, ingrédients, procédures, allergènes, hygiène et conservation." },
      { title: "Fournisseurs et prix", text: "Créez le fournisseur, ajoutez ses produits et reliez le prix unitaire à la recette." },
      { title: "Food cost", text: "Les quantités et unités déterminent le coût total et le coût par portion." },
      { title: "Impression et export", text: "Contrôlez l'aperçu, puis imprimez ou générez les fichiers PDF et JSON." },
    ],
  },
  en: {
    guide: "Guide",
    checklist: "First steps",
    help: "Help centre",
    progress: "Completed",
    startTour: "Start guided tour",
    restartTour: "Replay the tour",
    close: "Close",
    previous: "Previous",
    next: "Next",
    finish: "Finish",
    completed: "Done",
    toDo: "To do",
    helpTitle: "Working with recipe sheets",
    helpIntro: "Short guides that bring you back to the right workflow.",
    guides: [
      { title: "Technical sheet", text: "Enter title, yield, ingredients, procedures, allergens, hygiene and storage." },
      { title: "Suppliers and prices", text: "Create a supplier, add products and connect unit pricing to the recipe." },
      { title: "Food cost", text: "Quantities and units determine total cost and cost per portion." },
      { title: "Print and export", text: "Review the preview, then print or generate PDF and JSON files." },
    ],
  },
};

export default function OnboardingHub({ lang, progress, autoStart, onChange, onShowEditor }: Props) {
  const c = { ...copies[lang], steps: stepsFor(lang) };
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<"checklist" | "help">("checklist");
  const [tourIndex, setTourIndex] = useState<number | null>(() =>
    autoStart && !progress.tourSeen ? 0 : null
  );
  const [spotlight, setSpotlight] = useState<DOMRect | null>(null);
  const completed = new Set(progress.completedSteps);

  useEffect(() => {
    if (tourIndex === null) return;
    const step = stepsFor(lang)[tourIndex];
    if (step.editorOnly && !document.querySelector(step.target)) onShowEditor();
    let target: HTMLElement | null = null;
    let attempts = 0;
    let timer = 0;
    const update = () => {
      if (target) setSpotlight(target.getBoundingClientRect());
    };
    // L'élément peut n'apparaître qu'après le changement d'écran : quelques essais.
    const find = () => {
      target = document.querySelector<HTMLElement>(step.target);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        update();
        timer = window.setTimeout(update, 280);
        return;
      }
      attempts += 1;
      if (attempts < 10) timer = window.setTimeout(find, 100);
      else setSpotlight(null);
    };
    timer = window.setTimeout(find, 0);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [lang, tourIndex, onShowEditor]);

  const closeTour = () => {
    setTourIndex(null);
    onChange({ ...progress, tourSeen: true });
  };

  const startTour = (index = 0) => {
    setPanelOpen(false);
    setTourIndex(index);
  };

  // Seules les étapes actuelles comptent (d'anciennes étapes peuvent rester enregistrées).
  const doneCount = c.steps.filter((item) => completed.has(item.id)).length;
  const percentage = Math.round((doneCount / c.steps.length) * 100);
  const activeTourIndex = tourIndex ?? 0;
  const step = tourIndex === null ? null : c.steps[activeTourIndex];

  return (
    <>
      <button className="onboarding-launcher no-print" type="button" onClick={() => setPanelOpen(true)}>
        <span>?</span>
        <strong>{c.guide}</strong>
        <small>{doneCount}/{c.steps.length}</small>
      </button>

      {panelOpen ? (
        <div className="onboarding-backdrop no-print" role="presentation" onMouseDown={() => setPanelOpen(false)}>
          <aside className="onboarding-panel" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}>
            <div className="onboarding-panel-head">
              <div>
                <span>{c.progress}</span>
                <strong>{percentage}%</strong>
              </div>
              <button type="button" onClick={() => setPanelOpen(false)} aria-label={c.close}>×</button>
            </div>
            <div className="onboarding-progress"><span style={{ width: `${percentage}%` }} /></div>
            <div className="onboarding-tabs">
              <button className={panelTab === "checklist" ? "active" : ""} type="button" onClick={() => setPanelTab("checklist")}>{c.checklist}</button>
              <button className={panelTab === "help" ? "active" : ""} type="button" onClick={() => setPanelTab("help")}>{c.help}</button>
            </div>
            {panelTab === "checklist" ? (
              <div className="onboarding-checklist">
                {c.steps.map((item, index) => (
                  <button type="button" key={item.id} onClick={() => startTour(index)}>
                    <span className={completed.has(item.id) ? "done" : ""}>{completed.has(item.id) ? "✓" : index + 1}</span>
                    <div><strong>{item.title}</strong><small>{completed.has(item.id) ? c.completed : c.toDo}</small></div>
                  </button>
                ))}
                <button className="onboarding-tour-button" type="button" onClick={() => startTour()}>
                  {progress.tourSeen ? c.restartTour : c.startTour}
                </button>
              </div>
            ) : (
              <div className="onboarding-help">
                <h2>{c.helpTitle}</h2>
                <p>{c.helpIntro}</p>
                {c.guides.map((guide, index) => (
                  <details key={guide.title} open={index === 0}>
                    <summary>{guide.title}</summary>
                    <p>{guide.text}</p>
                  </details>
                ))}
                <p className="onboarding-guide-link">
                  <GuideLink lang={lang} />
                </p>
              </div>
            )}
          </aside>
        </div>
      ) : null}

      {step ? (
        <div className="tour-layer no-print" role="dialog" aria-modal="true">
          {spotlight ? (
            <div
              className="tour-spotlight"
              style={{
                top: Math.max(6, spotlight.top - 7),
                left: Math.max(6, spotlight.left - 7),
                width: Math.min(window.innerWidth - 12, spotlight.width + 14),
                height: spotlight.height + 14,
              }}
            />
          ) : <div className="tour-dim" />}
          <section className="tour-card">
            <div className="tour-counter">{activeTourIndex + 1} / {c.steps.length}</div>
            <h2>{step.title}</h2>
            <p>{step.text}</p>
            <p className="tour-guide-link">
              <GuideLink lang={lang} section={step.section} />
            </p>
            <div className="tour-actions">
              <button type="button" onClick={closeTour}>{c.close}</button>
              <div>
                {activeTourIndex > 0 ? <button type="button" onClick={() => setTourIndex(activeTourIndex - 1)}>{c.previous}</button> : null}
                <button className="tour-next" type="button" onClick={() => activeTourIndex === c.steps.length - 1 ? closeTour() : setTourIndex(activeTourIndex + 1)}>
                  {activeTourIndex === c.steps.length - 1 ? c.finish : c.next}
                </button>
              </div>
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
}
