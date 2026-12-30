import { GuideLink } from "./LegalLinks";
import { useEffect, useEffectEvent, useState } from "react";
import { fillTemplate, type Lang } from "../i18n";
import { guidedPaths, type GuidedPathId, type PathScreen, type PathStep } from "../utils/guidedPaths";

// « Premiers pas » : les étapes suivent l'ordre du guide ; chacune est cochée par une action réelle (voir App.tsx).
export const ONBOARDING_STEP_IDS = [
  "example",
  "supplier",
  "products",
  "fiche",
  "link",
  "foodcost",
  "hygiene",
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
  /** Propriétaire ou administrateur : voit aussi les parcours des Paramètres. */
  canManage: boolean;
  /** Ouvre l'écran où se trouve l'élément montré. */
  onShowScreen: (screen: PathScreen) => void;
};

type StepText = { title: string; text: string };

const STEP_TARGETS: Array<Omit<PathStep, "title" | "text"> & { id: OnboardingStepId }> = [
  { id: "example", targets: ["library"], section: "ordre" },
  { id: "supplier", targets: ["suppliers"], section: "fournisseurs" },
  { id: "products", targets: ["suppliers"], section: "fournisseurs" },
  { id: "fiche", targets: ["new-fiche"], section: "fiche" },
  { id: "link", targets: ["ingredients"], section: "fiche", screen: "editor" },
  { id: "foodcost", targets: ["foodcost"], section: "food-cost", screen: "editor" },
  { id: "hygiene", targets: ["fs-service"], section: "hygiene", screen: "editor" },
  { id: "export", targets: ["export-fiche"], section: "export", screen: "editor" },
  { id: "guide", targets: ["guide-link"], section: "aide" },
];

const STEP_TEXTS: Record<Lang, StepText[]> = {
  it: [
    { title: "Apri la fiche d'esempio", text: "Tocca « Biblioteca » e apri « Crème mascarpone (exemple) »: guarda come ingredienti, prodotti e prezzi sono collegati." },
    { title: "Aggiungi un fornitore", text: "Tocca « Fornitori », scrivi il nome, poi « Aggiungi il fornitore ». Parti da quello da cui compri di più." },
    { title: "Aggiungi i suoi prodotti", text: "Apri il fornitore e inserisci prodotto, codice, prezzo d'acquisto e prezzo unitario. Listino lungo: « Importa CSV », con il modello." },
    { title: "Crea e salva una fiche", text: "« Nuova fiche »: titolo, categoria, porzioni, ingredienti. Poi « Salva »." },
    { title: "Collega gli ingredienti", text: "Sotto ogni ingrediente indica il fornitore e scegli il prodotto dalla lista: il costo appare subito." },
    { title: "Controlla il food cost", text: "Nell'anteprima il costo deve essere completo, senza « costo parziale ». Un avviso sotto la riga spiega cosa manca." },
    { title: "Completa igiene e allergeni", text: "Tocca gli allergeni, di' quando si serve il piatto, scegli i controlli e la durata. Sotto la sezione leggi cosa manca per validare." },
    { title: "Stampa o esporta", text: "Stampa la fiche o esportala in PDF per la brigata, in JSON per conservarla o usarla con un'IA." },
    { title: "Tieni a portata la guida", text: "In fondo alla pagina: la guida completa, scaricabile in PDF o in testo per un'IA." },
  ],
  fr: [
    { title: "Ouvrir la fiche d'exemple", text: "Touchez « Bibliothèque » et ouvrez « Crème mascarpone (exemple) » : voyez comment ingrédients, produits et prix sont reliés." },
    { title: "Ajouter un fournisseur", text: "Touchez « Fournisseurs », écrivez son nom, puis « Ajouter le fournisseur ». Commencez par celui chez qui vous achetez le plus." },
    { title: "Ajouter ses produits", text: "Ouvrez le fournisseur et saisissez produit, code, prix d'achat et prix unitaire. Tarif long : « Importer CSV », avec le modèle." },
    { title: "Créer et enregistrer une fiche", text: "« Nouvelle fiche » : titre, catégorie, portions, ingrédients. Puis « Enregistrer »." },
    { title: "Relier les ingrédients", text: "Sous chaque ingrédient, indiquez le fournisseur et choisissez le produit dans la liste : le coût apparaît aussitôt." },
    { title: "Vérifier le food cost", text: "Dans l'aperçu, le coût doit être complet, sans « coût partiel ». Un avertissement sous la ligne explique ce qui manque." },
    { title: "Compléter hygiène et allergènes", text: "Touchez les allergènes, dites quand le plat est servi, choisissez contrôles et durée. Sous la section, vous lisez ce qui manque pour valider." },
    { title: "Imprimer ou exporter", text: "Imprimez la fiche ou exportez-la en PDF pour la brigade, en JSON pour la garder ou l'utiliser avec une IA." },
    { title: "Garder le guide sous la main", text: "En bas de page : le guide complet, téléchargeable en PDF ou en texte pour une IA." },
  ],
  en: [
    { title: "Open the example fiche", text: "Tap “Library” and open “Crème mascarpone (exemple)”: see how ingredients, products and prices are linked." },
    { title: "Add a supplier", text: "Tap “Suppliers”, write the name, then “Add the supplier”. Start with the one you buy from most." },
    { title: "Add its products", text: "Open the supplier and enter product, code, purchase price and unit price. For a long price list, use “Import CSV” with the template." },
    { title: "Create and save a fiche", text: "“New fiche”: title, category, portions, ingredients. Then “Save”." },
    { title: "Link the ingredients", text: "Under each ingredient, enter the supplier and pick the product from the list: the cost appears at once." },
    { title: "Check the food cost", text: "In the preview the cost must be complete, with no “partial cost”. A warning under the line explains what is missing." },
    { title: "Complete hygiene and allergens", text: "Tap the allergens, say when the dish is served, choose checks and shelf life. Below the section you can read what is missing to validate." },
    { title: "Print or export", text: "Print the fiche or export it as PDF for the brigade, as JSON to keep it or use it with an AI." },
    { title: "Keep the guide at hand", text: "At the bottom of the page: the full guide, downloadable as PDF or as text for an AI." },
  ],
};

const stepsFor = (lang: Lang): Array<PathStep & StepText & { id: OnboardingStepId }> =>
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
  stepCount: string;
};

const copies: Record<Lang, Copy> = {
  it: {
    guide: "Guida",
    checklist: "Primi passi",
    help: "Percorsi guidati",
    progress: "Completato",
    startTour: "Avvia la visita guidata",
    restartTour: "Rivedi la visita",
    close: "Chiudi",
    previous: "Indietro",
    next: "Avanti",
    finish: "Termina",
    completed: "Fatto",
    toDo: "Da fare",
    helpTitle: "Cosa vuoi fare?",
    helpIntro: "Scegli un compito: ti mostriamo dove toccare. L'applicazione resta utilizzabile, fai ogni passaggio e poi continua.",
    stepCount: "{count} passaggi",
  },
  fr: {
    guide: "Guide",
    checklist: "Premiers pas",
    help: "Parcours guidés",
    progress: "Terminé",
    startTour: "Démarrer la visite guidée",
    restartTour: "Revoir la visite",
    close: "Fermer",
    previous: "Précédent",
    next: "Suivant",
    finish: "Terminer",
    completed: "Fait",
    toDo: "À faire",
    helpTitle: "Que voulez-vous faire ?",
    helpIntro: "Choisissez une tâche : on vous montre où toucher. L'application reste utilisable, faites chaque étape puis continuez.",
    stepCount: "{count} étapes",
  },
  en: {
    guide: "Guide",
    checklist: "First steps",
    help: "Guided paths",
    progress: "Completed",
    startTour: "Start guided tour",
    restartTour: "Replay the tour",
    close: "Close",
    previous: "Previous",
    next: "Next",
    finish: "Finish",
    completed: "Done",
    toDo: "To do",
    helpTitle: "What do you want to do?",
    helpIntro: "Choose a task: we show you where to tap. The app stays usable, do each step then go on.",
    stepCount: "{count} steps",
  },
};

// « mot » : le guillemet ne reste pas seul en fin de ligne.
const keepQuotes = (text: string) => text.replaceAll("« ", "«\u00a0").replaceAll(" »", "\u00a0»");

export default function OnboardingHub({ lang, progress, autoStart, canManage, onChange, onShowScreen }: Props) {
  const c = { ...copies[lang], steps: stepsFor(lang) };
  const paths = guidedPaths(lang, canManage);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<"checklist" | "help">("checklist");
  const [tourIndex, setTourIndex] = useState<number | null>(() =>
    autoStart && !progress.tourSeen ? 0 : null
  );
  // null : la visite « Premiers pas » ; sinon le parcours choisi. tourIndex est l'étape en cours.
  const [pathId, setPathId] = useState<GuidedPathId | null>(null);
  const [spotlight, setSpotlight] = useState<DOMRect | null>(null);
  const completed = new Set(progress.completedSteps);

  const tourSteps: PathStep[] = paths.find((path) => path.id === pathId)?.steps ?? c.steps;
  const activeTourIndex = tourIndex ?? 0;
  const step = tourIndex === null ? null : tourSteps[activeTourIndex];
  // Textes et sélecteurs sont recréés à chaque rendu : l'effet ne dépend que de ces deux chaînes.
  const targetKey = step?.targets.join(" ") ?? "";
  const screen = step?.screen;

  const showScreen = useEffectEvent(onShowScreen);

  useEffect(() => {
    if (tourIndex === null) return;
    const selectors = targetKey.split(" ").map((name) => `[data-tour='${name}']`);
    if (screen && !document.querySelector(selectors[selectors.length - 1])) showScreen(screen);
    let target: HTMLElement | null = null;
    let attempts = 0;
    let timer = 0;
    const update = () => {
      // L'utilisateur a pu changer d'écran : l'élément n'existe plus, la carte reste seule.
      if (target) setSpotlight(target.isConnected ? target.getBoundingClientRect() : null);
    };
    // Par le haut si la section est haute, ou sur téléphone : la carte occupe le bas de l'écran.
    const reveal = (element: HTMLElement) => {
      const fromTop = window.innerWidth <= 640 || element.getBoundingClientRect().height > window.innerHeight * 0.2;
      element.scrollIntoView({ behavior: "smooth", block: fromTop ? "start" : "center" });
    };
    // L'élément peut n'apparaître qu'après le changement d'écran : quelques essais.
    const find = () => {
      // L'élément précis d'abord ; s'il n'existe pas encore (réponse à donner avant), le plus général.
      const known = attempts < 5 ? selectors.slice(0, 1) : selectors;
      target = known.map((selector) => document.querySelector<HTMLElement>(selector)).find(Boolean) ?? null;
      if (target) {
        reveal(target);
        update();
        // Une liste chargée au-dessus (Paramètres) repousse l'élément : on le remontre une fois.
        const height = document.body.scrollHeight;
        timer = window.setTimeout(() => {
          if (target?.isConnected && document.body.scrollHeight !== height) reveal(target);
          update();
        }, 800);
        return;
      }
      attempts += 1;
      if (attempts < 20) timer = window.setTimeout(find, 100);
      else setSpotlight(null);
    };
    timer = window.setTimeout(find, 0);
    // La page change de hauteur quand on répond : le cadre suit.
    const observer = new ResizeObserver(update);
    observer.observe(document.body);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [tourIndex, pathId, targetKey, screen]);

  const closeTour = () => {
    setTourIndex(null);
    if (!progress.tourSeen) onChange({ ...progress, tourSeen: true });
  };
  const onEscape = useEffectEvent(() => {
    if (tourIndex !== null) closeTour();
    else setPanelOpen(false);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (event.key === "Escape") onEscape();
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const startTour = (index = 0, path: GuidedPathId | null = null) => {
    setPanelOpen(false);
    setPathId(path);
    setTourIndex(index);
  };

  // Seules les étapes actuelles comptent (d'anciennes étapes peuvent rester enregistrées).
  const doneCount = c.steps.filter((item) => completed.has(item.id)).length;
  const percentage = Math.round((doneCount / c.steps.length) * 100);

  return (
    <>
      <button className="onboarding-launcher no-print" type="button" onClick={() => setPanelOpen(true)}>
        <span>?</span>
        <strong>{c.guide}</strong>
        <small>{doneCount}/{c.steps.length}</small>
      </button>

      {panelOpen ? (
        <div className="onboarding-backdrop no-print" role="presentation" onMouseDown={() => setPanelOpen(false)}>
          <aside className="onboarding-panel" role="dialog" aria-modal="true" aria-label={c.guide} onMouseDown={(event) => event.stopPropagation()}>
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
                <div className="onboarding-paths">
                  {paths.map((path) => (
                    <button type="button" key={path.id} onClick={() => startTour(0, path.id)}>
                      <strong>{path.title}</strong>
                      <span>{path.text}</span>
                      <small>{fillTemplate(c.stepCount, { count: path.steps.length })}</small>
                    </button>
                  ))}
                </div>
                <p className="onboarding-guide-link">
                  <GuideLink lang={lang} />
                </p>
              </div>
            )}
          </aside>
        </div>
      ) : null}

      {step ? (
        <div className="tour-layer no-print" role="dialog" aria-label={step.title}>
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
            <div className="tour-counter">{activeTourIndex + 1} / {tourSteps.length}</div>
            <h2>{step.title}</h2>
            <p>{keepQuotes(step.text)}</p>
            <p className="tour-guide-link">
              <GuideLink lang={lang} section={step.section} />
            </p>
            <div className="tour-actions">
              <button type="button" onClick={closeTour}>{c.close}</button>
              <div>
                {activeTourIndex > 0 ? <button type="button" onClick={() => setTourIndex(activeTourIndex - 1)}>{c.previous}</button> : null}
                <button className="tour-next" type="button" onClick={() => activeTourIndex === tourSteps.length - 1 ? closeTour() : setTourIndex(activeTourIndex + 1)}>
                  {activeTourIndex === tourSteps.length - 1 ? c.finish : c.next}
                </button>
              </div>
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
}
