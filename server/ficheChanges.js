// Modifications proposées sur une fiche existante : lecture stricte, application, vue avant/après.
//
// - Champs permis seulement. Ni prix, ni fournisseur, ni lien produit, ni suppression, ni validation.
// - Contrairement à l'enregistrement de l'application, rien n'est corrigé en silence : une IA reçoit la liste
//   de ce qui ne va pas et recommence.
// - Une ligne d'ingrédient reprise avec `from` garde son fournisseur, son produit et son prix.

import crypto from "node:crypto";

import { findAllergen } from "../src/utils/allergens.ts";
import { normalizeFoodSafety } from "../src/utils/foodSafety.ts";

export const CHANGE_FIELDS = ["title", "portions", "ingredients", "steps", "allergens", "foodSafety", "equipment", "notes"];
const LINE_KEYS = ["from", "name", "qty", "note"];

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value) => (typeof value === "string" ? value.trim() : "");
const label = (line) => clean(line?.displayName) || clean(line?.name);

/** { changes } ou { problems: [{ field, message }] }. `data` : la fiche telle qu'enregistrée. */
export function readChanges(input, data) {
  const problems = [];
  const problem = (field, message) => problems.push({ field, message });
  if (!isRecord(input)) return { problems: [{ field: "changes", message: "An object is expected." }] };

  const text = (field, value, max, { required = false } = {}) => {
    if (typeof value !== "string" || value.length > max || (required && !value.trim())) {
      problem(field, `Text of ${required ? "1" : "0"} to ${max} characters expected.`);
      return "";
    }
    // « � » : le texte d'origine a été mal décodé ; le réécrire tel quel propagerait l'erreur.
    if (value.includes("\uFFFD") || value.includes("\u0000")) problem(field, "Unreadable character (U+FFFD or NUL).");
    return value.trim();
  };
  const list = (field, value, maxItems, maxLength) => {
    if (!Array.isArray(value) || value.length > maxItems) {
      problem(field, `List of at most ${maxItems} texts expected.`);
      return [];
    }
    return value.map((item, index) => text(`${field}[${index}]`, item, maxLength, { required: true }));
  };

  const changes = {};
  for (const [field, value] of Object.entries(input)) {
    if (field === "title") changes.title = text(field, value, 200, { required: true });
    else if (field === "notes") changes.notes = text(field, value, 5000);
    else if (field === "steps") changes.steps = list(field, value, 100, 3000);
    else if (field === "equipment") changes.equipment = list(field, value, 60, 200);
    else if (field === "portions") {
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 100_000) problem(field, "Positive number expected.");
      changes.portions = value;
    } else if (field === "allergens") {
      const names = list(field, value, 14, 80);
      changes.allergens = [...new Set(names.map((name, index) => {
        const allergen = findAllergen(name);
        if (name && !allergen) problem(`allergens[${index}]`, "Not one of the 14 regulated allergens.");
        return allergen?.fr ?? name;
      }))];
    } else if (field === "foodSafety") {
      const safety = normalizeFoodSafety(value);
      const lost = safety ? lostPath(value, safety) : "foodSafety";
      if (lost) problem(`foodSafety${lost === "foodSafety" ? "" : lost}`, "Unknown field or value.");
      else if (JSON.stringify(safety).includes("\uFFFD")) problem(field, "Unreadable character (U+FFFD).");
      changes.foodSafety = safety;
    } else if (field === "ingredients") {
      changes.ingredients = readLines(value, data, text, problem);
    } else problem(field, "This field cannot be changed by a proposal.");
  }
  if (Object.keys(input).length === 0) problem("changes", "At least one change is expected.");
  return problems.length ? { problems } : { changes };
}

function readLines(value, data, text, problem) {
  if (!Array.isArray(value) || value.length === 0 || value.length > 150) {
    problem("ingredients", "List of 1 to 150 lines expected.");
    return [];
  }
  const current = Array.isArray(data.ingredients) ? data.ingredients : [];
  const used = new Set();
  return value.map((line, index) => {
    const at = `ingredients[${index}]`;
    if (!isRecord(line)) {
      problem(at, "An object is expected.");
      return {};
    }
    for (const key of Object.keys(line)) if (!LINE_KEYS.includes(key)) problem(`${at}.${key}`, "Only from, name, qty and note are allowed.");
    const result = {};
    if (line.from !== undefined) {
      if (!Number.isInteger(line.from) || line.from < 0 || line.from >= current.length) problem(`${at}.from`, "No such line in the current fiche.");
      else if (used.has(line.from)) problem(`${at}.from`, "This line is already used.");
      used.add(line.from);
      result.from = line.from;
    }
    if (line.name !== undefined || line.from === undefined) result.name = text(`${at}.name`, line.name, 200, { required: true });
    if (line.qty !== undefined || line.from === undefined) result.qty = text(`${at}.qty`, line.qty ?? "", 80);
    if (line.note !== undefined) result.note = text(`${at}.note`, line.note, 500);
    return result;
  });
}

/** Premier chemin de `input` absent de `kept` (champ inconnu, valeur refusée, doublon) ; null si tout y est. */
function lostPath(input, kept, path = "") {
  if (Array.isArray(input)) {
    if (!Array.isArray(kept) || kept.length !== input.length) return path || "[]";
    for (let i = 0; i < input.length; i += 1) {
      const lost = lostPath(input[i], kept[i], `${path}[${i}]`);
      if (lost) return lost;
    }
    return null;
  }
  if (isRecord(input)) {
    for (const [key, value] of Object.entries(input)) {
      if (value === undefined || value === null || value === false) continue;
      const lost = lostPath(value, kept?.[key], `${path}.${key}`);
      if (lost) return lost;
    }
    return null;
  }
  return kept !== undefined && String(input) === String(kept) ? null : path;
}

/** Nouvelle fiche ; tout ce qui n'est pas proposé reste tel qu'il est en base aujourd'hui. */
export function applyChanges(data, changes) {
  const next = { ...data };
  for (const [field, value] of Object.entries(changes)) {
    if (field !== "ingredients") {
      next[field] = value;
      continue;
    }
    next.ingredients = value.map(({ from, name, qty, note }) => {
      const base = from === undefined ? { name: "", displayName: "", qty: "", note: "" } : { ...data.ingredients[from] };
      if (name !== undefined) {
        base.displayName = name;
        // Sans produit relié, le nom sert aussi à retrouver le prix : les deux restent égaux, comme dans l'éditeur.
        if (!base.supplierProductId && !base.subFicheId) base.name = name;
      }
      if (qty !== undefined) base.qty = qty;
      if (note !== undefined) base.note = note;
      return base;
    });
  }
  return next;
}

/** Ce que la personne compare. Prix et fournisseurs n'y sont pas : un prix mis à jour ne périme pas la proposition. */
export function changesView(data, fields) {
  const texts = (value) => (Array.isArray(value) ? value.map(clean).filter(Boolean) : []);
  const view = {
    title: () => clean(data.title),
    portions: () => (data.portions == null ? null : Number(data.portions)),
    notes: () => clean(data.notes),
    steps: () => texts(data.steps),
    equipment: () => texts(data.equipment),
    allergens: () => texts(data.allergens),
    foodSafety: () => normalizeFoodSafety(data.foodSafety) ?? null,
    ingredients: () =>
      (Array.isArray(data.ingredients) ? data.ingredients : []).map((line) => ({
        name: label(line),
        qty: clean(line?.qty),
        note: clean(line?.note),
        subFicheId: clean(line?.subFicheId) || null,
      })),
  };
  return Object.fromEntries(CHANGE_FIELDS.filter((field) => fields.includes(field)).map((field) => [field, view[field]()]));
}

export const viewDigest = (view) => crypto.createHash("sha256").update(JSON.stringify(CHANGE_FIELDS.map((field) => view[field] ?? null))).digest("hex");
