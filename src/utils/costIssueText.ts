import { t, type Lang } from "../i18n";
import type { IngredientCostIssue } from "./costing";

/** Texte de la raison pour laquelle le coût d'un ingrédient manque. */
export function costIssueText(lang: Lang, issue: IngredientCostIssue): string {
  switch (issue.code) {
    case "subRecipe":
      return t(lang, "costIssue.subRecipe");
    case "noSupplier":
      return t(lang, "costIssue.noSupplier");
    case "noProduct":
      return t(lang, "costIssue.noProduct");
    case "noPrice":
      return t(lang, "costIssue.noPrice");
    case "noQty":
      return t(lang, "costIssue.noQty");
    case "ambiguousQty":
      return t(lang, `costIssue.ambiguous.${issue.reason}`);
    case "missingUnit":
      return t(lang, "costIssue.missingUnit", { priceUnit: issue.priceUnit });
    case "unknownUnit":
      return t(lang, "costIssue.unknownUnit", { qtyUnit: issue.qtyUnit });
    case "unitMismatch":
      return t(lang, "costIssue.unitMismatch", { qtyUnit: issue.qtyUnit, priceUnit: issue.priceUnit });
  }
}
