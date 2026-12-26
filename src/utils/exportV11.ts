import type { FicheTechnique, FoodSafety } from "../types/fiche.ts";
import type { Lang } from "../i18n.ts";
import { DEFAULT_VAT_RATE_PCT } from "./costing.ts";
import { activeStorage, normalizeFoodSafety, reviewState, safetyNumber, type ReviewState } from "./foodSafety.ts";

export type ExportWarning = {
  code: string;
  path: string;
  message: string;
};

type ExportStorageProfile = {
  id: string;
  mode: string;
  dlc_type: "DLC" | "DDM" | null;
  shelf_life: { value: number | null; unit: "hours" | "days" | "months" | null };
  temp_range_c: { min: number | null; max: number | null };
  start_point: string | null;
  allowed_transformations: string[];
  source: "chef_defined" | "imported" | "ai_suggested" | null;
  notes: string | null;
};

type ExportFoodSafety = {
  service: "immediate" | "advance";
  controls: Array<{
    type: string;
    core_temp_c: number | null;
    time: number | null;
    time_unit: "minutes" | "hours" | null;
    low_temp: boolean;
    bath_temp_c: number | null;
    thickness_mm: number | null;
    fish_proof: string | null;
    check: string | null;
    action: string | null;
    reason: string | null;
  }>;
  shelf_life_sources: Array<{ storage_profile_id: string; source: string | null; proof: string | null }>;
};

type ExportFicheV11 = {
  fiche_id: string;
  updated_at: string | null;
  title: string;
  portions: number | null;
  language: "fr" | "it" | "en";
  category: string | null;
  allergens: string[];
  ingredients: Array<{
    ingredient_name_raw: string;
    quantity_raw: string | null;
    note: string | null;
    supplier_name: string | null;
    supplier_id: string | null;
    supplier_product_id: string | null;
    supplier_code: string | null;
    unit_price_value: number | null;
    unit_price_unit: string | null;
    /** Sub-recipe link (fiche_id of another fiche); null for supplier products. */
    sub_fiche_id: string | null;
    /** Usable yield %, the quantity being net. Null means 100%. */
    yield_pct: number | null;
    /** Left out of the cost on purpose (water, salt…): cost 0, still a real ingredient to buy. */
    not_costed: boolean;
  }>;
  /** Total quantity produced by the recipe, used to scale sub-recipes. */
  batch_yield: { value: number; unit: string } | null;
  selling_price: { ttc: number; vat_rate_pct: number } | null;
  procedure_steps: string[];
  haccp_profiles: Array<Record<string, unknown>>;
  storage_profiles: ExportStorageProfile[];
  /** Toujours null : les étiquettes sont gérées dans CookOps. */
  label_hints: null;
  /** « Hygiène et conservation » : ce qu'il faut contrôler, et l'origine de chaque durée. */
  food_safety: ExportFoodSafety | null;
  review_status: ReviewState;
  warnings: ExportWarning[];
};

export type ExportEnvelopeV11 = {
  export_version: "1.1";
  exported_at: string;
  source_app: "fiches-recettes";
  fiches: ExportFicheV11[];
  warnings: ExportWarning[];
};

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuidV4(value: string) {
  return UUID_V4_REGEX.test(value.trim());
}

function hash32(input: string, seed: number) {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function deterministicUuidV4FromText(input: string) {
  const base = `${input}::fiches-recettes::v11`;
  const hex = `${hash32(base, 2166136261)}${hash32(base, 2166136261 ^ 0x9e3779b9)}${hash32(base, 2166136261 ^ 0x85ebca6b)}${hash32(base, 2166136261 ^ 0xc2b2ae35)}`.slice(0, 32);
  const chars = hex.split("");
  chars[12] = "4";
  const variant = Number.parseInt(chars[16] || "0", 16);
  chars[16] = ((variant & 0x3) | 0x8).toString(16);
  const normalized = chars.join("");
  return `${normalized.slice(0, 8)}-${normalized.slice(8, 12)}-${normalized.slice(12, 16)}-${normalized.slice(16, 20)}-${normalized.slice(20, 32)}`;
}

function parseNumberOrNull(value: unknown, path: string, warnings: ExportWarning[]) {
  if (value == null || value === "") return null;
  const parsed = Number.parseFloat(String(value).replace(",", "."));
  if (Number.isNaN(parsed)) {
    warnings.push({
      code: "NUMERIC_PARSE_FAILED",
      path,
      message: `Cannot parse '${String(value)}'`,
    });
    return null;
  }
  return parsed;
}

function toIsoUtc(value: unknown, path: string, warnings: ExportWarning[]) {
  if (!value) return null;
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) {
    warnings.push({
      code: "INVALID_DATE",
      path,
      message: `Cannot parse date '${String(value)}'`,
    });
    return null;
  }
  return date.toISOString();
}

/** Règles de conservation au format v1.1 : seulement « Hygiène et conservation », jamais les anciens profils. */
function mapStorageProfiles(safety: FoodSafety | undefined): ExportStorageProfile[] {
  return activeStorage(safety).map((rule, index) => ({
    id: `storage_${index + 1}`,
    mode: rule.mode,
    dlc_type: rule.mode === "FROZEN" ? "DDM" : rule.mode === "AMBIENT" ? null : "DLC",
    shelf_life: { value: safetyNumber(rule.duration), unit: rule.unit },
    temp_range_c: { min: null, max: safetyNumber(rule.tempMaxC) },
    start_point: "production_date",
    allowed_transformations: [],
    source: "chef_defined",
    notes: rule.reason?.trim() || null,
  }));
}

function mapFoodSafety(safety: FoodSafety | undefined): ExportFoodSafety | null {
  if (!safety?.service) return null;
  const orNull = (value: string | undefined) => value?.trim() || null;
  return {
    service: safety.service,
    controls: safety.controls.map((control) => ({
      type: control.type,
      core_temp_c: safetyNumber(control.tempC),
      time: safetyNumber(control.time),
      time_unit: orNull(control.time) === null ? null : control.type === "cooking" ? "minutes" : "hours",
      low_temp: Boolean(control.lowTemp),
      bath_temp_c: control.lowTemp ? safetyNumber(control.bathTempC) : null,
      thickness_mm: safetyNumber(control.thicknessMm),
      fish_proof: control.fishProof ?? null,
      check: orNull(control.check),
      action: orNull(control.action),
      reason: orNull(control.reason),
    })),
    shelf_life_sources: activeStorage(safety).map((rule, index) => ({
      storage_profile_id: `storage_${index + 1}`,
      source: rule.source || null,
      proof: orNull(rule.proof),
    })),
  };
}

function mapFicheToExportV11(fiche: FicheTechnique, language: Lang, globalWarnings: ExportWarning[]): ExportFicheV11 {
  const warnings: ExportWarning[] = [];

  const ficheIdBase = fiche.id?.trim() || "";
  const fallbackSeed = `${fiche.title || "fiche"}-${fiche.createdAt || fiche.updatedAt || ""}`;
  let ficheId = ficheIdBase;
  if (!ficheIdBase) {
    ficheId = deterministicUuidV4FromText(fallbackSeed);
    globalWarnings.push({
      code: "MISSING_FICHE_ID",
      path: "fiche_id",
      message: `Missing fiche id for title '${fiche.title || "(untitled)"}', fallback generated`,
    });
  } else if (!isUuidV4(ficheIdBase)) {
    ficheId = deterministicUuidV4FromText(`${ficheIdBase}::${fallbackSeed}`);
    globalWarnings.push({
      code: "INVALID_FICHE_ID_NORMALIZED",
      path: "fiche_id",
      message: `Non-UUID fiche id normalized for title '${fiche.title || "(untitled)"}'`,
    });
  }

  const safety = normalizeFoodSafety(fiche.foodSafety);
  const storageProfiles = mapStorageProfiles(safety);
  const portions = parseNumberOrNull(fiche.portions, "portions", warnings);

  // Un plat servi tout de suite n'a pas de conservation : rien à signaler.
  if (storageProfiles.length === 0 && safety?.service !== "immediate") {
    warnings.push({
      code: "MISSING_STORAGE_PROFILES",
      path: "storage_profiles",
      message: "No storage profiles provided",
    });
  }

  return {
    fiche_id: ficheId,
    updated_at: toIsoUtc(fiche.updatedAt, "updated_at", warnings),
    title: fiche.title || "",
    portions,
    language,
    category: fiche.category?.trim() || null,
    allergens: fiche.allergens ?? [],
    ingredients: (fiche.ingredients ?? []).map((ingredient) => ({
      ingredient_name_raw: ingredient.name || "",
      quantity_raw: ingredient.qty || null,
      note: ingredient.note?.trim() || null,
      supplier_name: ingredient.supplier?.trim() || null,
      supplier_id: ingredient.supplierId || null,
      supplier_product_id: ingredient.supplierProductId || null,
      supplier_code: ingredient.supplierCode?.trim() || null,
      unit_price_value: ingredient.unitPrice ?? null,
      unit_price_unit: ingredient.unitPriceUnit ?? null,
      sub_fiche_id: ingredient.subFicheId?.trim() || null,
      yield_pct:
        ingredient.yieldPct != null && ingredient.yieldPct > 0 && ingredient.yieldPct <= 100
          ? ingredient.yieldPct
          : null,
      not_costed: Boolean(ingredient.notCosted),
    })),
    batch_yield:
      fiche.batchYieldUnit && fiche.batchYieldQty != null && fiche.batchYieldQty > 0
        ? { value: fiche.batchYieldQty, unit: fiche.batchYieldUnit }
        : null,
    selling_price:
      fiche.sellingPriceTtc != null && fiche.sellingPriceTtc > 0
        ? { ttc: fiche.sellingPriceTtc, vat_rate_pct: fiche.vatRatePct ?? DEFAULT_VAT_RATE_PCT }
        : null,
    procedure_steps: fiche.steps ?? [],
    haccp_profiles: [],
    storage_profiles: storageProfiles,
    // Étiquettes : gérées dans CookOps.
    label_hints: null,
    food_safety: mapFoodSafety(safety),
    review_status: reviewState(fiche),
    warnings,
  };
}

export function buildExportEnvelopeV11(fiches: FicheTechnique[], language: Lang): ExportEnvelopeV11 {
  const warnings: ExportWarning[] = [];
  return {
    export_version: "1.1",
    exported_at: new Date().toISOString(),
    source_app: "fiches-recettes",
    fiches: fiches.map((fiche) => mapFicheToExportV11(fiche, language, warnings)),
    warnings,
  };
}
