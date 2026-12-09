import { useEffect, useMemo, useRef, useState } from "react";
import type { FicheTechnique, HaccpProfile, IngredientLine, QtyUnit, StorageProfile } from "../types/fiche";
import {
  computeIngredientCost,
  DEFAULT_VAT_RATE_PCT,
  formatCurrency,
  ingredientCostIssue,
  parseQtyUnit,
} from "../utils/costing";
import { costIssueText } from "../utils/costIssueText";
import { findMatch, normalizeName, sameName } from "../utils/nameMatch";
import { GuideLink, type GuideSection } from "./LegalLinks";

/** En dessous, le rendement d'un ingrédient est signalé (le coût est divisé par ce %). */
const LOW_YIELD_PCT = 30;
import { localeByLang, t, type Lang } from "../i18n";
import { listCategories, listFichesFromDb, listSites, type CategoryListItem, type FicheListItem, type Site } from "../utils/db";
import type { SubRecipeCost } from "../utils/subRecipeCosts";
import {
  listSupplierProducts,
  listSuppliers,
  type Supplier,
  type SupplierProduct,
  upsertSupplier,
  upsertSupplierProduct,
} from "../utils/suppliers";

type Props = {
  fiche: FicheTechnique;
  lang: Lang;
  onChange: (next: FicheTechnique) => void;
  getPriceForIngredient: (
    ing: FicheTechnique["ingredients"][number]
  ) => { unitPrice: number | null; unit: string | null } | null;
  onPriceIndexRefresh: (ingredientsv: FicheTechnique["ingredients"]) => Promise<void> | void;
  subRecipeCosts: Record<string, SubRecipeCost>;
  /** Un fournisseur ou un produit vient d'être créé depuis la fiche (message, Premiers pas). */
  onCatalogCreated?: (event: { kind: "supplier" | "product" | "price"; name: string }) => void;
};

const QTY_UNITS: QtyUnit[] = ["kg", "g", "l", "cl", "ml", "pc"];
/** Valeur du sélecteur pour un nom de catégorie qui n'existe plus dans les Paramètres. */
const LEGACY_CATEGORY = "__legacy__";

function optionalNumber(value: string): number | undefined {
  if (value.trim() === "") return undefined;
  const parsed = Number(value.replace(",", "."));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function updateIngredient(
  ingredients: IngredientLine[],
  index: number,
  patch: Partial<IngredientLine>
) {
  return ingredients.map((ing, i) => (i === index ? { ...ing, ...patch } : ing));
}

function updateHaccpProfile(
  profiles: HaccpProfile[],
  index: number,
  patch: Partial<HaccpProfile>
) {
  return profiles.map((profile, i) => (i === index ? { ...profile, ...patch } : profile));
}

function updateStorageProfile(
  profiles: StorageProfile[],
  index: number,
  patch: Partial<StorageProfile>
) {
  return profiles.map((profile, i) => (i === index ? { ...profile, ...patch } : profile));
}

export default function FicheForm({
  fiche,
  lang,
  onChange,
  getPriceForIngredient,
  onPriceIndexRefresh,
  subRecipeCosts,
  onCatalogCreated,
}: Props) {
  // Réponse déjà donnée pour un nom proche d'un existant : une seule question par nom,
  // même si plusieurs champs de la ligne demandent le fournisseur coup sur coup.
  const catalogChoices = useRef(new Map<string, { id: string; name: string } | "new">());
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [categories, setCategories] = useState<CategoryListItem[]>([]);
  const [categorySelectEnabled, setCategorySelectEnabled] = useState(false);
  const [sites, setSites] = useState<Site[]>([]);
  const [productsBySupplier, setProductsBySupplier] = useState<Record<string, SupplierProduct[]>>({});
  const [priceDrafts, setPriceDrafts] = useState<Record<string, { unitPrice: string; unit: string }>>({});
  const [showAdvancedHaccp, setShowAdvancedHaccp] = useState(false);
  const [showAdvancedStorage, setShowAdvancedStorage] = useState(false);
  const [showAdvancedLabel, setShowAdvancedLabel] = useState(false);
  const [subRecipeOptions, setSubRecipeOptions] = useState<FicheListItem[]>([]);

  useEffect(() => {
    let active = true;
    // Archives comprises : une ligne peut déjà pointer vers une fiche archivée.
    listFichesFromDb("include")
      .then((items) => {
        if (active) setSubRecipeOptions(items);
      })
      .catch(() => {
        if (active) setSubRecipeOptions([]);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    listSuppliers()
      .then((items) => {
        if (active) setSuppliers(items);
      })
      .catch(() => {
        if (active) setSuppliers([]);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    listSites()
      .then((items) => {
        if (active) setSites(items);
      })
      .catch(() => undefined);
    listCategories()
      .then((items) => {
        if (!active) return;
        if (items.length > 0) {
          setCategories(items);
          setCategorySelectEnabled(true);
          return;
        }
        setCategories([]);
        setCategorySelectEnabled(false);
      })
      .catch(() => {
        if (!active) return;
        setCategories([]);
        setCategorySelectEnabled(false);
      });
    return () => {
      active = false;
    };
  }, []);


  // Groupes du sélecteur : un par point de vente, dans l'ordre des Paramètres.
  const categoryGroups = useMemo(() => {
    const groups = sites.map((site) => ({
      site,
      items: categories.filter((item) => (item.siteId ?? item.pointVente) === site.id),
    }));
    const orphans = categories.filter((item) => !sites.some((site) => site.id === (item.siteId ?? item.pointVente)));
    if (orphans.length) groups.push({ site: { id: "", name: "", sortOrder: 999 }, items: orphans });
    return groups.filter((group) => group.items.length > 0);
  }, [categories, sites]);

  // Catégorie de la fiche : par son id, sinon par son nom (fiches d'avant les ids).
  const selectedCategory = useMemo(() => {
    const byId = fiche.categoryId ? categories.find((item) => item.id === fiche.categoryId) : undefined;
    if (byId) return byId;
    const current = (fiche.category ?? "").trim().toLowerCase();
    return current ? categories.find((item) => item.displayName.toLowerCase() === current) : undefined;
  }, [categories, fiche.category, fiche.categoryId]);

  const legacyCategoryValue = selectedCategory ? "" : (fiche.category ?? "").trim();

  const set = (patch: Partial<FicheTechnique>) => {
    onChange({ ...fiche, ...patch, updatedAt: new Date().toISOString() });
  };

  const addIngredient = () => {
    set({
      ingredients: [...fiche.ingredients, { name: "", displayName: "", qty: "", note: "" }],
    });
  };

  const removeIngredient = (idx: number) => {
    set({ ingredients: fiche.ingredients.filter((_, i) => i !== idx) });
  };

  const addStep = () => set({ steps: [...fiche.steps, ""] });
  const removeStep = (idx: number) => set({ steps: fiche.steps.filter((_, i) => i !== idx) });

  const moveItem = <T,>(items: T[], from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items;
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    return next;
  };

  const insertItem = <T,>(items: T[], index: number, item: T) => {
    const next = [...items];
    next.splice(index, 0, item);
    return next;
  };

  const addEquipment = () => set({ equipment: [...fiche.equipment, ""] });
  const removeEquipment = (idx: number) => set({ equipment: fiche.equipment.filter((_, i) => i !== idx) });

  const addAllergen = () => set({ allergens: [...fiche.allergens, ""] });
  const removeAllergen = (idx: number) => set({ allergens: fiche.allergens.filter((_, i) => i !== idx) });

  const addHaccpProfile = () =>
    set({
      haccpProfiles: [
        ...(fiche.haccpProfiles ?? []),
        {
          process: "COOK_CHILL",
          packaging: "",
          tempMinC: "",
          tempMaxC: "",
          coreTempC: "",
          holdTimeMin: "",
          shelfLifeValue: "",
          shelfLifeUnit: "",
          dlcType: "DLC",
          startPoint: "production_date",
          notes: "",
        },
      ],
    });
  const removeHaccpProfile = (idx: number) =>
    set({ haccpProfiles: (fiche.haccpProfiles ?? []).filter((_, i) => i !== idx) });
  const addStorageProfile = () =>
    set({
      storageProfiles: [
        ...(fiche.storageProfiles ?? []),
        {
          id: `profile_${Date.now()}`,
          mode: "",
          dlcType: "",
          shelfLifeValue: "",
          shelfLifeUnit: "",
          tempMinC: "",
          tempMaxC: "",
          startPoint: "",
          allowedTransformations: [],
          source: "chef_defined",
          notes: "",
        },
      ],
    });
  const removeStorageProfile = (idx: number) =>
    set({ storageProfiles: (fiche.storageProfiles ?? []).filter((_, i) => i !== idx) });

  const ensureSupplier = async (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const match = findMatch(trimmed, suppliers, "supplier");
    if (match?.exact) return match.item;
    if (match) {
      const key = `supplier::${normalizeName(trimmed)}`;
      let choice = catalogChoices.current.get(key);
      if (!choice) {
        const useExisting = window.confirm(
          t(lang, "confirm.ficheSupplierSimilar", { name: trimmed, existing: match.item.name })
        );
        choice = useExisting ? match.item : "new";
        catalogChoices.current.set(key, choice);
      }
      if (choice !== "new") return suppliers.find((s) => s.id === choice.id) ?? match.item;
    }
    const created = await upsertSupplier(trimmed);
    setSuppliers((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
    onCatalogCreated?.({ kind: "supplier", name: created.name });
    return created;
  };

  const ensureSupplierId = async (ing: IngredientLine, idx: number) => {
    const name = (ing.supplier ?? "").trim();
    if (!name) return null;
    if (ing.supplierId) return ing.supplierId;
    const supplier = await ensureSupplier(name);
    if (!supplier) return null;
    set({
      ingredients: updateIngredient(fiche.ingredients, idx, {
        supplier: supplier.name,
        supplierId: supplier.id,
      }),
    });
    await loadProducts(supplier.id);
    return supplier.id;
  };

  const loadProducts = async (supplierId: string) => {
    if (productsBySupplier[supplierId]) return productsBySupplier[supplierId];
    const items = await listSupplierProducts(supplierId);
    setProductsBySupplier((prev) => ({ ...prev, [supplierId]: items }));
    return items;
  };

  const ensureSupplierProduct = async (
    supplierId: string,
    name: string,
    unitPrice: number | null,
    unit: string | null
  ) => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const items = await loadProducts(supplierId);
    const match = findMatch(trimmed, items, "product");
    if (match?.exact) return match.item;
    if (match) {
      const key = `product::${supplierId}::${normalizeName(trimmed)}`;
      let choice = catalogChoices.current.get(key);
      if (!choice) {
        const useExisting = window.confirm(
          t(lang, "confirm.ficheProductSimilar", { name: trimmed, existing: match.item.name })
        );
        choice = useExisting ? match.item : "new";
        catalogChoices.current.set(key, choice);
      }
      if (choice !== "new") return items.find((p) => p.id === choice.id) ?? match.item;
    }
    const created = await upsertSupplierProduct(supplierId, trimmed, null, null, null, unitPrice, unit);
    onCatalogCreated?.({ kind: "product", name: created.name });
    if (created.unitPrice != null) onCatalogCreated?.({ kind: "price", name: created.name });
    setProductsBySupplier((prev) => ({
      ...prev,
      [supplierId]: [...(prev[supplierId] || []), created].sort((a, b) => a.name.localeCompare(b.name)),
    }));
    return created;
  };

  const writeSupplierProduct = async (
    supplierId: string,
    name: string,
    unitPrice: number | null,
    unit: string | null
  ) => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    // L'enregistrement remplace toute la ligne du tarif : on garde le code et le prix
    // d'origine du produit existant, que la fiche ne modifie pas.
    const existing = (await loadProducts(supplierId)).find((p) => p.name === trimmed);
    const created = await upsertSupplierProduct(
      supplierId,
      trimmed,
      existing?.supplierCode ?? null,
      existing?.sourcePrice ?? null,
      existing?.sourceUnit ?? null,
      unitPrice,
      unit
    );
    if (unitPrice != null) onCatalogCreated?.({ kind: "price", name: created.name });
    setProductsBySupplier((prev) => ({
      ...prev,
      [supplierId]: [...(prev[supplierId] || []).filter((p) => p.id !== created.id), created].sort((a, b) =>
        a.name.localeCompare(b.name)
      ),
    }));
    return created;
  };

  const labelHints = fiche.labelHints ?? {
    labelType: "",
    displayName: "",
    legalName: "",
    allergenDisplayMode: "",
    allergenManualText: "",
    productionLabel: "",
    dlcLabel: "",
    showInternalLot: false,
    showSupplierLot: false,
    showTempRange: false,
    defaultStorageProfileId: "",
    qrTarget: "",
    templateHint: "",
  };

  return (
    <div className="form">
      <h2 className="section-title">{t(lang, "form.editorTitle")}</h2>

      <label className="field">
        <span className="field-label">{t(lang, "form.title")}</span>
        <input
          className="input"
          value={fiche.title}
          onChange={(e) => set({ title: e.target.value })}
          placeholder={t(lang, "form.titlePlaceholder")}
        />
      </label>

      <div className="field-row">
        <label className="field">
          <span className="field-label">{t(lang, "form.category")}</span>
          {categorySelectEnabled ? (
            <select
              className="input"
              value={selectedCategory ? selectedCategory.id : legacyCategoryValue ? LEGACY_CATEGORY : ""}
              onChange={(e) => {
                const chosen = categories.find((item) => item.id === e.target.value);
                if (chosen) set({ categoryId: chosen.id, category: chosen.displayName });
                else if (!e.target.value) set({ categoryId: undefined, category: "" });
              }}
            >
              <option value="">{t(lang, "form.categorySelectPlaceholder")}</option>
              {legacyCategoryValue ? (
                <option value={LEGACY_CATEGORY}>
                  {t(lang, "form.categoryCurrentValue", { value: legacyCategoryValue })}
                </option>
              ) : null}
              {categoryGroups.map((group) => (
                <optgroup key={group.site.id || "other"} label={group.site.name || t(lang, "form.categoryGroupOther")}>
                  {group.items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.displayName}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          ) : (
            <input
              className="input"
              value={fiche.category ?? ""}
              onChange={(e) => set({ category: e.target.value })}
              placeholder={t(lang, "form.categoryPlaceholder")}
            />
          )}
        </label>
        <label className="field field-compact">
          <span className="field-label">{t(lang, "form.portions")}</span>
          <input
            className="input"
            type="number"
            min={1}
            value={fiche.portions > 0 ? fiche.portions : ""}
            onChange={(e) => {
              const next = e.target.value;
              if (next === "") {
                set({ portions: 0 });
                return;
              }
              set({ portions: Math.max(1, Number(next) || 1) });
            }}
            onBlur={() => {
              if (!fiche.portions || fiche.portions < 1) {
                set({ portions: 1 });
              }
            }}
          />
        </label>
      </div>

      <div className="field-row field-row--costing">
        <label className="field">
          <span className="field-label">{t(lang, "form.batchYield")}</span>
          <span className="input-group">
            <input
              className="input"
              type="number"
              min={0}
              step="0.01"
              value={fiche.batchYieldQty ?? ""}
              onChange={(e) => set({ batchYieldQty: optionalNumber(e.target.value) })}
              placeholder={t(lang, "form.batchYieldPlaceholder")}
            />
            <select
              className="input input-unit"
              value={fiche.batchYieldUnit ?? ""}
              onChange={(e) => set({ batchYieldUnit: parseQtyUnit(e.target.value) ?? undefined })}
            >
              <option value="">{t(lang, "form.unitLabel")}</option>
              {QTY_UNITS.map((unit) => (
                <option key={unit} value={unit}>
                  {unit}
                </option>
              ))}
            </select>
          </span>
          <span className="field-hint">{t(lang, "form.batchYieldHint")}</span>
        </label>
        <label className="field">
          <span className="field-label">{t(lang, "form.sellingPrice")}</span>
          <input
            className="input input-price"
            type="number"
            min={0}
            step="0.01"
            value={fiche.sellingPriceTtc ?? ""}
            onChange={(e) => set({ sellingPriceTtc: optionalNumber(e.target.value) })}
            placeholder="0.00"
          />
        </label>
        <label className="field">
          <span className="field-label">{t(lang, "form.vatRate")}</span>
          <input
            className="input input-price"
            type="number"
            min={0}
            max={30}
            step="0.1"
            value={fiche.vatRatePct ?? ""}
            onChange={(e) => set({ vatRatePct: optionalNumber(e.target.value) })}
            placeholder={String(DEFAULT_VAT_RATE_PCT)}
          />
        </label>
      </div>

      <div className="divider" />

      <div className="section-header" data-tour="ingredients">
        <h3>{t(lang, "form.ingredients")}</h3>
        <button className="btn btn-ghost" type="button" onClick={addIngredient}>
          {t(lang, "form.addIngredient")}
        </button>
      </div>

      <div className="list">
        {fiche.ingredients.map((ing, idx) => (
          <div key={idx} className="ingredient-card">
            <div className="grid-row grid-ingredients-main">
              <input
                className="input"
                value={ing.displayName ?? ing.name}
                onChange={(e) => {
                  const displayValue = e.target.value;
                  set({
                    ingredients: updateIngredient(fiche.ingredients, idx, {
                      displayName: displayValue,
                    }),
                  });
                }}
                placeholder={t(lang, "form.ingredientPlaceholder")}
              />
              <input
                className="input"
                value={ing.qty}
                onChange={(e) => set({ ingredients: updateIngredient(fiche.ingredients, idx, { qty: e.target.value }) })}
                placeholder={t(lang, "form.qtyPlaceholder")}
              />
              <input
                className="input"
                value={ing.note ?? ""}
                onChange={(e) => set({ ingredients: updateIngredient(fiche.ingredients, idx, { note: e.target.value }) })}
                placeholder={t(lang, "form.notePlaceholder")}
              />
              <button
                className="icon-button icon-small"
                type="button"
                onClick={() => removeIngredient(idx)}
                title={t(lang, "form.remove")}
              >
                x
              </button>
              <button
                className="icon-button icon-small"
                type="button"
                onClick={() => set({ ingredients: moveItem(fiche.ingredients, idx, idx - 1) })}
                disabled={idx === 0}
                title={t(lang, "form.moveUp")}
              >
                ^
              </button>
              <button
                className="icon-button icon-small"
                type="button"
                onClick={() => set({ ingredients: moveItem(fiche.ingredients, idx, idx + 1) })}
                disabled={idx === fiche.ingredients.length - 1}
                title={t(lang, "form.moveDown")}
              >
                v
              </button>
              <button
                className="icon-button icon-small"
                type="button"
                onClick={() =>
                  set({
                    ingredients: insertItem(fiche.ingredients, idx + 1, { name: "", displayName: "", qty: "", note: "" }),
                  })
                }
                title={t(lang, "form.addBelow")}
              >
                +
              </button>
            </div>

            <div className="ingredient-kind">
              <button
                className="btn btn-ghost btn-compact"
                type="button"
                onClick={() =>
                  set({
                    ingredients: updateIngredient(
                      fiche.ingredients,
                      idx,
                      ing.subFicheId !== undefined
                        ? { subFicheId: undefined }
                        : {
                            subFicheId: "",
                            supplier: undefined,
                            supplierId: undefined,
                            supplierProductId: undefined,
                            supplierCode: undefined,
                            unitPrice: undefined,
                            unitPriceUnit: undefined,
                            yieldPct: undefined,
                          }
                    ),
                  })
                }
              >
                {ing.subFicheId !== undefined ? t(lang, "form.useProduct") : t(lang, "form.useSubRecipe")}
              </button>
              <label className="field-checkbox ingredient-not-costed" title={t(lang, "form.notCostedHint")}>
                <input
                  type="checkbox"
                  checked={Boolean(ing.notCosted)}
                  onChange={(e) =>
                    set({
                      ingredients: updateIngredient(fiche.ingredients, idx, {
                        notCosted: e.target.checked || undefined,
                      }),
                    })
                  }
                />
                {t(lang, "form.notCosted")}
              </label>
            </div>

            {ing.subFicheId !== undefined ? (
              <div className="grid-row grid-ingredients-subrecipe">
                <select
                  className="input"
                  value={ing.subFicheId}
                  onChange={(e) => {
                    const selected = subRecipeOptions.find((item) => item.id === e.target.value);
                    const title = selected?.title ?? "";
                    set({
                      ingredients: updateIngredient(fiche.ingredients, idx, {
                        subFicheId: e.target.value,
                        name: title,
                        displayName: !ing.displayName || ing.displayName === ing.name ? title : ing.displayName,
                      }),
                    });
                  }}
                >
                  <option value="">{t(lang, "form.subRecipeSelect")}</option>
                  {subRecipeOptions
                    .filter((item) => item.id !== fiche.id && (!item.archivedAt || item.id === ing.subFicheId))
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.title || item.id}
                        {item.archivedAt ? ` (${t(lang, "app.archivedTag")})` : ""}
                      </option>
                    ))}
                </select>
                <div className="subrecipe-info muted">
                  {(() => {
                    if (!ing.subFicheId) return t(lang, "form.subRecipeHint");
                    const cost = subRecipeCosts[ing.subFicheId];
                    if (!cost) return t(lang, "form.subRecipeLoading");
                    if (cost.error) {
                      const errorKeys = {
                        missing: "form.subRecipeError.missing",
                        cycle: "form.subRecipeError.cycle",
                        depth: "form.subRecipeError.depth",
                        no_yield: "form.subRecipeError.no_yield",
                      } as const;
                      return t(lang, errorKeys[cost.error]);
                    }
                    const unitCost =
                      cost.unitPrice != null && cost.unit
                        ? `${formatCurrency(cost.unitPrice)} / ${cost.unit === "pc" ? t(lang, "form.portionUnit") : cost.unit}`
                        : "-";
                    return cost.complete ? unitCost : `${unitCost} · ${t(lang, "form.subRecipePartial")}`;
                  })()}
                </div>
                <div className="cost-chip">
                  {(() => {
                    const info = getPriceForIngredient(ing);
                    const unit = parseQtyUnit(info?.unit);
                    const cost =
                      info?.unitPrice != null && unit
                        ? computeIngredientCost({ ...ing, unitPrice: info.unitPrice, unitPriceUnit: unit })
                        : null;
                    return cost != null ? formatCurrency(cost) : "-";
                  })()}
                </div>
              </div>
            ) : (
            <div className="grid-row grid-ingredients-extra">
              <input
                className="input"
                list={`supplier-products-${idx}`}
                value={ing.name}
                onChange={(e) => {
                  const productValue = e.target.value;
                  set({
                    ingredients: updateIngredient(fiche.ingredients, idx, {
                      name: productValue,
                      supplierProductId: undefined,
                      displayName:
                        !ing.displayName || ing.displayName === ing.name ? productValue : ing.displayName,
                    }),
                  });
                }}
                onBlur={async (e) => {
                  // À lire avant tout await : React remet currentTarget à null une fois l'événement passé.
                  const value = e.currentTarget.value;
                  if (!value.trim()) return;
                  const supplierId = await ensureSupplierId(ing, idx);
                  if (!supplierId) return;
                  const items = await loadProducts(supplierId);
                  const match = items.find((p) => sameName(value, p.name, "product"));
                  if (match) {
                    const nextIngredients = updateIngredient(fiche.ingredients, idx, {
                      name: match.name,
                      supplierId,
                      supplierProductId: match.id,
                      unitPrice: undefined,
                      unitPriceUnit: undefined,
                      displayName:
                        !ing.displayName || ing.displayName === ing.name ? match.name : ing.displayName,
                    });
                    set({ ingredients: nextIngredients });
                    await onPriceIndexRefresh(nextIngredients);
                    return;
                  }
                  const created = await ensureSupplierProduct(supplierId, value, null, null);
                  if (created) {
                    const nextIngredients = updateIngredient(fiche.ingredients, idx, {
                      name: created.name,
                      supplierId,
                      supplierProductId: created.id,
                      displayName:
                        !ing.displayName || ing.displayName === ing.name ? created.name : ing.displayName,
                    });
                    set({ ingredients: nextIngredients });
                    await onPriceIndexRefresh(nextIngredients);
                  }
                }}
                placeholder={t(lang, "form.productPlaceholder")}
              />
              <datalist id={`supplier-products-${idx}`}>
                {(ing.supplierId ? productsBySupplier[ing.supplierId] || [] : []).map((p) => (
                  <option key={p.id} value={p.name} />
                ))}
              </datalist>
              <input
                className="input"
                list={`supplier-list-${idx}`}
                value={ing.supplier ?? ""}
                onChange={(e) => {
                  const value = e.target.value;
                  set({
                    ingredients: updateIngredient(fiche.ingredients, idx, {
                      supplier: value,
                      supplierId: undefined,
                      supplierProductId: undefined,
                      unitPrice: undefined,
                      unitPriceUnit: undefined,
                    }),
                  });
                }}
                onBlur={async (e) => {
                  const value = e.currentTarget.value;
                  if (!value.trim()) return;
                  const supplier = await ensureSupplier(value);
                  if (!supplier) return;
                  set({
                    ingredients: updateIngredient(fiche.ingredients, idx, {
                      supplier: supplier.name,
                      supplierId: supplier.id,
                    }),
                  });
                  await loadProducts(supplier.id);
                }}
                placeholder={t(lang, "form.supplierPlaceholder")}
              />
              <datalist id={`supplier-list-${idx}`}>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.name} />
                ))}
              </datalist>
              <input
                className="input input-price"
                type="number"
                min={0}
                step="0.01"
                value={
                  priceDrafts[String(idx)]?.unitPrice ??
                  (getPriceForIngredient(ing)?.unitPrice != null
                    ? String(getPriceForIngredient(ing)?.unitPrice)
                    : "")
                }
                onChange={(e) =>
                  setPriceDrafts((prev) => ({
                    ...prev,
                    [String(idx)]: {
                      unitPrice: e.target.value,
                      unit: prev[String(idx)]?.unit ?? (getPriceForIngredient(ing)?.unit ?? ""),
                    },
                  }))
                }
                onBlur={async () => {
                  const supplierId = await ensureSupplierId(ing, idx);
                  if (!supplierId || !ing.name.trim()) return;
                  const draft = priceDrafts[String(idx)];
                  const unitPrice =
                    draft?.unitPrice === "" ? null : Number(draft?.unitPrice ?? getPriceForIngredient(ing)?.unitPrice ?? "");
                  const unit = (draft?.unit ?? getPriceForIngredient(ing)?.unit ?? "") || null;
                  const created = await writeSupplierProduct(supplierId, ing.name, unitPrice, unit);
                  if (created) {
                    const nextIngredients = updateIngredient(fiche.ingredients, idx, {
                      supplierProductId: created.id,
                    });
                    set({ ingredients: nextIngredients });
                    await onPriceIndexRefresh(nextIngredients);
                  }
                  setPriceDrafts((prev) => {
                    const next = { ...prev };
                    delete next[String(idx)];
                    return next;
                  });
                }}
                placeholder={t(lang, "form.unitPricePlaceholder")}
              />
              <select
                className="input input-unit"
                value={priceDrafts[String(idx)]?.unit ?? getPriceForIngredient(ing)?.unit ?? ""}
                onChange={(e) =>
                  setPriceDrafts((prev) => ({
                    ...prev,
                    [String(idx)]: {
                      unitPrice: prev[String(idx)]?.unitPrice ?? "",
                      unit: e.target.value,
                    },
                  }))
                }
                onBlur={async () => {
                  const supplierId = await ensureSupplierId(ing, idx);
                  if (!supplierId || !ing.name.trim()) return;
                  const draft = priceDrafts[String(idx)];
                  const unitPrice =
                    draft?.unitPrice === "" ? null : Number(draft?.unitPrice ?? getPriceForIngredient(ing)?.unitPrice ?? "");
                  const unit = (draft?.unit ?? getPriceForIngredient(ing)?.unit ?? "") || null;
                  const created = await writeSupplierProduct(supplierId, ing.name, unitPrice, unit);
                  if (created) {
                    const nextIngredients = updateIngredient(fiche.ingredients, idx, {
                      supplierProductId: created.id,
                    });
                    set({ ingredients: nextIngredients });
                    await onPriceIndexRefresh(nextIngredients);
                  }
                  setPriceDrafts((prev) => {
                    const next = { ...prev };
                    delete next[String(idx)];
                    return next;
                  });
                }}
              >
                <option value="">{t(lang, "form.unitLabel")}</option>
                <option value="kg">EUR/kg</option>
                <option value="g">EUR/g</option>
                <option value="l">EUR/l</option>
                <option value="ml">EUR/ml</option>
                <option value="cl">EUR/cl</option>
                <option value="pc">EUR/pc</option>
              </select>
              <input
                className="input input-price"
                type="number"
                min={1}
                max={100}
                step="1"
                value={ing.yieldPct ?? ""}
                onChange={(e) =>
                  set({ ingredients: updateIngredient(fiche.ingredients, idx, { yieldPct: optionalNumber(e.target.value) }) })
                }
                placeholder={t(lang, "form.yieldPlaceholder")}
                title={t(lang, "form.yieldHint")}
              />
              <div className="cost-chip">
                {(() => {
                  if (ing.notCosted) return t(lang, "preview.notCosted");
                  const info = getPriceForIngredient(ing);
                  const unitPrice = info?.unitPrice ?? null;
                  const unit = info?.unit ?? null;
                  const cost =
                    unitPrice != null && unit
                      ? computeIngredientCost({
                          ...ing,
                          unitPrice,
                          unitPriceUnit: unit as IngredientLine["unitPriceUnit"],
                        })
                      : null;
                  return cost != null ? formatCurrency(cost) : "-";
                })()}
              </div>
            </div>
            )}
            {(() => {
              // Avertissement dès la saisie, seulement quand le prix est connu :
              // pendant que l'on choisit encore le produit, pas de bruit.
              // (la quantité se saisit avant le produit, sur la première ligne : une quantité
              // vide une fois le prix connu est donc bien ce qui manque).
              const info = getPriceForIngredient(ing);
              const unit = parseQtyUnit(info?.unit);
              const warnings: Array<{ text: string; section: GuideSection }> = [];
              if (info?.unitPrice != null && unit) {
                const issue = ingredientCostIssue({ ...ing, unitPrice: info.unitPrice, unitPriceUnit: unit });
                if (issue) {
                  const unitIssue = ["unitMismatch", "missingUnit", "unknownUnit", "ambiguousQty"].includes(issue.code);
                  warnings.push({ text: costIssueText(lang, issue), section: unitIssue ? "unites" : "food-cost" });
                }
              }
              // Un rendement très bas multiplie le coût : souvent une confusion avec une quantité.
              if (ing.yieldPct != null && ing.yieldPct > 0 && ing.yieldPct < LOW_YIELD_PCT) {
                warnings.push({
                  text: t(lang, "costIssue.lowYield", {
                    pct: ing.yieldPct,
                    factor: (100 / ing.yieldPct).toLocaleString(localeByLang[lang], { maximumFractionDigits: 1 }),
                  }),
                  section: "unites",
                });
              }
              return warnings.length ? (
                <div className="ingredient-warning" role="status">
                  {warnings.map((warning) => (
                    <div key={warning.text}>
                      {warning.text} <GuideLink lang={lang} section={warning.section} />
                    </div>
                  ))}
                </div>
              ) : null;
            })()}
          </div>
        ))}
      </div>

      <div className="divider" />

      <div className="section-header">
        <h3>{t(lang, "form.procedure")}</h3>
        <button className="btn btn-ghost" type="button" onClick={addStep}>
          {t(lang, "form.addStep")}
        </button>
      </div>

      <div className="list">
        {fiche.steps.map((s, idx) => (
          <div key={idx} className="step-card">
            <div className="grid-row grid-steps">
              <textarea
                className="input textarea"
                value={s}
                onChange={(e) => set({ steps: fiche.steps.map((x, i) => (i === idx ? e.target.value : x)) })}
                placeholder={`Step ${idx + 1}`}
              />
              <button className="icon-button icon-small" type="button" onClick={() => removeStep(idx)} title={t(lang, "form.remove")}>
                x
              </button>
              <button
                className="icon-button icon-small"
                type="button"
                onClick={() => set({ steps: moveItem(fiche.steps, idx, idx - 1) })}
                disabled={idx === 0}
                title={t(lang, "form.moveUp")}
              >
                ^
              </button>
              <button
                className="icon-button icon-small"
                type="button"
                onClick={() => set({ steps: moveItem(fiche.steps, idx, idx + 1) })}
                disabled={idx === fiche.steps.length - 1}
                title={t(lang, "form.moveDown")}
              >
                v
              </button>
              <button
                className="icon-button icon-small"
                type="button"
                onClick={() => set({ steps: insertItem(fiche.steps, idx + 1, "") })}
                title={t(lang, "form.addBelow")}
              >
                +
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="divider" />

      <div className="section-header">
        <h3>{t(lang, "form.equipment")}</h3>
        <button className="btn btn-ghost" type="button" onClick={addEquipment}>
          {t(lang, "form.addEquipment")}
        </button>
      </div>

      <div className="list">
        {fiche.equipment.map((eq, idx) => (
          <div key={idx} className="grid-row grid-single">
            <input
              className="input"
              value={eq}
              onChange={(e) => set({ equipment: fiche.equipment.map((x, i) => (i === idx ? e.target.value : x)) })}
              placeholder={t(lang, "form.equipmentPlaceholder")}
            />
            <button className="icon-button" type="button" onClick={() => removeEquipment(idx)} title={t(lang, "form.remove")}>
              x
            </button>
          </div>
        ))}
      </div>

      <div className="divider" />

      <div className="section-header">
        <h3>{t(lang, "form.allergens")}</h3>
        <button className="btn btn-ghost" type="button" onClick={addAllergen}>
          {t(lang, "form.addAllergen")}
        </button>
      </div>

      <div className="list">
        {fiche.allergens.map((al, idx) => (
          <div key={idx} className="grid-row grid-single">
            <input
              className="input"
              value={al}
              onChange={(e) => set({ allergens: fiche.allergens.map((x, i) => (i === idx ? e.target.value : x)) })}
              placeholder={t(lang, "form.allergenPlaceholder")}
            />
            <button className="icon-button" type="button" onClick={() => removeAllergen(idx)} title={t(lang, "form.remove")}>
              x
            </button>
          </div>
        ))}
      </div>

      <div className="divider" />

      <div className="section-header">
        <h3>{t(lang, "form.haccpProfiles")}</h3>
        <div className="section-actions">
          <button className="btn btn-ghost" type="button" onClick={() => setShowAdvancedHaccp((prev) => !prev)}>
            {showAdvancedHaccp ? t(lang, "form.showBasic") : t(lang, "form.showAdvanced")}
          </button>
          <button className="btn btn-ghost" type="button" onClick={addHaccpProfile}>
            {t(lang, "form.addHaccpProfile")}
          </button>
        </div>
      </div>

      <div className="list">
        {(fiche.haccpProfiles ?? []).map((profile, idx) => (
          <div key={idx} className="ingredient-card haccp-card">
            <div className="grid-row haccp-grid">
              <select
                className="input"
                value={profile.process}
                onChange={(e) =>
                  set({ haccpProfiles: updateHaccpProfile(fiche.haccpProfiles ?? [], idx, { process: e.target.value as HaccpProfile["process"] }) })
                }
              >
                <option value="COOK_CHILL">{t(lang, "form.haccpProcess.COOK_CHILL")}</option>
                <option value="MARINATION">{t(lang, "form.haccpProcess.MARINATION")}</option>
                <option value="VACUUM_PASTEURIZATION">{t(lang, "form.haccpProcess.VACUUM_PASTEURIZATION")}</option>
                <option value="SOUS_VIDE_COOK">{t(lang, "form.haccpProcess.SOUS_VIDE_COOK")}</option>
                <option value="FREEZING">{t(lang, "form.haccpProcess.FREEZING")}</option>
                <option value="THAWING">{t(lang, "form.haccpProcess.THAWING")}</option>
                <option value="HOT_HOLDING">{t(lang, "form.haccpProcess.HOT_HOLDING")}</option>
                <option value="OTHER">{t(lang, "form.haccpProcess.OTHER")}</option>
              </select>
                <input
                  className="input"
                  value={profile.packaging}
                  onChange={(e) =>
                    set({ haccpProfiles: updateHaccpProfile(fiche.haccpProfiles ?? [], idx, { packaging: e.target.value }) })
                  }
                  placeholder={t(lang, "form.haccpPackaging")}
                />
              {showAdvancedHaccp ? (
                <>
                  <input
                    className="input"
                    value={profile.tempMinC}
                    onChange={(e) =>
                      set({ haccpProfiles: updateHaccpProfile(fiche.haccpProfiles ?? [], idx, { tempMinC: e.target.value }) })
                    }
                    placeholder={t(lang, "form.haccpTempMin")}
                  />
                  <input
                    className="input"
                    value={profile.tempMaxC}
                    onChange={(e) =>
                      set({ haccpProfiles: updateHaccpProfile(fiche.haccpProfiles ?? [], idx, { tempMaxC: e.target.value }) })
                    }
                    placeholder={t(lang, "form.haccpTempMax")}
                  />
                  <input
                    className="input"
                    value={profile.coreTempC}
                    onChange={(e) =>
                      set({ haccpProfiles: updateHaccpProfile(fiche.haccpProfiles ?? [], idx, { coreTempC: e.target.value }) })
                    }
                    placeholder={t(lang, "form.haccpCoreTemp")}
                  />
                  <input
                    className="input"
                    value={profile.holdTimeMin}
                    onChange={(e) =>
                      set({ haccpProfiles: updateHaccpProfile(fiche.haccpProfiles ?? [], idx, { holdTimeMin: e.target.value }) })
                    }
                    placeholder={t(lang, "form.haccpHoldMin")}
                  />
                  <input
                    className="input"
                    value={profile.shelfLifeValue}
                    onChange={(e) =>
                      set({ haccpProfiles: updateHaccpProfile(fiche.haccpProfiles ?? [], idx, { shelfLifeValue: e.target.value }) })
                    }
                    placeholder={t(lang, "form.haccpShelfLifeValue")}
                  />
                  <select
                    className="input"
                    value={profile.shelfLifeUnit}
                    onChange={(e) =>
                      set({ haccpProfiles: updateHaccpProfile(fiche.haccpProfiles ?? [], idx, { shelfLifeUnit: e.target.value as HaccpProfile["shelfLifeUnit"] }) })
                    }
                  >
                    <option value="">{t(lang, "form.haccpShelfLifeUnit")}</option>
                    <option value="hours">{t(lang, "form.haccpUnit.hours")}</option>
                    <option value="days">{t(lang, "form.haccpUnit.days")}</option>
                    <option value="months">{t(lang, "form.haccpUnit.months")}</option>
                  </select>
                  <select
                    className="input"
                    value={profile.dlcType}
                    onChange={(e) =>
                      set({ haccpProfiles: updateHaccpProfile(fiche.haccpProfiles ?? [], idx, { dlcType: e.target.value as HaccpProfile["dlcType"] }) })
                    }
                  >
                    <option value="">{t(lang, "form.haccpDlcType")}</option>
                    <option value="DLC">DLC</option>
                    <option value="DDM">DDM</option>
                  </select>
                  <select
                    className="input"
                    value={profile.startPoint}
                    onChange={(e) =>
                      set({ haccpProfiles: updateHaccpProfile(fiche.haccpProfiles ?? [], idx, { startPoint: e.target.value as HaccpProfile["startPoint"] }) })
                    }
                  >
                    <option value="">{t(lang, "form.haccpStartPoint")}</option>
                    <option value="production_date">{t(lang, "form.haccpStart.production_date")}</option>
                    <option value="cooling_end">{t(lang, "form.haccpStart.cooling_end")}</option>
                    <option value="opening_date">{t(lang, "form.haccpStart.opening_date")}</option>
                    <option value="thaw_date">{t(lang, "form.haccpStart.thaw_date")}</option>
                    <option value="receipt_date">{t(lang, "form.haccpStart.receipt_date")}</option>
                  </select>
                </>
              ) : null}
            </div>
            <div className="grid-row haccp-grid-note">
              <textarea
                className="input textarea"
                value={profile.notes}
                onChange={(e) =>
                  set({ haccpProfiles: updateHaccpProfile(fiche.haccpProfiles ?? [], idx, { notes: e.target.value }) })
                }
                placeholder={t(lang, "form.haccpNotes")}
              />
              <button className="icon-button" type="button" onClick={() => removeHaccpProfile(idx)} title={t(lang, "form.remove")}>
                x
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="divider" />

      <div className="section-header">
        <h3>{t(lang, "form.storageProfiles")}</h3>
        <div className="section-actions">
          <button className="btn btn-ghost" type="button" onClick={() => setShowAdvancedStorage((prev) => !prev)}>
            {showAdvancedStorage ? t(lang, "form.showBasic") : t(lang, "form.showAdvanced")}
          </button>
          <button className="btn btn-ghost" type="button" onClick={addStorageProfile}>
            {t(lang, "form.addStorageProfile")}
          </button>
        </div>
      </div>

      <div className="list">
        {(fiche.storageProfiles ?? []).map((profile, idx) => (
          <div key={idx} className="ingredient-card haccp-card">
            <div className="grid-row haccp-grid">
              <input
                className="input"
                value={profile.id}
                onChange={(e) =>
                  set({ storageProfiles: updateStorageProfile(fiche.storageProfiles ?? [], idx, { id: e.target.value }) })
                }
                placeholder={t(lang, "form.storageId")}
              />
              <input
                className="input"
                value={profile.mode}
                onChange={(e) =>
                  set({ storageProfiles: updateStorageProfile(fiche.storageProfiles ?? [], idx, { mode: e.target.value }) })
                }
                placeholder={t(lang, "form.storageMode")}
              />
              <input
                className="input"
                value={profile.tempMinC}
                onChange={(e) =>
                  set({ storageProfiles: updateStorageProfile(fiche.storageProfiles ?? [], idx, { tempMinC: e.target.value }) })
                }
                placeholder={t(lang, "form.haccpTempMin")}
              />
              <input
                className="input"
                value={profile.tempMaxC}
                onChange={(e) =>
                  set({ storageProfiles: updateStorageProfile(fiche.storageProfiles ?? [], idx, { tempMaxC: e.target.value }) })
                }
                placeholder={t(lang, "form.haccpTempMax")}
              />
              <input
                className="input"
                value={profile.shelfLifeValue}
                onChange={(e) =>
                  set({
                    storageProfiles: updateStorageProfile(fiche.storageProfiles ?? [], idx, { shelfLifeValue: e.target.value }),
                  })
                }
                placeholder={t(lang, "form.haccpShelfLifeValue")}
              />
              <select
                className="input"
                value={profile.shelfLifeUnit}
                onChange={(e) =>
                  set({
                    storageProfiles: updateStorageProfile(fiche.storageProfiles ?? [], idx, {
                      shelfLifeUnit: e.target.value as StorageProfile["shelfLifeUnit"],
                    }),
                  })
                }
              >
                <option value="">{t(lang, "form.haccpShelfLifeUnit")}</option>
                <option value="hours">{t(lang, "form.haccpUnit.hours")}</option>
                <option value="days">{t(lang, "form.haccpUnit.days")}</option>
                <option value="months">{t(lang, "form.haccpUnit.months")}</option>
              </select>
              <select
                className="input"
                value={profile.dlcType}
                onChange={(e) =>
                  set({
                    storageProfiles: updateStorageProfile(fiche.storageProfiles ?? [], idx, {
                      dlcType: e.target.value as StorageProfile["dlcType"],
                    }),
                  })
                }
              >
                <option value="">{t(lang, "form.haccpDlcType")}</option>
                <option value="DLC">DLC</option>
                <option value="DDM">DDM</option>
              </select>
              <select
                className="input"
                value={profile.startPoint}
                onChange={(e) =>
                  set({
                    storageProfiles: updateStorageProfile(fiche.storageProfiles ?? [], idx, {
                      startPoint: e.target.value as StorageProfile["startPoint"],
                    }),
                  })
                }
              >
                <option value="">{t(lang, "form.haccpStartPoint")}</option>
                <option value="production_date">{t(lang, "form.haccpStart.production_date")}</option>
                <option value="cooling_end">{t(lang, "form.haccpStart.cooling_end")}</option>
                <option value="opening_date">{t(lang, "form.haccpStart.opening_date")}</option>
                <option value="thaw_date">{t(lang, "form.haccpStart.thaw_date")}</option>
                <option value="receipt_date">{t(lang, "form.haccpStart.receipt_date")}</option>
                <option value="freezing_date">{t(lang, "form.haccpStart.freezing_date")}</option>
              </select>
            </div>
            {showAdvancedStorage ? (
              <div className="grid-row haccp-grid">
                <input
                  className="input"
                  value={(profile.allowedTransformations ?? []).join(", ")}
                  onChange={(e) =>
                    set({
                      storageProfiles: updateStorageProfile(fiche.storageProfiles ?? [], idx, {
                        allowedTransformations: e.target.value
                          .split(",")
                          .map((s) => s.trim())
                          .filter(Boolean),
                      }),
                    })
                  }
                  placeholder={t(lang, "form.storageTransforms")}
                />
                <select
                  className="input"
                  value={profile.source}
                  onChange={(e) =>
                    set({
                      storageProfiles: updateStorageProfile(fiche.storageProfiles ?? [], idx, {
                        source: e.target.value as StorageProfile["source"],
                      }),
                    })
                  }
                >
                  <option value="">{t(lang, "form.storageSource")}</option>
                  <option value="chef_defined">chef_defined</option>
                  <option value="imported">imported</option>
                  <option value="ai_suggested">ai_suggested</option>
                </select>
              </div>
            ) : null}
            <div className="grid-row haccp-grid-note">
              <textarea
                className="input textarea"
                value={profile.notes}
                onChange={(e) =>
                  set({ storageProfiles: updateStorageProfile(fiche.storageProfiles ?? [], idx, { notes: e.target.value }) })
                }
                placeholder={t(lang, "form.haccpNotes")}
              />
              <button className="icon-button" type="button" onClick={() => removeStorageProfile(idx)} title={t(lang, "form.remove")}>
                x
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="divider" />

      <div className="section-header">
        <h3>{t(lang, "form.labelHints")}</h3>
        <div className="section-actions">
          <button className="btn btn-ghost" type="button" onClick={() => setShowAdvancedLabel((prev) => !prev)}>
            {showAdvancedLabel ? t(lang, "form.showBasic") : t(lang, "form.showAdvanced")}
          </button>
        </div>
      </div>
      <div className="grid-row haccp-grid">
        <select
          className="input"
          value={labelHints.labelType}
          onChange={(e) => set({ labelHints: { ...labelHints, labelType: e.target.value as typeof labelHints.labelType } })}
        >
          <option value="">{t(lang, "form.labelType")}</option>
          <option value="RAW_MATERIAL">RAW_MATERIAL</option>
          <option value="PREPARATION">PREPARATION</option>
          <option value="TRANSFORMATION">TRANSFORMATION</option>
          <option value="OPENED_PRODUCT">OPENED_PRODUCT</option>
        </select>
        <input
          className="input"
          value={labelHints.displayName}
          onChange={(e) => set({ labelHints: { ...labelHints, displayName: e.target.value } })}
          placeholder={t(lang, "form.labelDisplayName")}
        />
        <input
          className="input"
          value={labelHints.legalName}
          onChange={(e) => set({ labelHints: { ...labelHints, legalName: e.target.value } })}
          placeholder={t(lang, "form.labelLegalName")}
        />
        <select
          className="input"
          value={labelHints.allergenDisplayMode}
          onChange={(e) =>
            set({ labelHints: { ...labelHints, allergenDisplayMode: e.target.value as typeof labelHints.allergenDisplayMode } })
          }
        >
          <option value="">{t(lang, "form.labelAllergenMode")}</option>
          <option value="auto">auto</option>
          <option value="manual">manual</option>
          <option value="hide">hide</option>
        </select>
        <input
          className="input"
          value={labelHints.allergenManualText}
          onChange={(e) => set({ labelHints: { ...labelHints, allergenManualText: e.target.value } })}
          placeholder={t(lang, "form.labelAllergenManual")}
        />
        <input
          className="input"
          value={labelHints.defaultStorageProfileId}
          onChange={(e) => set({ labelHints: { ...labelHints, defaultStorageProfileId: e.target.value } })}
          placeholder={t(lang, "form.labelDefaultStorage")}
        />
        <select
          className="input"
          value={labelHints.qrTarget}
          onChange={(e) => set({ labelHints: { ...labelHints, qrTarget: e.target.value as typeof labelHints.qrTarget } })}
        >
          <option value="">{t(lang, "form.labelQrTarget")}</option>
          <option value="lot">lot</option>
          <option value="fiche">fiche</option>
          <option value="none">none</option>
        </select>
      </div>
      {showAdvancedLabel ? (
        <div className="grid-row haccp-grid">
          <input
            className="input"
            value={labelHints.productionLabel}
            onChange={(e) => set({ labelHints: { ...labelHints, productionLabel: e.target.value } })}
            placeholder={t(lang, "form.labelProduction")}
          />
          <input
            className="input"
            value={labelHints.dlcLabel}
            onChange={(e) => set({ labelHints: { ...labelHints, dlcLabel: e.target.value } })}
            placeholder={t(lang, "form.labelDlc")}
          />
          <input
            className="input"
            value={labelHints.templateHint}
            onChange={(e) => set({ labelHints: { ...labelHints, templateHint: e.target.value } })}
            placeholder={t(lang, "form.labelTemplate")}
          />
        </div>
      ) : null}
      <div className="grid-row grid-single">
        <label className="field-checkbox">
          <input
            type="checkbox"
            checked={labelHints.showInternalLot}
            onChange={(e) => set({ labelHints: { ...labelHints, showInternalLot: e.target.checked } })}
          />
          <span>{t(lang, "form.labelShowInternalLot")}</span>
        </label>
        <label className="field-checkbox">
          <input
            type="checkbox"
            checked={labelHints.showSupplierLot}
            onChange={(e) => set({ labelHints: { ...labelHints, showSupplierLot: e.target.checked } })}
          />
          <span>{t(lang, "form.labelShowSupplierLot")}</span>
        </label>
        <label className="field-checkbox">
          <input
            type="checkbox"
            checked={labelHints.showTempRange}
            onChange={(e) => set({ labelHints: { ...labelHints, showTempRange: e.target.checked } })}
          />
          <span>{t(lang, "form.labelShowTempRange")}</span>
        </label>
      </div>

      <div className="divider" />

      <h3>{t(lang, "form.notes")}</h3>
      <textarea
        className="input textarea"
        value={fiche.notes ?? ""}
        onChange={(e) => set({ notes: e.target.value })}
        placeholder={t(lang, "form.notesPlaceholder")}
      />
    </div>
  );
}
