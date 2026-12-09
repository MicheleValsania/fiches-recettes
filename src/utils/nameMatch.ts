// Comparaison de noms de fournisseurs et de produits, partagée par l'import CSV et la fiche.

/** Clé de comparaison : minuscules, sans accents ni ponctuation, espaces simples. */
export function normalizeName(value: string) {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Formes juridiques ignorées pour comparer des fournisseurs (FR, IT, DE, ES, EN, BE, CH).
const LEGAL_FORMS = new Set([
  "sa", "sas", "sasu", "sarl", "eurl", "sci", "snc", "scop", "ei", "eirl",
  "srl", "srls", "spa", "sapa", "ss",
  "gmbh", "ag", "kg", "ohg", "ug",
  "sl", "slu",
  "ltd", "llc", "inc", "plc", "co", "corp",
  "bv", "nv", "sprl", "sagl",
]);

/**
 * Clé d'un fournisseur : comme normalizeName, sans les formes juridiques et en recollant
 * les sigles écrits avec des points (« A.E.M. SRL » → « aem »).
 */
export function supplierKey(value: string) {
  const words = normalizeName(value).split(" ").filter((word) => word && !LEGAL_FORMS.has(word));
  const joined: string[] = [];
  let acronym = "";
  for (const word of words) {
    if (word.length === 1) {
      acronym += word;
      continue;
    }
    if (acronym) joined.push(acronym);
    acronym = "";
    joined.push(word);
  }
  if (acronym) joined.push(acronym);
  // Une forme juridique écrite avec des points (« S.R.L. ») n'apparaît qu'une fois recollée.
  return joined.filter((word) => !LEGAL_FORMS.has(word)).join(" ");
}

export type NameKind = "supplier" | "product";

const keyFor = (value: string, kind: NameKind) => (kind === "supplier" ? supplierKey(value) : normalizeName(value));

/** Même nom une fois normalisé : il faut réutiliser l'existant sans demander. */
export function sameName(a: string, b: string, kind: NameKind) {
  const left = keyFor(a, kind);
  return Boolean(left) && left === keyFor(b, kind);
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Noms différents mais proches (un nom contenu dans l'autre, ou un mot d'au moins
 * 4 lettres en commun) : à faire confirmer avant de créer un nouvel élément.
 */
export function looksSimilar(candidateRaw: string, existingRaw: string, kind: NameKind = "product") {
  const candidate = keyFor(candidateRaw, kind);
  const existing = keyFor(existingRaw, kind);
  if (!candidate || !existing) return false;
  if (candidate === existing) return normalizeName(candidateRaw) !== normalizeName(existingRaw);

  const hasMeaning = (value: string) => value.length >= 4;
  if (!hasMeaning(candidate) || !hasMeaning(existing)) return false;

  const containsWord = (text: string, word: string) => new RegExp(`\\b${escapeRegExp(word)}\\b`, "i").test(text);
  if (containsWord(existing, candidate) || containsWord(candidate, existing)) return true;

  const significant = (value: string) => value.split(" ").filter((part) => part.length >= 4);
  return (
    significant(candidate).some((part) => containsWord(existing, part)) ||
    significant(existing).some((part) => containsWord(candidate, part))
  );
}

/** Premier élément existant au nom identique (normalisé), sinon le premier au nom proche. */
export function findMatch<T extends { name: string }>(name: string, items: T[], kind: NameKind) {
  const same = items.find((item) => sameName(name, item.name, kind));
  if (same) return { item: same, exact: true as const };
  const similar = items.find((item) => looksSimilar(name, item.name, kind));
  return similar ? { item: similar, exact: false as const } : null;
}
