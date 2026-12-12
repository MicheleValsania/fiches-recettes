// Liste d'achat à partir d'un plan de production (Spécification MCP v1.3, §6.3).
// Pur, sans appel réseau : les fiches et le catalogue viennent des `loaders`
// (base de données côté API). Mêmes règles que le food cost : même lecture des quantités
// (parseQuantity), mêmes conversions (qtyInPriceUnit), même rendement (yieldFactor),
// même résolution du produit d'une ligne (priceFromIndex).
//
// - Quantité d'une ligne × portions demandées ÷ portions de la fiche.
// - Sous-recettes développées selon leur rendement (batchYield) ou leurs portions ; cycles et
//   profondeur > 5 signalés, jamais suivis.
// - qty_gross = qty_net ÷ (yieldPct / 100) : la quantité de la fiche est nette.
// - Lignes « non chiffrées » gardées : ce sont des ingrédients à acheter.
// - Pas de conditionnement connu : quantités dans l'unité du produit, sans arrondi aux colis.
// - Ce qui ne se résout pas va dans `unresolved` avec sa raison, sans faire échouer la liste ;
//   quand la quantité est lisible, la quantité nécessaire est donnée dans l'unité de la fiche.
// - Chaque ligne et chaque non-résolu indique la fiche du plan d'où il vient (`fiches`, `root`),
//   avec la part de chaque fiche : un outil de commande peut refaire le détail par plat.

import type { FicheTechnique, IngredientLine, QtyUnit } from "../types/fiche.ts";
import { priceFromIndex, type PriceIndex } from "./catalog.ts";
import { parseQtyUnit, parseQuantity, qtyInPriceUnit, yieldFactor } from "./costing.ts";
import { MAX_SUB_RECIPE_DEPTH } from "./subRecipeCosts.ts";

export type ProductionLine = { ficheId: string; portions: number };

export type OrderProduct = {
  id: string;
  name: string;
  supplierId: string;
  supplierName: string | null;
  supplierCode: string | null;
  unit: string | null;
};

export type OrderListLoaders = {
  loadFiche: (ficheId: string) => Promise<FicheTechnique | null>;
  /** Index des prix de tout l'établissement (buildPriceIndex), pour retrouver le produit d'une ligne. */
  priceIndex: PriceIndex;
  products: Map<string, OrderProduct>;
};

export type UnresolvedReason =
  | "fiche_not_found"
  | "no_portions"
  | "not_linked"
  | "no_qty"
  | "ambiguous_qty"
  | "unit_mismatch"
  | "product_without_unit"
  | "sub_recipe_not_found"
  | "sub_recipe_no_yield"
  | "sub_recipe_cycle"
  | "sub_recipe_depth";

export type RootFiche = { id: string; title: string };

export type UnresolvedLine = {
  ficheId: string;
  ficheTitle: string;
  ingredient: string;
  qty: string;
  reason: UnresolvedReason;
  notCosted?: boolean;
  /** Fiche of the production plan this line comes from (differs from ficheId inside a sub-recipe). */
  root?: RootFiche;
  /** Quantity needed for the plan, in the unit written on the fiche, when the quantity is readable. */
  needed?: { qtyNet: number; qtyGross: number; unit: string | null };
};

export type OrderLineFiche = RootFiche & { qtyNet: number; qtyGross: number };

export type OrderLine = OrderProduct & {
  qtyNet: number;
  qtyGross: number;
  notCosted: boolean;
  /** Fiches of the plan using this product, with their share (sums to qtyNet / qtyGross). */
  fiches: OrderLineFiche[];
};

export type Preparation = { ficheId: string; title: string; qty: number; unit: QtyUnit };

export type OrderList = {
  lines: OrderLine[];
  /** Sous-recettes à produire, quand elles ne sont pas développées. */
  preparations: Preparation[];
  unresolved: UnresolvedLine[];
};

const round = (value: number) => Math.round(value * 1e6) / 1e6;
const label = (ingredient: IngredientLine) => ingredient.name || ingredient.displayName || "";

/** Unité dans laquelle une fiche se mesure comme sous-recette : son rendement, sinon ses portions. */
function yieldOf(fiche: FicheTechnique): { qty: number; unit: QtyUnit } | null {
  const batchQty = Number(fiche.batchYieldQty);
  if (fiche.batchYieldUnit && Number.isFinite(batchQty) && batchQty > 0) return { qty: batchQty, unit: fiche.batchYieldUnit };
  const portions = Number(fiche.portions);
  return Number.isFinite(portions) && portions > 0 ? { qty: portions, unit: "pc" } : null;
}

export async function buildOrderList(
  plan: ProductionLine[],
  loaders: OrderListLoaders,
  { expandSubRecipes = true }: { expandSubRecipes?: boolean } = {}
): Promise<OrderList> {
  const fiches = new Map<string, Promise<FicheTechnique | null>>();
  const load = (id: string) => {
    if (!fiches.has(id)) fiches.set(id, loaders.loadFiche(id).catch(() => null));
    return fiches.get(id)!;
  };
  const lines = new Map<string, OrderLine>();
  const preparations = new Map<string, Preparation>();
  const unresolved: UnresolvedLine[] = [];

  /** `factor` : nombre de « fiches entières » à produire. */
  async function walk(fiche: FicheTechnique, factor: number, stack: string[], root: RootFiche) {
    for (const ingredient of fiche.ingredients ?? []) {
      if (!label(ingredient).trim() && !ingredient.qty?.trim()) continue;
      const parsed = parseQuantity(ingredient.qty || "");
      const needed =
        parsed && !parsed.ambiguous
          ? {
              qtyNet: round(parsed.value * factor),
              qtyGross: round((parsed.value * factor) / yieldFactor(ingredient.yieldPct)),
              unit: parsed.unit ?? parsed.unknownUnit ?? null,
            }
          : undefined;
      const miss = (reason: UnresolvedReason) =>
        unresolved.push({
          ficheId: fiche.id,
          ficheTitle: fiche.title,
          ingredient: label(ingredient),
          qty: ingredient.qty ?? "",
          reason,
          ...(ingredient.notCosted ? { notCosted: true } : {}),
          root,
          ...(needed ? { needed } : {}),
        });

      if (!parsed) {
        miss("no_qty");
        continue;
      }
      if (parsed.ambiguous) {
        miss("ambiguous_qty");
        continue;
      }

      if (ingredient.subFicheId) {
        const sub = await load(ingredient.subFicheId);
        if (!sub) {
          miss("sub_recipe_not_found");
          continue;
        }
        if (stack.includes(sub.id)) {
          miss("sub_recipe_cycle");
          continue;
        }
        if (stack.length > MAX_SUB_RECIPE_DEPTH) {
          miss("sub_recipe_depth");
          continue;
        }
        const subYield = yieldOf(sub);
        if (!subYield) {
          miss("sub_recipe_no_yield");
          continue;
        }
        const needed = qtyInPriceUnit(parsed, subYield.unit);
        if (needed == null) {
          miss("unit_mismatch");
          continue;
        }
        const amount = (needed * factor) / yieldFactor(ingredient.yieldPct);
        if (!expandSubRecipes) {
          const current = preparations.get(sub.id) ?? { ficheId: sub.id, title: sub.title, qty: 0, unit: subYield.unit };
          current.qty = round(current.qty + amount);
          preparations.set(sub.id, current);
          continue;
        }
        await walk(sub, amount / subYield.qty, [...stack, sub.id], root);
        continue;
      }

      const match = priceFromIndex(loaders.priceIndex, ingredient);
      const product = match?.productId ? loaders.products.get(match.productId) : undefined;
      if (!product) {
        miss("not_linked");
        continue;
      }
      const productUnit = parseQtyUnit(product.unit);
      if (!productUnit) {
        miss("product_without_unit");
        continue;
      }
      const net = qtyInPriceUnit(parsed, productUnit);
      if (net == null) {
        miss("unit_mismatch");
        continue;
      }
      const qtyNet = net * factor;
      const qtyGross = qtyNet / yieldFactor(ingredient.yieldPct);
      const current =
        lines.get(product.id) ?? { ...product, unit: productUnit, qtyNet: 0, qtyGross: 0, notCosted: true, fiches: [] };
      current.qtyNet = round(current.qtyNet + qtyNet);
      current.qtyGross = round(current.qtyGross + qtyGross);
      current.notCosted = current.notCosted && Boolean(ingredient.notCosted);
      const share = current.fiches.find((item) => item.id === root.id);
      if (share) {
        share.qtyNet = round(share.qtyNet + qtyNet);
        share.qtyGross = round(share.qtyGross + qtyGross);
      } else {
        current.fiches.push({ ...root, qtyNet: round(qtyNet), qtyGross: round(qtyGross) });
      }
      lines.set(product.id, current);
    }
  }

  for (const { ficheId, portions } of plan) {
    const fiche = await load(ficheId);
    if (!fiche) {
      unresolved.push({ ficheId, ficheTitle: "", ingredient: "", qty: "", reason: "fiche_not_found", root: { id: ficheId, title: "" } });
      continue;
    }
    const fichePortions = Number(fiche.portions);
    if (!Number.isFinite(fichePortions) || fichePortions <= 0) {
      unresolved.push({
        ficheId,
        ficheTitle: fiche.title,
        ingredient: "",
        qty: "",
        reason: "no_portions",
        root: { id: fiche.id, title: fiche.title },
      });
      continue;
    }
    await walk(fiche, portions / fichePortions, [fiche.id], { id: fiche.id, title: fiche.title });
  }

  return {
    lines: [...lines.values()].sort(
      (left, right) => (left.supplierName ?? "").localeCompare(right.supplierName ?? "", "fr") || left.name.localeCompare(right.name, "fr")
    ),
    preparations: [...preparations.values()].sort((left, right) => left.title.localeCompare(right.title, "fr")),
    unresolved,
  };
}
