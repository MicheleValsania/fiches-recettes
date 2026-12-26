import { allergenLabels } from "../utils/allergens";
import { activeStorage, normalizeFoodSafety, reviewState } from "../utils/foodSafety";
import { controlAction, controlCheck, controlSummary, storageSource, storageSummary } from "../utils/foodSafetyText";
import { useEffect } from "react";
import type { FicheTechnique } from "../types/fiche";
import { ingredientCostIssue, formatCurrency } from "../utils/costing";
import { ficheCostReport, lineCost } from "../utils/ficheCostReport";
import type { SubRecipeCost } from "../utils/subRecipeCosts";
import { localeByLang, t, type Lang } from "../i18n";
import { costIssueText } from "../utils/costIssueText";
import { GuideLink } from "./LegalLinks";

type Props = {
  fiche: FicheTechnique;
  lang: Lang;
  getPriceForIngredient: (
    ing: FicheTechnique["ingredients"][number]
  ) => { unitPrice: number | null; unit: string | null } | null;
  /** Coûts des sous-recettes : une sous-recette chiffrée en partie rend le coût incomplet. */
  subRecipeCosts?: Record<string, SubRecipeCost>;
  /** Appelé quand toutes les lignes ont un coût (étape « Vérifier le food cost »). */
  onFoodCostComplete?: () => void;
};

export default function FichePreview({ fiche, lang, getPriceForIngredient, subRecipeCosts, onFoodCostComplete }: Props) {
  const hasSupplier = fiche.ingredients.some((ing) => ing.supplier?.trim());
  const hasPricing = fiche.ingredients.some((ing) => {
    const info = getPriceForIngredient(ing);
    return info?.unitPrice != null && info.unit;
  });
  // Même calcul que l'API (GET /api/fiches/:id/costing) : src/utils/ficheCostReport.ts.
  const report = ficheCostReport(fiche, getPriceForIngredient, subRecipeCosts);
  const foodCost = report.summary;
  const totalFoodCost = report.total;

  useEffect(() => {
    if (report.complete) onFoodCostComplete?.();
  }, [report.complete, fiche.id, onFoodCostComplete]);
  const foodCostPerPortion = report.perPortion;
  const batchUnitCost = report.batchUnitCost;
  const selling = report.selling;

  const locale = localeByLang[lang];
  const emptyMark = "-";
  const safety = normalizeFoodSafety(fiche.foodSafety);
  const storage = activeStorage(safety);
  const review = reviewState(fiche);
  const allergens = allergenLabels(fiche.allergens, lang);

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
          {!report.complete && foodCost.ingredientCount > 0 && (
            <details className="foodcost-incomplete">
              <summary>
                {t(lang, "preview.foodCostPartial", {
                  calculated: report.calculatedCount,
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
                {report.partialSubRecipes.map((partial, index) => (
                  <li key={`partial-${partial.subFicheId}-${index}`}>
                    <strong>{partial.name}</strong>
                    {" : "}
                    {partial.missing.length
                      ? t(lang, "costIssue.subRecipePartial", { missing: partial.missing.join(", ") })
                      : t(lang, "costIssue.subRecipePartialNoList")}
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
                      const cost = lineCost(ing, getPriceForIngredient(ing));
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

      {safety && (safety.service || safety.controls.length > 0) && (
        <>
          <hr />
          <h2 className="preview-section">
            {t(lang, "fs.title")}
            <span className={`fs-state fs-state--${review}`}>{t(lang, `fs.state.${review}`)}</span>
          </h2>
          {safety.service ? <p className="preview-safety-service">{t(lang, `fs.service.${safety.service}`)}</p> : null}
          <ul className="preview-list">
            {safety.controls.map((control) => (
              <li key={control.type}>
                <strong>{t(lang, `fs.control.${control.type}`)}</strong> : {controlSummary(control, lang)}{" "}
                <span className="muted">
                  {t(lang, "fs.verify")} {controlCheck(control, lang)} {t(lang, "fs.otherwise")} {controlAction(control, lang)}
                </span>
              </li>
            ))}
            {storage.map((rule, idx) => (
              <li key={`storage-${idx}`}>
                <strong>{t(lang, `fs.mode.${rule.mode}`)}</strong> : {storageSummary(rule, lang)}.{" "}
                <span className="muted">{storageSource(rule, lang)}.</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {(fiche.equipment.length > 0 || allergens.length > 0) && (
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
              {allergens.length === 0 ? (
                <p className="muted">{emptyMark}</p>
              ) : (
                <ul className="preview-list">
                  {allergens.map((name) => (
                    <li key={name}>{name}</li>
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
