import type { Lang } from "../i18n.ts";

export type GuideSection = "ordre" | "fournisseurs" | "csv" | "unites" | "fiche" | "parametres" | "food-cost" | "export" | "hygiene" | "propositions" | "ia" | "aide";

// Parcours guidés de « Guide » (OnboardingHub.tsx) : une tâche réelle, quelques étapes, montrées sur l'écran.
// L'application reste utilisable pendant un parcours : on fait l'étape, puis on touche « Suivant ».

/** Écran à ouvrir pour que l'élément montré existe. */
export type PathScreen = "editor" | "settings";
export type PathStep = {
  title: string;
  text: string;
  /** Sélecteurs data-tour, du plus précis au plus général (le premier présent est montré). */
  targets: string[];
  section: GuideSection;
  screen?: PathScreen;
};
export type GuidedPathId = "partialCost" | "price" | "base" | "hygiene" | "ai";
export type GuidedPath = { id: GuidedPathId; managerOnly?: boolean; title: string; text: string; steps: PathStep[] };

const PLACES: Record<GuidedPathId, { managerOnly?: boolean; steps: Array<Omit<PathStep, "title" | "text">> }> = {
  partialCost: {
    steps: [
      { targets: ["foodcost", "ingredients"], section: "food-cost", screen: "editor" },
      { targets: ["ingredients"], section: "fiche", screen: "editor" },
      { targets: ["ingredients"], section: "unites", screen: "editor" },
      { targets: ["ingredients"], section: "food-cost", screen: "editor" },
    ],
  },
  price: {
    steps: [
      { targets: ["suppliers"], section: "fournisseurs" },
      { targets: ["supplier-products", "suppliers"], section: "fournisseurs" },
      { targets: ["library"], section: "food-cost" },
    ],
  },
  base: {
    steps: [
      { targets: ["batch-yield"], section: "fiche", screen: "editor" },
      { targets: ["save-fiche"], section: "fiche", screen: "editor" },
      { targets: ["ingredients"], section: "fiche", screen: "editor" },
      { targets: ["allergens"], section: "hygiene", screen: "editor" },
    ],
  },
  hygiene: {
    steps: [
      { targets: ["allergens"], section: "hygiene", screen: "editor" },
      { targets: ["fs-service"], section: "hygiene", screen: "editor" },
      { targets: ["fs-controls", "fs-service"], section: "hygiene", screen: "editor" },
      { targets: ["fs-storage", "fs-service"], section: "hygiene", screen: "editor" },
      { targets: ["fs-end"], section: "hygiene", screen: "editor" },
    ],
  },
  ai: {
    managerOnly: true,
    steps: [
      { targets: ["ai-connection"], section: "propositions", screen: "settings" },
      { targets: ["ai-connection"], section: "propositions" },
      { targets: ["proposals", "library"], section: "propositions" },
    ],
  },
};

type PathCopy = { title: string; text: string; steps: Array<[title: string, text: string]> };

const COPIES: Record<Lang, Record<GuidedPathId, PathCopy>> = {
  fr: {
    partialCost: {
      title: "Compléter un coût partiel",
      text: "Trouver ce qui manque et obtenir le vrai coût.",
      steps: [
        ["Lire ce qui manque", "Sous « Coût partiel », la liste nomme chaque ingrédient sans coût et dit pourquoi."],
        ["Relier au fournisseur", "Sur la ligne, indiquez le fournisseur, puis choisissez le produit dans la liste. Le prix vient de son tarif."],
        ["Vérifier la quantité", "Une seule quantité avec son unité : « 500 g », pas « 2-3 kg ». Prix au kilo : écrivez un poids. Prix au litre : un volume."],
        ["Eau, sel, quelques herbes", "Cochez « Non chiffré » : la ligne compte pour 0 et le coût redevient complet."],
      ],
    },
    price: {
      title: "Mettre à jour un prix",
      text: "Un seul changement, toutes les fiches suivent.",
      steps: [
        ["Ouvrir le fournisseur", "Touchez « Fournisseurs », puis le nom de celui qui a changé son prix."],
        ["Changer le prix unitaire", "Modifiez le prix unitaire, puis « Enregistrer ». C'est lui qui compte dans les fiches. « Historique » garde l'ancien."],
        ["Voir l'effet", "Ouvrez une fiche qui utilise ce produit : son coût est déjà à jour. Rien à changer dans la fiche."],
      ],
    },
    base: {
      title: "Réutiliser une base ou une sauce",
      text: "Écrire la sauce une fois, l'utiliser dans tous les plats.",
      steps: [
        ["Dire combien elle produit", "Dans la fiche de la base, écrivez la quantité produite : par exemple 5 l."],
        ["Enregistrer la base", "Elle devient disponible pour les autres fiches."],
        ["L'ajouter au plat", "Dans la fiche du plat, ajoutez un ingrédient, touchez « Utiliser une sous-recette » et choisissez la base. Écrivez la quantité utilisée."],
        ["Reprendre ses allergènes", "L'application signale ceux qui manquent, sans les ajouter toute seule. Ajoutez-les ici."],
      ],
    },
    hygiene: {
      title: "Compléter l'hygiène et valider",
      text: "Allergènes, contrôles et durée, dans l'ordre.",
      steps: [
        ["Allergènes", "Touchez ceux qui sont présents. Regardez aussi les étiquettes et les sous-recettes."],
        ["Quand le plat est-il servi ?", "Tout de suite, ou préparé à l'avance : la suite s'adapte à votre réponse."],
        ["Contrôles", "Choisissez seulement les étapes à surveiller. Les valeurs proposées sont des repères : adaptez-les à votre recette."],
        ["Conservation", "Préparé à l'avance : indiquez où, à quelle température et combien de temps. Dites d'où vient la durée ; sans preuve, choisissez « Pas encore validée »."],
        ["Valider", "Ce qui manque est écrit ici. Quand tout est complet, le propriétaire ou un administrateur valide. Si la recette change, il faut valider de nouveau."],
      ],
    },
    ai: {
      title: "Faire corriger une fiche par votre IA",
      text: "Elle propose, vous décidez.",
      steps: [
        ["Créer l'accès", "Dans « Connecter votre IA », créez un jeton « Lecture + propositions ». Copiez-le tout de suite : il n'est montré qu'une fois."],
        ["Le donner à votre IA", "Collez le jeton dans les réglages de votre IA, jamais dans une conversation. Demandez-lui ensuite de corriger une fiche."],
        ["Relire et décider", "Le bouton « Propositions » apparaît ici, dans le menu. Lisez ce qui est retiré et ajouté, puis « Approuver » ou « Refuser ». Rien ne change avant."],
      ],
    },
  },
  it: {
    partialCost: {
      title: "Completare un costo parziale",
      text: "Trovare ciò che manca e ottenere il costo vero.",
      steps: [
        ["Leggere cosa manca", "Sotto « Costo parziale » la lista nomina ogni ingrediente senza costo e dice perché."],
        ["Collegare al fornitore", "Sulla riga indica il fornitore, poi scegli il prodotto dalla lista. Il prezzo arriva dal suo listino."],
        ["Controllare la quantità", "Una sola quantità con la sua unità: « 500 g », non « 2-3 kg ». Prezzo al chilo: scrivi un peso. Prezzo al litro: un volume."],
        ["Acqua, sale, qualche erba", "Spunta « Non calcolato »: la riga vale 0 e il costo torna completo."],
      ],
    },
    price: {
      title: "Aggiornare un prezzo",
      text: "Un solo cambio, tutte le fiches seguono.",
      steps: [
        ["Aprire il fornitore", "Tocca « Fornitori », poi il nome di quello che ha cambiato prezzo."],
        ["Cambiare il prezzo unitario", "Modifica il prezzo unitario, poi « Salva ». È quello che conta nelle fiches. « Storico » conserva il vecchio."],
        ["Vedere l'effetto", "Apri una fiche che usa questo prodotto: il costo è già aggiornato. Non devi cambiare nulla nella fiche."],
      ],
    },
    base: {
      title: "Riutilizzare una base o una salsa",
      text: "Scrivere la salsa una volta, usarla in tutti i piatti.",
      steps: [
        ["Dire quanto produce", "Nella fiche della base scrivi la quantità prodotta: per esempio 5 l."],
        ["Salvare la base", "Diventa disponibile per le altre fiches."],
        ["Aggiungerla al piatto", "Nella fiche del piatto aggiungi un ingrediente, tocca « Usa una sotto-ricetta » e scegli la base. Scrivi la quantità usata."],
        ["Riportare i suoi allergeni", "L'applicazione segnala quelli che mancano, senza aggiungerli da sola. Aggiungili qui."],
      ],
    },
    hygiene: {
      title: "Completare l'igiene e validare",
      text: "Allergeni, controlli e durata, in ordine.",
      steps: [
        ["Allergeni", "Tocca quelli presenti. Guarda anche le etichette e le sotto-ricette."],
        ["Quando si serve il piatto?", "Subito, o preparato in anticipo: il seguito si adatta alla risposta."],
        ["Controlli", "Scegli solo le fasi da sorvegliare. I valori proposti sono riferimenti: adattali alla tua ricetta."],
        ["Conservazione", "Preparato in anticipo: indica dove, a che temperatura e per quanto. Di' da dove viene la durata; senza prova, scegli « Non ancora validata »."],
        ["Validare", "Ciò che manca è scritto qui. Quando è tutto completo, valida il proprietario o un amministratore. Se la ricetta cambia, va validata di nuovo."],
      ],
    },
    ai: {
      title: "Far correggere una fiche dalla tua IA",
      text: "Lei propone, tu decidi.",
      steps: [
        ["Creare l'accesso", "In « Collega la tua IA » crea un token « Lettura + proposte ». Copialo subito: si vede una volta sola."],
        ["Darlo alla tua IA", "Incolla il token nelle impostazioni della tua IA, mai in una conversazione. Poi chiedile di correggere una fiche."],
        ["Rileggere e decidere", "Il pulsante « Proposte » appare qui, nel menu. Leggi cosa viene tolto e aggiunto, poi « Approva » o « Rifiuta ». Prima non cambia nulla."],
      ],
    },
  },
  en: {
    partialCost: {
      title: "Complete a partial cost",
      text: "Find what is missing and get the real cost.",
      steps: [
        ["Read what is missing", "Under “Partial cost”, the list names each ingredient without a cost and says why."],
        ["Link it to the supplier", "On the line, enter the supplier, then pick the product from the list. The price comes from its price list."],
        ["Check the quantity", "One quantity with its unit: “500 g”, not “2-3 kg”. Price per kilo: write a weight. Price per litre: a volume."],
        ["Water, salt, a few herbs", "Tick “Not costed”: the line counts as 0 and the cost is complete again."],
      ],
    },
    price: {
      title: "Update a price",
      text: "Change it once, every fiche follows.",
      steps: [
        ["Open the supplier", "Tap “Suppliers”, then the one whose price has changed."],
        ["Change the unit price", "Edit the unit price, then “Save”. This is the one the fiches use. “History” keeps the old one."],
        ["See the effect", "Open a fiche that uses this product: its cost is already up to date. Nothing to change in the fiche."],
      ],
    },
    base: {
      title: "Reuse a base or a sauce",
      text: "Write the sauce once, use it in every dish.",
      steps: [
        ["Say how much it makes", "In the base's fiche, enter the quantity produced: for example 5 l."],
        ["Save the base", "It becomes available to the other fiches."],
        ["Add it to the dish", "In the dish's fiche, add an ingredient, tap “Use a sub-recipe” and choose the base. Enter the quantity used."],
        ["Copy its allergens", "The app points out the missing ones, without adding them itself. Add them here."],
      ],
    },
    hygiene: {
      title: "Complete hygiene and validate",
      text: "Allergens, checks and shelf life, in order.",
      steps: [
        ["Allergens", "Tap the ones it contains. Check labels and sub-recipes too."],
        ["When is the dish served?", "Straight away, or made in advance: what follows adapts to your answer."],
        ["Checks", "Choose only the steps to watch. The suggested values are references: adapt them to your recipe."],
        ["Storage", "Made in advance: say where, at what temperature and for how long. Say where the duration comes from; without proof, choose “Not validated yet”."],
        ["Validate", "What is missing is written here. Once complete, the owner or an administrator validates. If the recipe changes, it must be validated again."],
      ],
    },
    ai: {
      title: "Have your AI correct a fiche",
      text: "It proposes, you decide.",
      steps: [
        ["Create the access", "In “Connect your AI”, create a “Read + proposals” token. Copy it straight away: it is shown only once."],
        ["Give it to your AI", "Paste the token in your AI's settings, never in a conversation. Then ask it to correct a fiche."],
        ["Read and decide", "The “Proposals” button appears here, in the menu. Read what is removed and added, then “Approve” or “Reject”. Nothing changes before that."],
      ],
    },
  },
};

export const GUIDED_PATH_IDS = Object.keys(PLACES) as GuidedPathId[];

/** Parcours utiles à cette personne : ceux des Paramètres sont réservés au propriétaire et aux administrateurs. */
export function guidedPaths(lang: Lang, canManage: boolean): GuidedPath[] {
  return GUIDED_PATH_IDS.filter((id) => canManage || !PLACES[id].managerOnly).map((id) => {
    const { steps, managerOnly } = PLACES[id];
    const copy = COPIES[lang][id];
    return {
      id,
      managerOnly,
      title: copy.title,
      text: copy.text,
      steps: steps.map((step, index) => ({ ...step, title: copy.steps[index][0], text: copy.steps[index][1] })),
    };
  });
}
