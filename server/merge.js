// Fusion de doublons : un fournisseur ou un produit saisi deux fois devient un seul.
// Tout est déplacé vers l'élément conservé (produits, historique des prix, ingrédients des
// fiches), puis le doublon est supprimé. À appeler dans une transaction.

import { auditFor } from "./audit.js";

/** Remplace, dans les ingrédients des fiches, ce qui correspond à `match` par `patch`. */
async function patchIngredients(client, tenantId, match, patch) {
  // match et patch sont des objets JSON ; un ingrédient correspond si l'un des critères
  // de `match.any` est vrai.
  const { rowCount } = await client.query(
    `UPDATE fiches AS f
     SET data = jsonb_set(f.data, '{ingredients}', (
       SELECT COALESCE(jsonb_agg(
         CASE WHEN ${match.sql} THEN ing || $2::jsonb ELSE ing END ORDER BY position
       ), '[]'::jsonb)
       FROM jsonb_array_elements(f.data->'ingredients') WITH ORDINALITY AS t(ing, position)
     ))
     WHERE f.tenant_id = $1
       AND jsonb_typeof(f.data->'ingredients') = 'array'
       AND EXISTS (
         SELECT 1 FROM jsonb_array_elements(f.data->'ingredients') AS ing WHERE ${match.sql}
       )`,
    [tenantId, JSON.stringify(patch), ...match.params]
  );
  return rowCount;
}

async function loadProduct(client, tenantId, id) {
  const { rows } = await client.query(
    `SELECT p.id, p.supplier_id, p.name, p.source_code, p.source_price, p.source_unit, p.unit_price, p.unit,
            s.name AS supplier_name
     FROM supplier_products AS p JOIN suppliers AS s ON s.id = p.supplier_id
     WHERE p.tenant_id = $1 AND p.id = $2
     FOR UPDATE OF p`,
    [tenantId, id]
  );
  return rows[0] ?? null;
}

/**
 * Fusionne le produit `sourceId` dans `targetId` (même fournisseur). Le produit conservé garde
 * ses valeurs ; les champs qu'il n'a pas (code, prix) sont repris du doublon.
 */
export async function mergeProducts(client, { tenantId, sourceId, targetId, acrossSuppliers = false }) {
  if (sourceId === targetId) throw new Error("same_item");
  const source = await loadProduct(client, tenantId, sourceId);
  const target = await loadProduct(client, tenantId, targetId);
  if (!source || !target) throw new Error("not_found");
  // Entre deux fournisseurs : seulement pendant la fusion de ces fournisseurs.
  if (source.supplier_id !== target.supplier_id && !acrossSuppliers) throw new Error("other_supplier");

  await client.query(
    `UPDATE supplier_products SET
       source_code = COALESCE(source_code, $3), source_price = COALESCE(source_price, $4),
       source_unit = COALESCE(source_unit, $5),
       unit = CASE WHEN unit_price IS NULL THEN $7 ELSE unit END,
       unit_price = COALESCE(unit_price, $6),
       updated_at = now()
     WHERE tenant_id = $1 AND id = $2`,
    [tenantId, targetId, source.source_code, source.source_price, source.source_unit, source.unit_price, source.unit]
  );
  const history = await client.query(
    `UPDATE supplier_product_price_history SET supplier_product_id = $3
     WHERE tenant_id = $1 AND supplier_product_id = $2`,
    [tenantId, sourceId, targetId]
  );
  const fiches = await patchIngredients(
    client,
    tenantId,
    {
      // Relié par l'id, ou seulement par les noms (fiches plus anciennes).
      sql: `(ing->>'supplierProductId' = $3 OR (
               NULLIF(ing->>'supplierProductId', '') IS NULL
               AND lower(ing->>'name') = lower($4)
               AND (ing->>'supplierId' = $5 OR lower(ing->>'supplier') = lower($6))))`,
      params: [sourceId, source.name, source.supplier_id, source.supplier_name],
    },
    {
      supplierProductId: targetId,
      name: target.name,
      supplierId: target.supplier_id,
      supplier: target.supplier_name,
      ...(target.source_code || source.source_code ? { supplierCode: target.source_code || source.source_code } : {}),
    }
  );
  await client.query("DELETE FROM supplier_products WHERE tenant_id = $1 AND id = $2", [tenantId, sourceId]);
  return { fichesUpdated: fiches, historyMoved: history.rowCount };
}

/**
 * Fusionne le fournisseur `sourceId` dans `targetId` : ses produits passent chez le fournisseur
 * conservé (fusionnés avec un produit de même nom s'il en a un), les fiches suivent.
 */
export async function mergeSuppliers(client, { tenantId, sourceId, targetId }) {
  if (sourceId === targetId) throw new Error("same_item");
  const { rows: suppliers } = await client.query(
    "SELECT id, name FROM suppliers WHERE tenant_id = $1 AND id = ANY($2::text[]) FOR UPDATE",
    [tenantId, [sourceId, targetId]]
  );
  const source = suppliers.find((s) => s.id === sourceId);
  const target = suppliers.find((s) => s.id === targetId);
  if (!source || !target) throw new Error("not_found");

  const { rows: products } = await client.query(
    "SELECT id, name FROM supplier_products WHERE tenant_id = $1 AND supplier_id = $2",
    [tenantId, sourceId]
  );
  let productsMoved = 0;
  let productsMerged = 0;
  for (const product of products) {
    const twin = await client.query(
      "SELECT id FROM supplier_products WHERE tenant_id = $1 AND supplier_id = $2 AND lower(name) = lower($3)",
      [tenantId, targetId, product.name]
    );
    if (twin.rows[0]) {
      // Le même produit existe chez le fournisseur conservé : on fusionne les deux.
      await mergeProducts(client, { tenantId, sourceId: product.id, targetId: twin.rows[0].id, acrossSuppliers: true });
      productsMerged += 1;
    } else {
      await client.query("UPDATE supplier_products SET supplier_id = $2, updated_at = now() WHERE id = $1", [
        product.id,
        targetId,
      ]);
      productsMoved += 1;
    }
  }

  const fichesUpdated = await patchIngredients(
    client,
    tenantId,
    { sql: `(ing->>'supplierId' = $3 OR lower(ing->>'supplier') = lower($4))`, params: [sourceId, source.name] },
    { supplierId: targetId, supplier: target.name }
  );
  await client.query("DELETE FROM suppliers WHERE tenant_id = $1 AND id = $2", [tenantId, sourceId]);
  return { productsMoved, productsMerged, fichesUpdated };
}

const ERRORS = { same_item: 400, not_found: 404, other_supplier: 400 };

export function registerMergeRoutes({ route, pool, tenantId, managerRoles }) {
  const run = async (req, res, merge) => {
    if (!managerRoles.has(req.auth?.role)) return res.status(403).json({ ok: false, error: "manager_only" });
    const into = String(req.body?.into ?? "");
    if (!into) return res.status(400).json({ ok: false, error: "missing_target" });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await merge(client, tenantId(req), into);
      await client.query("COMMIT");
      res.json({ ok: true, ...result });
    } catch (error) {
      await client.query("ROLLBACK");
      if (ERRORS[error.message]) return res.status(ERRORS[error.message]).json({ ok: false, error: error.message });
      throw error;
    } finally {
      client.release();
    }
  };

  // Noms lus avant la fusion : la source n'existe plus après.
  const names = async (client, sql, tenant, ids) =>
    Object.fromEntries((await client.query(sql, [tenant, ids])).rows.map((row) => [row.id, row]));

  route("post", "/api/suppliers/:supplierId/merge", (req, res) =>
    run(req, res, async (client, tenant, into) => {
      const source = req.params.supplierId;
      const before = await names(client, "SELECT id, name FROM suppliers WHERE tenant_id = $1 AND id = ANY($2::text[])", tenant, [source, into]);
      const result = await mergeSuppliers(client, { tenantId: tenant, sourceId: source, targetId: into });
      await auditFor(req, tenant)(client, "supplier.merged", { type: "supplier", id: into, label: before[into]?.name }, {
        from: before[source]?.name,
        fromId: source,
        ...result,
      });
      return result;
    })
  );

  route("post", "/api/suppliers/:supplierId/products/:productId/merge", (req, res) =>
    run(req, res, async (client, tenant, into) => {
      const owner = await client.query(
        "SELECT 1 FROM supplier_products WHERE tenant_id = $1 AND id = $2 AND supplier_id = $3",
        [tenant, req.params.productId, req.params.supplierId]
      );
      if (!owner.rowCount) throw new Error("not_found");
      const source = req.params.productId;
      const before = await names(
        client,
        `SELECT product.id, product.name, supplier.name AS supplier FROM supplier_products AS product
         JOIN suppliers AS supplier ON supplier.id = product.supplier_id
         WHERE product.tenant_id = $1 AND product.id = ANY($2::text[])`,
        tenant,
        [source, into]
      );
      const result = await mergeProducts(client, { tenantId: tenant, sourceId: source, targetId: into });
      await auditFor(req, tenant)(client, "product.merged", { type: "supplier_product", id: into, label: before[into]?.name }, {
        from: before[source]?.name,
        fromId: source,
        supplier: before[into]?.supplier,
        ...result,
      });
      return result;
    })
  );
}
