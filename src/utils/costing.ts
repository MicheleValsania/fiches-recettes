import type { FicheTechnique, IngredientLine, QtyUnit } from "../types/fiche.ts";

export type ParsedQty = {
  value: number;
  unit?: QtyUnit;
  /** Unit as typed when it is not recognised (e.g. "cs", "tbsp"). */
  unknownUnit?: string;
  /** Not computed on purpose: "1.000 g" (thousands or decimals?), "2-3 kg", "1 kg 200 g". */
  ambiguous?: "thousands" | "range" | "several";
};

export type FoodCostSummary = {
  total: number | null;
  calculatedCount: number;
  ingredientCount: number;
  incompleteIngredients: IngredientLine[];
  complete: boolean;
};

const UNIT_ALIASES: Record<string, QtyUnit> = {
  kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg", kilogramme: "kg", kilogrammes: "kg", chilo: "kg", chili: "kg",
  g: "g", gr: "g", grs: "g", gramme: "g", grammes: "g", grammo: "g", grammi: "g", gram: "g", grams: "g",
  l: "l", lt: "l", ltr: "l", litre: "l", litres: "l", litro: "l", litri: "l", liter: "l", liters: "l",
  ml: "ml", millilitre: "ml", millilitres: "ml",
  cl: "cl", centilitre: "cl", centilitres: "cl",
  pc: "pc", pcs: "pc", pce: "pc", pces: "pc", pz: "pc", pezzo: "pc", pezzi: "pc", piece: "pc", pieces: "pc",
  "pièce": "pc", "pièces": "pc", u: "pc", "unité": "pc", "unités": "pc", unite: "pc", unites: "pc",
};

// Décilitre : pas d'unité propre, converti en centilitres.
const SCALED_UNITS: Record<string, { unit: QtyUnit; factor: number }> = {
  dl: { unit: "cl", factor: 10 },
  "décilitre": { unit: "cl", factor: 10 },
  "décilitres": { unit: "cl", factor: 10 },
};

const UNICODE_FRACTIONS: Record<string, string> = { "½": "1/2", "¼": "1/4", "¾": "3/4", "⅓": "1/3", "⅔": "2/3", "⅛": "1/8" };

const toNumber = (text: string) => Number(text.replace(",", "."));

/** Reads the number at the start of `text`; returns it with the rest of the text. */
function readNumber(text: string): { value: number; rest: string; ambiguous?: ParsedQty["ambiguous"] } | null {
  let m = text.match(/^(\d+)\s+(\d+)\/(\d+)(?!\d)/); // 1 1/2
  if (m && Number(m[3]) > 0) return { value: Number(m[1]) + Number(m[2]) / Number(m[3]), rest: text.slice(m[0].length) };
  m = text.match(/^(\d+)\/(\d+)(?!\d)/); // 1/2
  if (m && Number(m[2]) > 0) return { value: Number(m[1]) / Number(m[2]), rest: text.slice(m[0].length) };
  m = text.match(/^\d{1,3}(?:[ '’]\d{3})+(?:[.,]\d+)?(?![\d.,])/); // 1 000 ou 2'500
  if (m) return { value: toNumber(m[0].replace(/[ '’]/g, "")), rest: text.slice(m[0].length) };
  m = text.match(/^[1-9]\d{0,2}(?:\.\d{3})+(?![\d,])/); // 1.000 : milliers ou décimales ? (0.500 = décimales)
  if (m) return { value: 0, rest: text.slice(m[0].length), ambiguous: "thousands" };
  m = text.match(/^\d+(?:[.,]\d+)?/);
  if (m) return { value: toNumber(m[0]), rest: text.slice(m[0].length) };
  return null;
}

/**
 * Lit une quantité de fiche : « 500 ml », « 1,5 kg », « 1/2 l », « 1 1/2 kg », « ½ l »,
 * « 1 000 g », « 2 x 500 g », « env. 200 g ». Ce qui pourrait être mal compris
 * (« 1.000 g », « 2-3 kg », « 1 kg 200 g ») est signalé comme ambigu au lieu d'être deviné.
 */
export function parseQuantity(qty: string): ParsedQty | null {
  let text = qty
    .toLowerCase()
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/(\d)([½¼¾⅓⅔⅛])/g, "$1 $2")
    .replace(/[½¼¾⅓⅔⅛]/g, (char) => UNICODE_FRACTIONS[char])
    .trim()
    .replace(/^(env\.?|environ|circa|ca\.|~|≈|±)\s*/, "");
  if (!text) return null;

  if (/^\d+(?:[.,]\d+)?\s*(?:-|–|à|a|to)\s*\d/.test(text)) return { value: 0, ambiguous: "range" };

  const pack = text.match(/^(\d+(?:[.,]\d+)?)\s*[x×*]\s*(?=\d)/);
  if (pack) {
    const inner = parseQuantity(text.slice(pack[0].length));
    if (!inner || inner.ambiguous) return inner;
    return { ...inner, value: toNumber(pack[1]) * inner.value };
  }

  // Le nombre peut être précédé d'un mot (« beurre 50 g ») : on part du premier chiffre.
  const firstDigit = text.search(/\d/);
  if (firstDigit < 0) return null;
  text = text.slice(firstDigit);
  const number = readNumber(text);
  if (!number) return null;
  if (number.ambiguous) return { value: 0, ambiguous: number.ambiguous };

  const rest = number.rest.trim();
  const unitMatch = rest.match(/^[a-zà-ÿ]+\.?/);
  const unitRaw = unitMatch ? unitMatch[0].replace(/\.$/, "") : "";
  const after = rest.slice(unitMatch ? unitMatch[0].length : 0);
  if (/\d/.test(after)) return { value: 0, ambiguous: "several" };
  if (!unitRaw) return { value: number.value };

  const scaled = SCALED_UNITS[unitRaw];
  if (scaled) return { value: number.value * scaled.factor, unit: scaled.unit };
  const unit = UNIT_ALIASES[unitRaw];
  if (!unit) return { value: number.value, unknownUnit: unitRaw };
  return { value: number.value, unit };
}

export function parseQtyUnit(value: string | null | undefined): QtyUnit | null {
  if (!value) return null;
  return UNIT_ALIASES[value.trim().toLowerCase()] ?? null;
}

/** Quantité convertie dans l'unité d'un prix (kg ↔ g, l ↔ cl ↔ ml, pc) ; null si les familles diffèrent. */
export function qtyInPriceUnit(parsed: ParsedQty, unitPriceUnit: IngredientLine["unitPriceUnit"]): number | null {
  if (!unitPriceUnit || parsed.ambiguous) return null;

  if (unitPriceUnit === "kg") {
    if (parsed.unit === "kg") return parsed.value;
    if (parsed.unit === "g") return parsed.value / 1000;
    return null;
  }

  if (unitPriceUnit === "g") {
    if (parsed.unit === "kg") return parsed.value * 1000;
    if (parsed.unit === "g") return parsed.value;
    return null;
  }

  if (unitPriceUnit === "l") {
    if (parsed.unit === "l") return parsed.value;
    if (parsed.unit === "ml") return parsed.value / 1000;
    if (parsed.unit === "cl") return parsed.value / 100;
    return null;
  }

  if (unitPriceUnit === "ml") {
    if (parsed.unit === "l") return parsed.value * 1000;
    if (parsed.unit === "ml") return parsed.value;
    if (parsed.unit === "cl") return parsed.value * 10;
    return null;
  }

  if (unitPriceUnit === "cl") {
    if (parsed.unit === "l") return parsed.value * 100;
    if (parsed.unit === "ml") return parsed.value / 10;
    if (parsed.unit === "cl") return parsed.value;
    return null;
  }

  if (unitPriceUnit === "pc") {
    // « 1 » sans unité = 1 pièce, mais « 0.03 » sans unité peut être un poids : à préciser.
    if (!parsed.unit && !parsed.unknownUnit && !Number.isInteger(parsed.value)) return null;
    if (!parsed.unit || parsed.unit === "pc") return parsed.value;
    return null;
  }

  return null;
}

export type IngredientCostIssue =
  | { code: "subRecipe" }
  | { code: "noSupplier" }
  | { code: "noProduct" }
  | { code: "noPrice" }
  | { code: "noQty" }
  | { code: "ambiguousQty"; reason: NonNullable<ParsedQty["ambiguous"]> }
  | { code: "missingUnit"; priceUnit: QtyUnit }
  | { code: "unknownUnit"; qtyUnit: string; priceUnit: QtyUnit }
  | { code: "unitMismatch"; qtyUnit: QtyUnit; priceUnit: QtyUnit };

/**
 * Why the cost of an ingredient line cannot be computed (null when it can).
 * The line must already carry the resolved price (unitPrice / unitPriceUnit), as in the preview.
 */
export function ingredientCostIssue(ingredient: IngredientLine): IngredientCostIssue | null {
  if (ingredient.notCosted) return null;
  if (ingredient.unitPrice == null || !ingredient.unitPriceUnit) {
    if (ingredient.subFicheId) return { code: "subRecipe" };
    if (!ingredient.supplier?.trim() && !ingredient.supplierId) return { code: "noSupplier" };
    if (ingredient.supplierProductId) return { code: "noPrice" };
    return { code: "noProduct" };
  }
  const priceUnit = ingredient.unitPriceUnit;
  const parsed = parseQuantity(ingredient.qty || "");
  if (!parsed) return { code: "noQty" };
  if (parsed.ambiguous) return { code: "ambiguousQty", reason: parsed.ambiguous };
  if (qtyInPriceUnit(parsed, priceUnit) != null) return null;
  if (parsed.unknownUnit) return { code: "unknownUnit", qtyUnit: parsed.unknownUnit, priceUnit };
  if (!parsed.unit) return { code: "missingUnit", priceUnit };
  // Familles différentes (poids / volume / pièce) : pas de conversion possible.
  return { code: "unitMismatch", qtyUnit: parsed.unit, priceUnit };
}

/** Usable yield as a 0-1 factor; invalid or missing values mean 100%. */
export function yieldFactor(yieldPct: number | undefined | null): number {
  if (yieldPct == null || !Number.isFinite(yieldPct) || yieldPct <= 0 || yieldPct > 100) return 1;
  return yieldPct / 100;
}

/**
 * Cost of an ingredient line. The quantity is the net quantity used in the recipe:
 * with a yield below 100% the purchased (gross) quantity, and therefore the cost, is higher.
 */
export function computeIngredientCost(ingredient: IngredientLine): number | null {
  if (ingredient.notCosted) return 0;
  if (ingredient.unitPrice == null || !ingredient.unitPriceUnit) return null;
  const parsed = parseQuantity(ingredient.qty || "");
  if (!parsed) return null;

  const qtyUnit = qtyInPriceUnit(parsed, ingredient.unitPriceUnit);
  if (qtyUnit == null) return null;

  return (ingredient.unitPrice * qtyUnit) / yieldFactor(ingredient.yieldPct);
}

export function computeFoodCost(ingredients: IngredientLine[]) {
  return computeFoodCostSummary(ingredients).total;
}

export function computeFoodCostSummary(ingredients: IngredientLine[]): FoodCostSummary {
  let total = 0;
  let calculatedCount = 0;
  const relevantIngredients = ingredients.filter((ingredient) =>
    Boolean(ingredient.name?.trim() || ingredient.displayName?.trim() || ingredient.qty?.trim())
  );
  const incompleteIngredients: IngredientLine[] = [];

  for (const ingredient of relevantIngredients) {
    const cost = computeIngredientCost(ingredient);
    if (cost != null) {
      total += cost;
      calculatedCount += 1;
    } else {
      incompleteIngredients.push(ingredient);
    }
  }

  return {
    total: calculatedCount > 0 ? total : null,
    calculatedCount,
    ingredientCount: relevantIngredients.length,
    incompleteIngredients,
    complete: relevantIngredients.length > 0 && incompleteIngredients.length === 0,
  };
}

export type UnitCost = { unitPrice: number; unit: QtyUnit };

/**
 * Cost of one unit of what the fiche produces, used when the fiche is a sub-recipe:
 * per batch-yield unit (e.g. EUR/l of stock) when set, otherwise per portion ("pc").
 */
export function computeFicheUnitCost(
  totalCost: number | null,
  fiche: Pick<FicheTechnique, "portions" | "batchYieldQty" | "batchYieldUnit">
): UnitCost | null {
  if (totalCost == null) return null;
  const batchQty = Number(fiche.batchYieldQty);
  if (fiche.batchYieldUnit && Number.isFinite(batchQty) && batchQty > 0) {
    return { unitPrice: totalCost / batchQty, unit: fiche.batchYieldUnit };
  }
  const portions = Number(fiche.portions);
  if (Number.isFinite(portions) && portions > 0) {
    return { unitPrice: totalCost / portions, unit: "pc" };
  }
  return null;
}

export const DEFAULT_VAT_RATE_PCT = 10;

export type SellingMetrics = {
  priceHt: number;
  foodCostPct: number;
  marginHt: number;
  coefficient: number;
};

/** Food cost %, margin and multiplier computed on the price excluding VAT. */
export function computeSellingMetrics(
  costPerPortion: number | null,
  sellingPriceTtc: number | null | undefined,
  vatRatePct: number | null | undefined = DEFAULT_VAT_RATE_PCT
): SellingMetrics | null {
  if (costPerPortion == null || costPerPortion <= 0) return null;
  const ttc = Number(sellingPriceTtc);
  if (!Number.isFinite(ttc) || ttc <= 0) return null;
  const vat = Number.isFinite(Number(vatRatePct)) && Number(vatRatePct) >= 0 ? Number(vatRatePct) : DEFAULT_VAT_RATE_PCT;
  const priceHt = ttc / (1 + vat / 100);
  return {
    priceHt,
    foodCostPct: (costPerPortion / priceHt) * 100,
    marginHt: priceHt - costPerPortion,
    coefficient: priceHt / costPerPortion,
  };
}

export function formatCurrency(value: number | string) {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return "€ 0.00";
  return `€ ${num.toFixed(2)}`;
}
