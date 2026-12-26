export type QtyUnit = "kg" | "g" | "l" | "ml" | "cl" | "pc";

export type IngredientLine = {
  name: string;
  displayName?: string;
  qty: string;      // es: "200 g", "2 pcs", "1 tbsp"
  note?: string;
  supplier?: string;
  supplierId?: string;
  supplierProductId?: string;
  supplierCode?: string;
  unitPrice?: number;
  unitPriceUnit?: QtyUnit;
  /** Sub-recipe: id of the fiche used as ingredient. Its cost comes from that fiche. */
  subFicheId?: string;
  /** Usable yield in % after trimming/cleaning (e.g. 70 for fish fillets). Qty is the net quantity. */
  yieldPct?: number;
  /** Not costed on purpose (water, salt, a few herbs): counts as 0 and does not make the cost incomplete. */
  notCosted?: boolean;
};

export type HaccpProcess =
  | "COOK_CHILL"
  | "MARINATION"
  | "VACUUM_PASTEURIZATION"
  | "SOUS_VIDE_COOK"
  | "FREEZING"
  | "THAWING"
  | "HOT_HOLDING"
  | "OTHER";

export type HaccpProfile = {
  process: HaccpProcess;
  packaging: string;
  tempMinC: string;
  tempMaxC: string;
  coreTempC: string;
  holdTimeMin: string;
  shelfLifeValue: string;
  shelfLifeUnit: "hours" | "days" | "months" | "";
  dlcType: "DLC" | "DDM" | "";
  startPoint: "production_date" | "cooling_end" | "opening_date" | "thaw_date" | "receipt_date" | "";
  notes: string;
};

export type StorageProfile = {
  id: string;
  mode: string;
  dlcType: "DLC" | "DDM" | "";
  shelfLifeValue: string;
  shelfLifeUnit: "hours" | "days" | "months" | "";
  tempMinC: string;
  tempMaxC: string;
  startPoint:
    | "receipt_date"
    | "production_date"
    | "cooling_end"
    | "opening_date"
    | "thaw_date"
    | "freezing_date"
    | "";
  allowedTransformations: string[];
  source: "chef_defined" | "imported" | "ai_suggested" | "";
  notes: string;
};

export type LabelHints = {
  labelType: "RAW_MATERIAL" | "PREPARATION" | "TRANSFORMATION" | "OPENED_PRODUCT" | "";
  displayName: string;
  legalName: string;
  allergenDisplayMode: "auto" | "manual" | "hide" | "";
  allergenManualText: string;
  productionLabel: string;
  dlcLabel: string;
  showInternalLot: boolean;
  showSupplierLot: boolean;
  showTempRange: boolean;
  defaultStorageProfileId: string;
  qrTarget: "lot" | "fiche" | "none" | "";
  templateHint: string;
};

/** Étapes de la recette à contrôler (GBPH Restaurateur 2015). */
export type SafetyControlType =
  | "cooking"
  | "cooling"
  | "vacuum"
  | "reheating"
  | "hot_holding"
  | "freezing"
  | "thawing"
  | "raw_fish";

/** Les nombres restent du texte, comme saisis (« 2,5 ») ; lecture : safetyNumber (src/utils/foodSafety.ts). */
export type SafetyControl = {
  type: SafetyControlType;
  /** Température à cœur. */
  tempC?: string;
  /** Cuisson : minutes de tenue à cœur. Autres contrôles : heures maximum. */
  time?: string;
  /** Cuisson sous vide ou à basse température : le bain et l'épaisseur comptent aussi. */
  lowTemp?: boolean;
  bathTempC?: string;
  thicknessMm?: string;
  fishProof?: "bought_frozen" | "farmed_proof" | "frozen_here";
  /** Phrases modifiées par le chef ; absentes, le texte proposé s'affiche dans la langue de l'écran. */
  check?: string;
  action?: string;
  /** Raison d'un réglage moins strict que le repère. */
  reason?: string;
};

export type StorageMode = "FRESH" | "VACUUM" | "FROZEN" | "AMBIENT";

export type StorageRule = {
  mode: StorageMode;
  tempMaxC: string;
  duration: string;
  unit: "hours" | "days" | "months";
  /** D'où vient la durée ; "pending" = pas encore validée. */
  source: "guide" | "lab" | "manufacturer" | "experience" | "pending" | "";
  /** Référence de l'analyse ou du document du fabricant. */
  proof?: string;
  reason?: string;
};

export type FoodSafety = {
  service: "immediate" | "advance" | "";
  controls: SafetyControl[];
  storage: StorageRule[];
};

/** Écrite uniquement par l'API (POST /api/fiches/:id/validate) ; celle envoyée par un client est ignorée. */
export type FicheValidation = {
  validatedAt: string;
  validatedBy: string | null;
  /** Empreinte du contenu validé : si elle ne correspond plus, la fiche est à vérifier de nouveau. */
  fingerprint: string;
};

export type FicheTechnique = {
  id: string;
  title: string;
  category?: string;
  /** Id de la catégorie (Paramètres) ; `category` en garde le nom pour l'aperçu et les exports. */
  categoryId?: string;
  portions: number;
  /** Total quantity produced by the recipe (e.g. 5 l of stock). Used when the fiche is a sub-recipe. */
  batchYieldQty?: number;
  batchYieldUnit?: QtyUnit;
  /** Menu price per portion, VAT included. */
  sellingPriceTtc?: number;
  /** VAT rate applied to the selling price, in % (10 for on-site restaurant food in France). */
  vatRatePct?: number;
  allergens: string[];
  equipment: string[];
  ingredients: IngredientLine[];
  steps: string[];
  foodSafety?: FoodSafety;
  validation?: FicheValidation;
  /** Version lue en base, renvoyée à l'enregistrement pour détecter un conflit ; jamais écrite dans la fiche. */
  revision?: number;
  /** Anciens blocs (avant décembre 2026) : gardés en base, plus affichés ni exportés. */
  haccpProfiles?: HaccpProfile[];
  storageProfiles?: StorageProfile[];
  labelHints?: LabelHints;
  notes?: string;
  createdAt: string;
  updatedAt: string;
};
