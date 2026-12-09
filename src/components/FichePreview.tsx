import { useEffect } from "react";
import type { FicheTechnique, IngredientLine } from "../types/fiche";
import {
  computeFicheUnitCost,
  computeFoodCostSummary,
  ingredientCostIssue,
  computeIngredientCost,
  computeSellingMetrics,
  formatCurrency,
} from "../utils/costing";
import { localeByLang, t, type Lang } from "../i18n";
import { costIssueText } from "../utils/costIssueText";
import { GuideLink } from "./LegalLinks";

type Props = {
  fiche: FicheTechnique;
  lang: Lang;
  getPriceForIngredient: (
    ing: FicheTechnique["ingredients"][number]
  ) => { unitPrice: number | null; unit: string | null } | null;
  /** Appelé quand toutes les lignes ont un coût (étape « Vérifier le food cost »). */
  onFoodCostComplete?: () => void;
};

export default function FichePreview({ fiche, lang, getPriceForIngredient, onFoodCostComplete }: Props) {
  const hasSupplier = fiche.ingredients.some((ing) => ing.supplier?.trim());
  const hasPricing = fiche.ingredients.some((ing) => {
    const info = getPriceForIngredient(ing);
    return info?.unitPrice != null && info.unit;
  });
  const foodCost = computeFoodCostSummary(
    fiche.ingredients.map((ing) => {
      const info = getPriceForIngredient(ing);
      if (!info || info.unitPrice == null || !info.unit) return ing;
      return {
        ...ing,
        unitPrice: info.unitPrice,
        unitPriceUnit: info.unit as IngredientLine["unitPriceUnit"],
      };
    })
  );
  const totalFoodCost = foodCost.total;

  useEffect(() => {
    if (foodCost.complete) onFoodCostComplete?.();
  }, [foodCost.complete, fiche.id, onFoodCostComplete]);
  const foodCostPerPortion =
    totalFoodCost != null && fiche.portions ? totalFoodCost / fiche.portions : null;
  const batchUnitCost = fiche.batchYieldUnit ? computeFicheUnitCost(totalFoodCost, fiche) : null;
  const selling = computeSellingMetrics(foodCostPerPortion, fiche.sellingPriceTtc, fiche.vatRatePct);

  const locale = localeByLang[lang];
  const emptyMark = "-";
  const haccpProcessLabel: Record<NonNullable<FicheTechnique["haccpProfiles"]>[number]["process"], string> = {
    COOK_CHILL: t(lang, "form.haccpProcess.COOK_CHILL"),
    MARINATION: t(lang, "form.haccpProcess.MARINATION"),
    VACUUM_PASTEURIZATION: t(lang, "form.haccpProcess.VACUUM_PASTEURIZATION"),
    SOUS_VIDE_COOK: t(lang, "form.haccpProcess.SOUS_VIDE_COOK"),
    FREEZING: t(lang, "form.haccpProcess.FREEZING"),
    THAWING: t(lang, "form.haccpProcess.THAWING"),
    HOT_HOLDING: t(lang, "form.haccpProcess.HOT_HOLDING"),
    OTHER: t(lang, "form.haccpProcess.OTHER"),
  };
  const hasLabelHints =
    !!fiche.labelHints &&
    (fiche.labelHints.labelType ||
      fiche.labelHints.displayName ||
      fiche.labelHints.legalName ||
      fiche.labelHints.allergenDisplayMode ||
      fiche.labelHints.productionLabel ||
      fiche.labelHints.dlcLabel ||
      fiche.labelHints.defaultStorageProfileId ||
      fiche.labelHints.qrTarget ||
      fiche.labelHints.templateHint ||
      fiche.labelHints.showInternalLot ||
      fiche.labelHints.showSupplierLot ||
      fiche.labelHints.showTempRange);

  return (
    <div className="sheet">
      <div className="preview-header">
        <div>
          <h1 className="preview-title">{fiche.title || t(lang, "preview.ficheTitleFallback")}</h1>
          <div className="preview-meta muted">
            {fiche.category ? <span>{fiche.category} · </span> : null}
            <span>{t(lang, "preview.portions", { value: fiche.portions || 1 })}</span>
          </div>
        </div>

        <div className="preview-dates muted">
          <div>{t(lang, "preview.created", { value: new Date(fiche.createdAt).toLocaleString(locale) })}</div>
          <div>{t(lang, "preview.updated", { value: new Date(fiche.updatedAt).toLocaleString(locale) })}</div>
        </div>
      </div>

      {/* Le cadre s'affiche dès qu'il y a un ingrédient : sans aucun coût calculé, c'est
          justement là que l'explication de ce qui manque est la plus utile. */}
      {foodCost.ingredientCount > 0 && (
        <div className="foodcost" data-tour="foodcost">
          <div className="foodcost-label">{t(lang, "preview.foodCostPerPortion")}</div>
          <div className="foodcost-value">{foodCostPerPortion != null ? formatCurrency(foodCostPerPortion) : "–"}</div>
          {totalFoodCost != null && (
            <div className="foodcost-sub">{t(lang, "preview.totalRecipe", { value: formatCurrency(totalFoodCost) })}</div>
          )}
          {batchUnitCost && (
            <div className="foodcost-sub">
              {t(lang, "preview.costPerUnit", { unit: batchUnitCost.unit })}: {formatCurrency(batchUnitCost.unitPrice)}
            </div>
          )}
          {selling && (
            <dl className="foodcost-metrics">
              <div>
                <dt>{t(lang, "preview.foodCostPct")}</dt>
                <dd>{selling.foodCostPct.toFixed(1)}%</dd>
              </div>
              <div>
                <dt>{t(lang, "preview.sellingPriceHt")}</dt>
                <dd>{formatCurrency(selling.priceHt)}</dd>
              </div>
              <div>
                <dt>{t(lang, "preview.marginHt")}</dt>
                <dd>{formatCurrency(selling.marginHt)}</dd>
              </div>
              <div>
                <dt>{t(lang, "preview.coefficient")}</dt>
                <dd>{selling.coefficient.toFixed(2)}</dd>
              </div>
            </dl>
          )}
          {!foodCost.complete && foodCost.ingredientCount > 0 && (
            <details className="foodcost-incomplete">
              <summary>
                {t(lang, "preview.foodCostPartial", {
                  calculated: foodCost.calculatedCount,
                  total: foodCost.ingredientCount,
                })}
              </summary>
              <div>
                {t(lang, "preview.foodCostCompleteHint")} <GuideLink lang={lang} section="food-cost" className="no-print" />
              </div>
              <ul>
                {foodCost.incompleteIngredients.map((ingredient, index) => (
                  <li key={`${ingredient.name}-${index}`}>
                    <strong>{ingredient.displayName || ingredient.name || ingredient.qty}</strong>
                    {(() => {
                      const issue = ingredientCostIssue(ingredient);
                      return issue ? ` : ${costIssueText(lang, issue)}` : null;
                    })()}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      <hr />

      <h2 className="preview-section">{t(lang, "preview.ingredients")}</h2>
      {fiche.ingredients.length === 0 ? (
        <p className="muted">{t(lang, "preview.noIngredients")}</p>
      ) : (
        <table className="preview-table">
          <thead>
            <tr>
              <th>{t(lang, "preview.colIngredient")}</th>
              <th className="col-qty">{t(lang, "preview.colQty")}</th>
              <th>{t(lang, "preview.colNotes")}</th>
              {hasSupplier && <th>{t(lang, "preview.colSupplier")}</th>}
              {hasPricing && <th className="col-price">{t(lang, "preview.colUnitPrice")}</th>}
              {hasPricing && <th className="col-cost">{t(lang, "preview.colCost")}</th>}
            </tr>
          </thead>
          <tbody>
            {fiche.ingredients.map((ing, idx) => (
              <tr key={idx}>
                <td>
                  {ing.displayName || ing.name || emptyMark}
                  {ing.subFicheId ? <span className="preview-tag">{t(lang, "preview.subRecipe")}</span> : null}
                </td>
                <td>
                  {ing.qty || emptyMark}
                  {ing.yieldPct && ing.yieldPct < 100 ? (
                    <span className="preview-tag">{t(lang, "preview.yieldShort", { value: ing.yieldPct })}</span>
                  ) : null}
                </td>
                <td>{ing.note || ""}</td>
                {hasSupplier && <td>{ing.supplier || emptyMark}</td>}
                {hasPricing && (
                  <td>
                    {(() => {
                      const info = getPriceForIngredient(ing);
                      if (!info || info.unitPrice == null || !info.unit) return emptyMark;
                      return `${formatCurrency(info.unitPrice)} / ${info.unit}`;
                    })()}
                  </td>
                )}
                {hasPricing && (
                  <td className="cell-cost">
                    {(() => {
                      if (ing.notCosted) return <span className="preview-tag">{t(lang, "preview.notCosted")}</span>;
                      const info = getPriceForIngredient(ing);
                      if (!info || info.unitPrice == null || !info.unit) return emptyMark;
                      const cost = computeIngredientCost({
                        ...ing,
                        unitPrice: info.unitPrice,
                        unitPriceUnit: info.unit as IngredientLine["unitPriceUnit"],
                      });
                      return cost != null ? formatCurrency(cost) : emptyMark;
                    })()}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <hr />

      <h2 className="preview-section">{t(lang, "preview.procedure")}</h2>
      {fiche.steps.length === 0 ? (
        <p className="muted">{t(lang, "preview.noSteps")}</p>
      ) : (
        <ol className="preview-steps">
          {fiche.steps.map((s, idx) => (
            <li key={idx}>
              <span>{s || emptyMark}</span>
            </li>
          ))}
        </ol>
      )}

      {(fiche.haccpProfiles?.length ?? 0) > 0 && (
        <>
          <hr />
          <h2 className="preview-section">{t(lang, "preview.haccpProfiles")}</h2>
          <ul className="preview-list">
            {(fiche.haccpProfiles ?? []).map((profile, idx) => (
              <li key={idx}>
                <strong>{haccpProcessLabel[profile.process]}</strong>
                {" | "}
                {profile.packaging || emptyMark}
                {" | "}
                {profile.tempMinC || emptyMark} C / {profile.tempMaxC || emptyMark} C
                {" | "}
                {profile.shelfLifeValue || emptyMark} {profile.shelfLifeUnit || ""}
                {" | "}
                {profile.dlcType || emptyMark}
                {profile.notes?.trim() ? ` | ${profile.notes}` : ""}
              </li>
            ))}
          </ul>
        </>
      )}

      {(fiche.storageProfiles?.length ?? 0) > 0 && (
        <>
          <hr />
          <h2 className="preview-section">{t(lang, "preview.storageProfiles")}</h2>
          <ul className="preview-list">
            {(fiche.storageProfiles ?? []).map((profile, idx) => (
              <li key={idx}>
                <strong>{profile.mode || emptyMark}</strong>
                {" | "}
                {profile.tempMinC || emptyMark} C / {profile.tempMaxC || emptyMark} C
                {" | "}
                {profile.shelfLifeValue || emptyMark} {profile.shelfLifeUnit || ""}
                {" | "}
                {profile.dlcType || emptyMark}
                {" | "}
                {profile.startPoint || emptyMark}
                {profile.notes?.trim() ? ` | ${profile.notes}` : ""}
              </li>
            ))}
          </ul>
        </>
      )}

      {hasLabelHints && (
        <>
          <hr />
          <h2 className="preview-section">{t(lang, "preview.labelHints")}</h2>
          <ul className="preview-list">
            <li>{t(lang, "form.labelType")}: {fiche.labelHints?.labelType || emptyMark}</li>
            <li>{t(lang, "form.labelDisplayName")}: {fiche.labelHints?.displayName || emptyMark}</li>
            <li>{t(lang, "form.labelLegalName")}: {fiche.labelHints?.legalName || emptyMark}</li>
            <li>{t(lang, "form.labelQrTarget")}: {fiche.labelHints?.qrTarget || emptyMark}</li>
            <li>{t(lang, "form.labelTemplate")}: {fiche.labelHints?.templateHint || emptyMark}</li>
          </ul>
        </>
      )}

      {(fiche.equipment.length > 0 || fiche.allergens.length > 0) && (
        <>
          <hr />
          <div className="preview-columns">
            <div>
              <h3 className="preview-sub">{t(lang, "preview.equipment")}</h3>
              {fiche.equipment.length === 0 ? (
                <p className="muted">{emptyMark}</p>
              ) : (
                <ul className="preview-list">
                  {fiche.equipment.map((e, idx) => (
                    <li key={idx}>{e || emptyMark}</li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h3 className="preview-sub">{t(lang, "preview.allergens")}</h3>
              {fiche.allergens.length === 0 ? (
                <p className="muted">{emptyMark}</p>
              ) : (
                <ul className="preview-list">
                  {fiche.allergens.map((a, idx) => (
                    <li key={idx}>{a || emptyMark}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      )}

      {fiche.notes?.trim() ? (
        <>
          <hr />
          <h2 className="preview-section">{t(lang, "preview.notes")}</h2>
          <div className="preview-notes">{fiche.notes}</div>
        </>
      ) : null}
    </div>
  );
}
