// Food cost calculé par l'API, avec les modules de l'application (aucune seconde implémentation) :
// src/utils/ficheCostReport.ts → costing.ts, catalog.ts, subRecipeCosts.ts, nameMatch.ts.
// Node ≥ 22.18 exécute ces fichiers TypeScript directement (types effacés, package.json → engines).
//
// GET  /api/fiches/:id/costing   fiche enregistrée
// POST /api/costing/preview      brouillon non enregistré (body = la fiche)
//
// Réponse : contrat de la Specifica MCP v1.3, section 7. Coût incomplet → aucun pourcentage
// présenté comme définitif : food_cost_pct = null, minimum_food_cost_pct = borne basse.

import { costFiche } from "../src/utils/ficheCostReport.ts";
import { DEFAULT_VAT_RATE_PCT } from "../src/utils/costing.ts";

const CURRENCY = "EUR";
const MAX_PREVIEW_INGREDIENTS = 500;

/** Lecture de la base pour un établissement : mêmes données que l'application via l'API. */
export function databaseLoaders(db, tenantId) {
  return {
    listSuppliers: async () =>
      (await db.query("SELECT id, name FROM suppliers WHERE tenant_id = $1 ORDER BY name", [tenantId])).rows,
    listSupplierProducts: async (supplierId) =>
      (
        await db.query(
          `SELECT id, name, unit_price AS "unitPrice", unit, source_code AS "supplierCode"
           FROM supplier_products WHERE tenant_id = $1 AND supplier_id = $2 ORDER BY name`,
          [tenantId, supplierId]
        )
      ).rows,
    loadFiche: async (ficheId) =>
      (await db.query("SELECT data FROM fiches WHERE tenant_id = $1 AND id = $2", [tenantId, ficheId])).rows[0]?.data ?? null,
  };
}

const snake = (code) => code.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

/** Rapport de l'application → contrat de l'API (section 7). */
export function costingContract(fiche, { report, subRecipes }) {
  const incomplete = [];
  const notCosted = [];
  report.lines.forEach((line) => {
    if (line.notCosted) {
      notCosted.push({ name: line.name });
      return;
    }
    const sub = line.subFicheId ? subRecipes[line.subFicheId] : null;
    if (line.cost == null) {
      incomplete.push({
        name: line.name,
        reason: line.issue ? snake(line.issue.code) : "no_price",
        ...(sub?.missing?.length ? { missing: sub.missing } : {}),
        ...(sub?.error ? { sub_recipe_error: sub.error } : {}),
      });
    } else {
      // Sous-recette chiffrée en partie (règle partagée avec l'aperçu) : coût présent mais sous-estimé.
      const partial = line.subFicheId ? report.partialSubRecipes.find((item) => item.subFicheId === line.subFicheId) : null;
      if (partial) incomplete.push({ name: line.name, reason: "sub_recipe", ...(partial.missing.length ? { missing: partial.missing } : {}) });
    }
  });

  const complete = report.complete;
  const sellingTtc = Number(fiche.sellingPriceTtc);
  const hasSellingPrice = Number.isFinite(sellingTtc) && sellingTtc > 0;
  const vatRatePct = Number.isFinite(Number(fiche.vatRatePct)) && Number(fiche.vatRatePct) >= 0 ? Number(fiche.vatRatePct) : DEFAULT_VAT_RATE_PCT;
  const selling = report.selling;

  return {
    ok: true,
    fiche: { id: fiche.id ?? null, title: fiche.title ?? "", portions: fiche.portions ?? null },
    food_cost: {
      currency: CURRENCY,
      known_total_ht: report.total,
      known_per_portion_ht: report.perPortion,
      complete,
      calculated_lines: report.calculatedCount,
      ingredient_lines: report.summary.ingredientCount,
      unit_cost: report.batchUnitCost ? { unit_price_ht: report.batchUnitCost.unitPrice, unit: report.batchUnitCost.unit } : null,
      incomplete,
      not_costed: notCosted,
    },
    selling: {
      selling_price_ttc: hasSellingPrice ? sellingTtc : null,
      vat_rate_pct: vatRatePct,
      selling_price_ht: hasSellingPrice ? sellingTtc / (1 + vatRatePct / 100) : null,
    },
    margin: {
      food_cost_pct: complete ? selling?.foodCostPct ?? null : null,
      minimum_food_cost_pct: selling?.foodCostPct ?? null,
      gross_margin_ht: complete ? selling?.marginHt ?? null : null,
      multiplier: complete ? selling?.coefficient ?? null : null,
    },
    lines: report.lines.map((line) => ({
      name: line.name,
      qty: line.qty,
      supplier: line.supplier,
      sub_fiche_id: line.subFicheId,
      not_costed: line.notCosted,
      unit_price_ht: line.unitPrice,
      unit: line.unit,
      cost_ht: line.cost,
      issue: line.issue ? snake(line.issue.code) : null,
    })),
  };
}

function validDraft(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  if (!Array.isArray(body.ingredients) || body.ingredients.length > MAX_PREVIEW_INGREDIENTS) return null;
  if (!body.ingredients.every((line) => line && typeof line === "object" && !Array.isArray(line))) return null;
  return { ...body, portions: body.portions ?? 1, ingredients: body.ingredients };
}

export function registerCostingRoutes({ route, pool, tenantId }) {
  route("get", "/api/fiches/:id/costing", async (req, res) => {
    const loaders = databaseLoaders(pool, tenantId(req));
    const fiche = await loaders.loadFiche(req.params.id);
    if (!fiche) return res.status(404).json({ ok: false, code: "not_found", message: "Fiche not found", retryable: false });
    res.json(costingContract(fiche, await costFiche(fiche, loaders)));
  });

  // Brouillon : rien n'est écrit, les prix et sous-recettes viennent de l'établissement.
  route("post", "/api/costing/preview", async (req, res) => {
    const fiche = validDraft(req.body);
    if (!fiche) {
      return res.status(400).json({
        ok: false,
        code: "validation_error",
        message: `Body must be a fiche with an ingredients array (at most ${MAX_PREVIEW_INGREDIENTS} lines).`,
        retryable: false,
      });
    }
    res.json(costingContract(fiche, await costFiche(fiche, databaseLoaders(pool, tenantId(req)))));
  });
}
