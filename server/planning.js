// Lectures et calculs pour le serveur MCP (Spécification MCP v1.3, §6.1 et §6.3), avec les
// modules de l'application (aucune seconde implémentation) :
//
// GET  /api/products                         tous les produits de l'établissement (?query, ?supplier_id)
// GET  /api/products/:id/price-history       historique des prix d'un produit (sans fournisseur)
// POST /api/costing/impact                   effet d'un nouveau prix sur les fiches (sous-recettes comprises)
// POST /api/orders/build-list                plan de production → liste d'achat (src/utils/orderList.ts)
//
// Rien n'est écrit : les deux POST calculent seulement (autorisés au viewer et à la credential MCP).

import { buildPriceIndex, priceFromIndex } from "../src/utils/catalog.ts";
import { parseQtyUnit } from "../src/utils/costing.ts";
import { costFiche } from "../src/utils/ficheCostReport.ts";
import { normalizeName } from "../src/utils/nameMatch.ts";
import { buildOrderList } from "../src/utils/orderList.ts";
import { costingContract } from "./costing.js";
import { sendError } from "./http.js";

export const MAX_PLAN_LINES = 100;
const MAX_PORTIONS = 100_000;
const MAX_PRICE = 1_000_000;

/** Catalogue complet de l'établissement, lu une fois par requête. */
async function loadTenantCatalog(db, tenantId) {
  const [{ rows: suppliers }, { rows: productRows }] = await Promise.all([
    db.query("SELECT id, name FROM suppliers WHERE tenant_id = $1 ORDER BY name", [tenantId]),
    db.query(
      `SELECT id, supplier_id AS "supplierId", name, unit_price AS "unitPrice", unit, source_code AS "supplierCode",
              source_price AS "sourcePrice", source_unit AS "sourceUnit", updated_at AS "updatedAt"
       FROM supplier_products WHERE tenant_id = $1 ORDER BY name`,
      [tenantId]
    ),
  ]);
  const supplierNames = new Map(suppliers.map((supplier) => [supplier.id, supplier.name]));
  const bySupplier = new Map(suppliers.map((supplier) => [supplier.id, []]));
  for (const product of productRows) bySupplier.get(product.supplierId)?.push(product);
  return { suppliers, supplierNames, bySupplier, products: new Map(productRows.map((product) => [product.id, product])) };
}

function priceIndexOf(catalog) {
  return buildPriceIndex(
    catalog.suppliers.map((supplier) => ({ supplierId: supplier.id, supplier, products: catalog.bySupplier.get(supplier.id) ?? [] }))
  );
}

async function loadTenantFiches(db, tenantId) {
  const { rows } = await db.query("SELECT id, data, archived_at AS \"archivedAt\" FROM fiches WHERE tenant_id = $1", [tenantId]);
  return new Map(rows.map((row) => [row.id, { fiche: { ...row.data, id: row.id }, archived: row.archivedAt != null }]));
}

/** Loaders en mémoire pour costFiche ; `override` remplace le prix d'un produit. */
function memoryLoaders(catalog, fiches, override = null) {
  return {
    listSuppliers: async () => catalog.suppliers,
    listSupplierProducts: async (supplierId) =>
      (catalog.bySupplier.get(supplierId) ?? []).map((product) =>
        override && product.id === override.id ? { ...product, unitPrice: override.unitPrice, unit: override.unit } : product
      ),
    loadFiche: async (ficheId) => fiches.get(ficheId)?.fiche ?? null,
  };
}

const money = (value) => (value == null ? null : Math.round(value * 10_000) / 10_000);

function costSnapshot(contract) {
  return {
    known_per_portion_ht: money(contract.food_cost.known_per_portion_ht),
    known_total_ht: money(contract.food_cost.known_total_ht),
    complete: contract.food_cost.complete,
    food_cost_pct: contract.margin.food_cost_pct == null ? null : money(contract.margin.food_cost_pct),
    minimum_food_cost_pct: contract.margin.minimum_food_cost_pct == null ? null : money(contract.margin.minimum_food_cost_pct),
  };
}

const productView = (product, supplierNames) => ({
  id: product.id,
  name: product.name,
  supplierId: product.supplierId,
  supplierName: supplierNames.get(product.supplierId) ?? null,
  supplierCode: product.supplierCode ?? null,
  unitPrice: product.unitPrice == null ? null : Number(product.unitPrice),
  unit: product.unit ?? null,
  sourcePrice: product.sourcePrice == null ? null : Number(product.sourcePrice),
  sourceUnit: product.sourceUnit ?? null,
  updatedAt: product.updatedAt,
});

export function registerPlanningRoutes({ route, pool, tenantId }) {
  route("get", "/api/products", async (req, res) => {
    const catalog = await loadTenantCatalog(pool, tenantId(req));
    const supplierId = typeof req.query.supplier_id === "string" ? req.query.supplier_id : "";
    const query = typeof req.query.query === "string" ? normalizeName(req.query.query.slice(0, 120)) : "";
    const products = [...catalog.products.values()]
      .filter((product) => !supplierId || product.supplierId === supplierId)
      .filter((product) => !query || normalizeName(product.name).includes(query))
      .map((product) => productView(product, catalog.supplierNames));
    res.json(products);
  });

  route("get", "/api/products/:id/price-history", async (req, res) => {
    const tenant = tenantId(req);
    const product = await pool.query("SELECT 1 FROM supplier_products WHERE tenant_id = $1 AND id = $2", [tenant, req.params.id]);
    if (!product.rowCount) return sendError(res, 404, "not_found", "Product not found.");
    const { rows } = await pool.query(
      `SELECT id, previous_unit_price AS "previousUnitPrice", previous_unit AS "previousUnit", unit_price AS "unitPrice", unit,
              change_pct AS "changePct", source, source_unit_price AS "sourceUnitPrice", source_unit AS "sourceUnit",
              document_ref AS "documentRef", effective_date AS "effectiveDate", flagged, acknowledged_at AS "acknowledgedAt",
              created_at AS "createdAt"
       FROM supplier_product_price_history
       WHERE tenant_id = $1 AND supplier_product_id = $2
       ORDER BY created_at DESC
       LIMIT 100`,
      [tenant, req.params.id]
    );
    res.json(rows);
  });

  route("post", "/api/costing/impact", async (req, res) => {
    const productId = typeof req.body?.product_id === "string" ? req.body.product_id : "";
    const newPrice = Number(req.body?.new_unit_price);
    if (!productId || !Number.isFinite(newPrice) || newPrice < 0 || newPrice > MAX_PRICE) {
      return sendError(res, 400, "validation_error", "Body must contain product_id and a new_unit_price ≥ 0.", {
        details: { fields: ["product_id", "new_unit_price"] },
      });
    }
    const tenant = tenantId(req);
    const catalog = await loadTenantCatalog(pool, tenant);
    const product = catalog.products.get(productId);
    if (!product) return sendError(res, 404, "not_found", "Product not found.");
    const newUnit = req.body?.unit === undefined || req.body.unit === null ? parseQtyUnit(product.unit) : parseQtyUnit(String(req.body.unit));
    if (!newUnit) {
      return sendError(res, 400, "validation_error", "unit must be one of kg, g, l, cl, ml, pc.", { details: { field: "unit" } });
    }

    // Fiches qui utilisent le produit : directement (même résolution que le food cost), puis par sous-recette.
    const fiches = await loadTenantFiches(pool, tenant);
    const index = priceIndexOf(catalog);
    const direct = new Set();
    for (const [id, { fiche }] of fiches) {
      if ((fiche.ingredients ?? []).some((line) => !line.subFicheId && priceFromIndex(index, line)?.productId === productId)) direct.add(id);
    }
    const users = new Set(direct);
    for (let changed = true; changed; ) {
      changed = false;
      for (const [id, { fiche }] of fiches) {
        if (users.has(id)) continue;
        if ((fiche.ingredients ?? []).some((line) => line.subFicheId && users.has(line.subFicheId))) {
          users.add(id);
          changed = true;
        }
      }
    }

    const before = memoryLoaders(catalog, fiches);
    const after = memoryLoaders(catalog, fiches, { id: productId, unitPrice: newPrice, unit: newUnit });
    const affected = [];
    for (const id of users) {
      const { fiche, archived } = fiches.get(id);
      if (archived) continue; // une fiche archivée compte comme sous-recette, pas dans le résultat
      const was = costSnapshot(costingContract(fiche, await costFiche(fiche, before)));
      const now = costSnapshot(costingContract(fiche, await costFiche(fiche, after)));
      affected.push({
        id,
        title: fiche.title ?? "",
        category: fiche.category ?? null,
        via: direct.has(id) ? "direct" : "sub_recipe",
        before: was,
        after: now,
        delta_per_portion_ht:
          was.known_per_portion_ht == null || now.known_per_portion_ht == null ? null : money(now.known_per_portion_ht - was.known_per_portion_ht),
      });
    }
    affected.sort((left, right) => Math.abs(right.delta_per_portion_ht ?? 0) - Math.abs(left.delta_per_portion_ht ?? 0) || left.title.localeCompare(right.title, "fr"));

    res.json({
      ok: true,
      product: {
        id: product.id,
        name: product.name,
        supplier_id: product.supplierId,
        supplier_name: catalog.supplierNames.get(product.supplierId) ?? null,
        current: { unit_price_ht: product.unitPrice == null ? null : Number(product.unitPrice), unit: product.unit ?? null },
        new: { unit_price_ht: newPrice, unit: newUnit },
      },
      fiches: affected,
      total: affected.length,
    });
  });

  route("post", "/api/orders/build-list", async (req, res) => {
    const plan = req.body?.lines;
    const valid =
      Array.isArray(plan) &&
      plan.length > 0 &&
      plan.length <= MAX_PLAN_LINES &&
      plan.every(
        (line) =>
          line &&
          typeof line.fiche_id === "string" &&
          line.fiche_id.length > 0 &&
          Number.isFinite(Number(line.portions)) &&
          Number(line.portions) > 0 &&
          Number(line.portions) <= MAX_PORTIONS
      );
    if (!valid) {
      return sendError(
        res,
        400,
        "validation_error",
        `Body must contain lines: [{ fiche_id, portions > 0 }] (1 to ${MAX_PLAN_LINES} lines).`,
        { details: { field: "lines" } }
      );
    }
    const tenant = tenantId(req);
    const [catalog, fiches] = await Promise.all([loadTenantCatalog(pool, tenant), loadTenantFiches(pool, tenant)]);
    const products = new Map(
      [...catalog.products.values()].map((product) => {
        const view = productView(product, catalog.supplierNames);
        return [product.id, { id: view.id, name: view.name, supplierId: view.supplierId, supplierName: view.supplierName, supplierCode: view.supplierCode, unit: view.unit }];
      })
    );
    const list = await buildOrderList(
      plan.map((line) => ({ ficheId: line.fiche_id, portions: Number(line.portions) })),
      { loadFiche: async (id) => fiches.get(id)?.fiche ?? null, priceIndex: priceIndexOf(catalog), products },
      { expandSubRecipes: req.body?.expand_sub_recipes !== false }
    );
    res.json({
      ok: true,
      lines: list.lines.map((line) => ({
        product_id: line.id,
        product_name: line.name,
        supplier_id: line.supplierId,
        supplier_name: line.supplierName,
        supplier_code: line.supplierCode,
        unit: line.unit,
        qty_net: line.qtyNet,
        qty_gross: line.qtyGross,
        not_costed: line.notCosted,
        fiches: line.fiches.map((item) => ({ id: item.id, title: item.title, qty_net: item.qtyNet, qty_gross: item.qtyGross })),
      })),
      preparations: list.preparations.map((item) => ({ fiche_id: item.ficheId, title: item.title, qty: item.qty, unit: item.unit })),
      unresolved: list.unresolved.map((item) => ({
        fiche_id: item.ficheId,
        fiche_title: item.ficheTitle,
        ingredient: item.ingredient,
        qty: item.qty,
        reason: item.reason,
        ...(item.notCosted ? { not_costed: true } : {}),
        ...(item.root ? { root_fiche_id: item.root.id, root_fiche_title: item.root.title } : {}),
        ...(item.needed
          ? { qty_needed: item.needed.qtyNet, qty_needed_gross: item.needed.qtyGross, unit_needed: item.needed.unit }
          : {}),
      })),
      packaging_note: "Quantities are in the product's unit, not rounded to purchase packs (pack sizes are not recorded in Fiches).",
    });
  });
}
