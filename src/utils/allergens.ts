// Les 14 allergènes à déclaration obligatoire (règlement INCO 1169/2011, annexe II).
// La fiche garde leur nom français ; l'écran les affiche dans la langue choisie.
// Une saisie libre ancienne (« poisson », « Solfiti », « A verifier ») est reconnue ou signalée, jamais réécrite seule.

import { normalizeName } from "./nameMatch.ts";

export type AllergenLang = "fr" | "it" | "en";
type Allergen = { id: string; fr: string; it: string; en: string; aliases: string[] };

export const ALLERGENS: Allergen[] = [
  { id: "gluten", fr: "Gluten", it: "Glutine", en: "Gluten", aliases: ["blé", "froment", "céréales contenant du gluten", "cereali contenenti glutine", "frumento", "grano", "wheat"] },
  { id: "crustaceans", fr: "Crustacés", it: "Crostacei", en: "Crustaceans", aliases: ["crustacé", "crostaceo", "crustacean", "crevettes"] },
  { id: "eggs", fr: "Œufs", it: "Uova", en: "Eggs", aliases: ["œuf", "oeuf", "oeufs", "uovo", "egg"] },
  { id: "fish", fr: "Poissons", it: "Pesce", en: "Fish", aliases: ["poisson", "pesci"] },
  { id: "peanuts", fr: "Arachides", it: "Arachidi", en: "Peanuts", aliases: ["arachide", "cacahuète", "cacahuètes", "peanut"] },
  { id: "soy", fr: "Soja", it: "Soia", en: "Soy", aliases: ["soya", "soybeans"] },
  { id: "milk", fr: "Lait", it: "Latte", en: "Milk", aliases: ["lactose", "lattosio", "produits laitiers", "lait et produits laitiers", "latticini", "dairy"] },
  { id: "nuts", fr: "Fruits à coque", it: "Frutta a guscio", en: "Tree nuts", aliases: ["fruit à coque", "noix", "amande", "amandes", "noisette", "noisettes", "pistache", "pistaches", "noix de cajou", "frutta secca", "nuts"] },
  { id: "celery", fr: "Céleri", it: "Sedano", en: "Celery", aliases: [] },
  { id: "mustard", fr: "Moutarde", it: "Senape", en: "Mustard", aliases: [] },
  { id: "sesame", fr: "Sésame", it: "Sesamo", en: "Sesame", aliases: ["graines de sésame", "semi di sesamo"] },
  { id: "sulphites", fr: "Sulfites", it: "Solfiti", en: "Sulphites", aliases: ["sulfite", "solfito", "anhydride sulfureux", "anhydride sulfureux et sulfites", "sulfites so2", "so2", "anidride solforosa", "sulfur dioxide"] },
  { id: "lupin", fr: "Lupin", it: "Lupini", en: "Lupin", aliases: ["lupino"] },
  { id: "molluscs", fr: "Mollusques", it: "Molluschi", en: "Molluscs", aliases: ["mollusque", "mollusco", "mollusc", "mollusks"] },
];

const byName = new Map(
  ALLERGENS.flatMap((allergen) =>
    [allergen.fr, allergen.it, allergen.en, ...allergen.aliases].map((name) => [normalizeName(name), allergen] as const)
  )
);

export function findAllergen(text: string): Allergen | null {
  return byName.get(normalizeName(text)) ?? null;
}

/** Textes de la fiche qui ne correspondent à aucun des 14 allergènes (« A verifier »…). */
export function unknownAllergens(list: string[]): string[] {
  return list.filter((text) => text.trim() && !findAllergen(text));
}

/** Coche ou décoche un allergène ; décocher retire aussi ses doublons (« poisson » et « Poisson »). */
export function toggleAllergen(list: string[], id: string): string[] {
  const target = ALLERGENS.find((allergen) => allergen.id === id);
  if (!target) return list;
  const others = list.filter((text) => text.trim() && findAllergen(text)?.id !== id);
  return others.length === list.filter((text) => text.trim()).length ? [...others, target.fr] : others;
}

/** Noms à afficher, sans doublon, dans la langue choisie ; un texte non reconnu reste tel quel. */
export function allergenLabels(list: string[], lang: AllergenLang): string[] {
  return [...new Set(list.filter((text) => text.trim()).map((text) => findAllergen(text)?.[lang] ?? text.trim()))];
}
