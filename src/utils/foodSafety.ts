// « Hygiène et conservation » d'une fiche : règles partagées par l'application et l'API (server/ficheValidation.js).
// Aucun texte ici (src/utils/foodSafetyText.ts) : seulement les données, ce qui manque et l'état de validation.
//
// Repères : GBPH Restaurateur, version de novembre 2015. Ce sont des valeurs proposées, à adapter par le chef ;
// l'application ne certifie aucune conformité.

import type {
  FicheTechnique,
  FicheValidation,
  FoodSafety,
  SafetyControl,
  SafetyControlType,
  StorageMode,
  StorageRule,
} from "../types/fiche.ts";
import { unknownAllergens } from "./allergens.ts";

export const CONTROL_TYPES: SafetyControlType[] = [
  "cooking", "cooling", "vacuum", "reheating", "hot_holding", "freezing", "thawing", "raw_fish",
];
export const STORAGE_MODES: StorageMode[] = ["FRESH", "VACUUM", "FROZEN", "AMBIENT"];
export const SHELF_LIFE_UNITS = ["hours", "days", "months"] as const;
export const SHELF_LIFE_SOURCES = ["guide", "lab", "manufacturer", "experience", "pending"] as const;
export const FISH_PROOFS = ["bought_frozen", "farmed_proof", "frozen_here"] as const;

/** Moins de 6 °C à cœur en 2 h (p. 96). */
export const COOLING = { tempC: 6, hours: 2 };
/** Au moins 63 °C en moins d'une heure (p. 100). */
export const REHEATING = { tempC: 63, hours: 1 };
/** Au moins 63 °C pendant le service (p. 99). */
export const HOT_HOLDING = { tempC: 63 };
/** Températures maximales (p. 179) : préparations élaborées à l'avance, congelé. */
export const STORAGE_MAX_C: Record<StorageMode, number | null> = { FRESH: 3, VACUUM: 3, FROZEN: -18, AMBIENT: null };
/** Au-delà, une durée fondée sur la seule expérience déclenche un conseil (jamais un blocage). */
export const ANALYSIS_ADVISED_AFTER_DAYS = 3;

const MAX_TEXT = 300;
const MAX_STORAGE_RULES = 10;

/** Nombre saisi (« 63 », « 2,5 ») ; null si vide ou illisible. */
export function safetyNumber(value: string | undefined): number | null {
  const text = (value ?? "").trim().replace(",", ".").replace("−", "-");
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : null;
}
const positive = (value: string | undefined) => (safetyNumber(value) ?? 0) > 0;

export function newControl(type: SafetyControlType): SafetyControl {
  if (type === "cooling") return { type, tempC: String(COOLING.tempC), time: String(COOLING.hours) };
  if (type === "reheating") return { type, tempC: String(REHEATING.tempC), time: String(REHEATING.hours) };
  if (type === "hot_holding") return { type, tempC: String(HOT_HOLDING.tempC) };
  return { type };
}

export function defaultStorageTemp(mode: StorageMode): string {
  const max = STORAGE_MAX_C[mode];
  return max === null ? "" : String(max);
}

export function newStorageRule(mode: StorageMode = "FRESH"): StorageRule {
  return { mode, tempMaxC: defaultStorageTemp(mode), duration: "", unit: mode === "FROZEN" ? "months" : "days", source: "" };
}

/** Réglage moins strict que le repère : une raison est demandée. */
export function isControlSofter(control: SafetyControl): boolean {
  const temp = safetyNumber(control.tempC);
  const time = safetyNumber(control.time);
  if (control.type === "cooling") {
    return (temp !== null && temp > COOLING.tempC) || (time !== null && time > COOLING.hours);
  }
  if (control.type === "reheating") {
    return (temp !== null && temp < REHEATING.tempC) || (time !== null && time > REHEATING.hours);
  }
  if (control.type === "hot_holding") return temp !== null && temp < HOT_HOLDING.tempC;
  return false;
}

export function isStorageSofter(rule: StorageRule): boolean {
  const max = STORAGE_MAX_C[rule.mode];
  const temp = safetyNumber(rule.tempMaxC);
  return max !== null && temp !== null && temp > max;
}

/** Règles de conservation qui comptent : aucune pour un plat servi tout de suite. */
export function activeStorage(safety: FoodSafety | undefined): StorageRule[] {
  return safety?.service === "advance" ? safety.storage : [];
}

export type SafetyIssueCode =
  | "service" | "allergens"
  | "cooking_temp" | "bath_temp" | "thickness" | "control_value" | "fish_proof" | "control_reason"
  | "storage" | "storage_duration" | "storage_temp" | "storage_source" | "storage_pending" | "storage_reason";
export type SafetyIssue = { code: SafetyIssueCode; control?: SafetyControlType; storage?: number };

export function controlIssues(control: SafetyControl): SafetyIssue[] {
  const issues: SafetyIssue[] = [];
  const add = (code: SafetyIssueCode) => issues.push({ code, control: control.type });
  const { type } = control;
  if (type === "cooking") {
    if (!positive(control.tempC)) add("cooking_temp");
    if (control.time?.trim() && !positive(control.time)) add("control_value");
    if (control.lowTemp && !positive(control.bathTempC)) add("bath_temp");
    if (control.lowTemp && !positive(control.thicknessMm)) add("thickness");
  }
  if (type === "cooling" || type === "reheating") {
    if (safetyNumber(control.tempC) === null || !positive(control.time)) add("control_value");
    if (control.thicknessMm?.trim() && !positive(control.thicknessMm)) add("thickness");
  }
  if (type === "hot_holding" && safetyNumber(control.tempC) === null) add("control_value");
  if (type === "raw_fish" && !control.fishProof) add("fish_proof");
  if (isControlSofter(control) && !control.reason?.trim()) add("control_reason");
  return issues;
}

/** Ce qui manque avant de pouvoir valider la fiche. Liste vide : la validation est possible. */
export function foodSafetyIssues(fiche: Pick<FicheTechnique, "allergens" | "foodSafety">): SafetyIssue[] {
  const issues: SafetyIssue[] = [];
  const safety = fiche.foodSafety;
  if (unknownAllergens(fiche.allergens ?? []).length) issues.push({ code: "allergens" });
  if (!safety?.service) return [...issues, { code: "service" }];
  for (const control of safety.controls) issues.push(...controlIssues(control));
  if (safety.service === "advance" && safety.storage.length === 0) issues.push({ code: "storage" });
  activeStorage(safety).forEach((rule, storage) => {
    if (!positive(rule.duration)) issues.push({ code: "storage_duration", storage });
    if (rule.mode !== "AMBIENT" && safetyNumber(rule.tempMaxC) === null) issues.push({ code: "storage_temp", storage });
    if (!rule.source) issues.push({ code: "storage_source", storage });
    if (rule.source === "pending") issues.push({ code: "storage_pending", storage });
    if (isStorageSofter(rule) && !rule.reason?.trim()) issues.push({ code: "storage_reason", storage });
  });
  return issues;
}

/** Durée au froid positif de plus de 3 jours fondée sur la seule expérience : analyse conseillée. */
export function analysisAdvised(rule: StorageRule): boolean {
  if (rule.mode === "FROZEN" || rule.mode === "AMBIENT" || rule.source !== "experience") return false;
  const value = safetyNumber(rule.duration) ?? 0;
  const days = rule.unit === "hours" ? value / 24 : rule.unit === "months" ? value * 30 : value;
  return days > ANALYSIS_ADVISED_AFTER_DAYS;
}

// --- Lecture tolérante : import JSON, ancien enregistrement, corps de requête ---

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const pick = <T extends string>(value: unknown, allowed: readonly T[]): T | undefined =>
  allowed.includes(value as T) ? (value as T) : undefined;
const text = (value: unknown): string | undefined =>
  typeof value === "string" ? value.slice(0, MAX_TEXT) : typeof value === "number" && Number.isFinite(value) ? String(value) : undefined;

/** Ne garde que les champs connus, de type attendu. undefined si le bloc est absent ou illisible. */
export function normalizeFoodSafety(value: unknown): FoodSafety | undefined {
  if (!isRecord(value)) return undefined;
  const controls: SafetyControl[] = [];
  for (const raw of Array.isArray(value.controls) ? value.controls : []) {
    if (!isRecord(raw)) continue;
    const type = pick(raw.type, CONTROL_TYPES);
    if (!type || controls.some((control) => control.type === type)) continue;
    const control: SafetyControl = { type };
    for (const key of ["tempC", "time", "bathTempC", "thicknessMm", "check", "action", "reason"] as const) {
      const field = text(raw[key]);
      if (field !== undefined) control[key] = field;
    }
    if (raw.lowTemp === true) control.lowTemp = true;
    const fishProof = pick(raw.fishProof, FISH_PROOFS);
    if (fishProof) control.fishProof = fishProof;
    controls.push(control);
  }
  const storage: StorageRule[] = [];
  for (const raw of (Array.isArray(value.storage) ? value.storage : []).slice(0, MAX_STORAGE_RULES)) {
    if (!isRecord(raw)) continue;
    const mode = pick(raw.mode, STORAGE_MODES);
    if (!mode) continue;
    const rule: StorageRule = {
      mode,
      tempMaxC: text(raw.tempMaxC) ?? "",
      duration: text(raw.duration) ?? "",
      unit: pick(raw.unit, SHELF_LIFE_UNITS) ?? "days",
      source: pick(raw.source, SHELF_LIFE_SOURCES) ?? "",
    };
    for (const key of ["proof", "reason"] as const) {
      const field = text(raw[key]);
      if (field !== undefined) rule[key] = field;
    }
    storage.push(rule);
  }
  return { service: pick(value.service, ["immediate", "advance"] as const) ?? "", controls, storage };
}

// --- Validation : elle porte sur un contenu précis ---

/** Empreinte courte (cyrb53) : compare deux contenus, sans rôle de sécurité. */
function digest(input: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

type FingerprintSource = Pick<FicheTechnique, "allergens" | "foodSafety" | "ingredients" | "steps">;

/**
 * Empreinte de ce que la validation confirme : ingrédients (nom, quantité, note, sous-recette), étapes,
 * allergènes, hygiène et conservation. Un prix ou un fournisseur n'y entre pas.
 */
export function safetyFingerprint(fiche: FingerprintSource): string {
  const clean = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const safety = normalizeFoodSafety(fiche.foodSafety);
  const controls = [...(safety?.controls ?? [])].sort((a, b) => CONTROL_TYPES.indexOf(a.type) - CONTROL_TYPES.indexOf(b.type));
  return digest(
    JSON.stringify([
      (fiche.ingredients ?? [])
        .map((line) => [clean(line.displayName) || clean(line.name), clean(line.qty), clean(line.note), clean(line.subFicheId)])
        .filter((line) => line.some(Boolean)),
      (fiche.steps ?? []).map(clean).filter(Boolean),
      (fiche.allergens ?? []).map(clean).filter(Boolean).sort(),
      safety?.service ?? "",
      controls.map((c) => [
        c.type, clean(c.tempC), clean(c.time), Boolean(c.lowTemp), clean(c.bathTempC), clean(c.thicknessMm),
        clean(c.fishProof), clean(c.check), clean(c.action), clean(c.reason),
      ]),
      activeStorage(safety).map((r) => [
        r.mode, clean(r.tempMaxC), clean(r.duration), r.unit, r.source, clean(r.proof), clean(r.reason),
      ]),
    ])
  );
}

export type ReviewState = "to_review" | "changed" | "validated";

/** État réel : une fiche validée puis modifiée redevient « à vérifier ». */
export function reviewState(fiche: FingerprintSource & { validation?: FicheValidation }): ReviewState {
  if (!fiche.validation?.fingerprint) return "to_review";
  return fiche.validation.fingerprint === safetyFingerprint(fiche) ? "validated" : "changed";
}
