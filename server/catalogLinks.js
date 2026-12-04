import { normalizeCode } from "./prices.js";

export const MAX_SERVICE_CODE_UPDATES = 500;

/**
 * Suppliers and products of a tenant, for CookOps product reconciliation.
 */
export async function readServiceCatalog(client, tenantId) {
  const { rows: suppliers } = await client.query(
    "SELECT id, name FROM suppliers WHERE tenant_id = $1 ORDER BY name ASC",
    [tenantId]
  );
  const { rows: products } = await client.query(
    `SELECT id, supplier_id, name, source_code, unit_price, unit, updated_at
     FROM supplier_products
     WHERE tenant_id = $1
     ORDER BY name ASC`,
    [tenantId]
  );
  const bySupplier = new Map(suppliers.map((supplier) => [supplier.id, { ...supplier, products: [] }]));
  for (const product of products) {
    bySupplier.get(product.supplier_id)?.products.push({
      id: product.id,
      name: product.name,
      supplier_code: product.source_code || null,
      unit_price: product.unit_price == null ? null : Number(product.unit_price),
      unit: product.unit || null,
      updated_at: product.updated_at,
    });
  }
  return [...bySupplier.values()];
}

/**
 * Write supplier codes on products that have none. Existing codes are never overwritten and a code
 * already used by another product of the same supplier is refused.
 */
export async function applyServiceCodeUpdates(client, { tenantId, updates }) {
  const results = [];
  for (const raw of updates) {
    const productId = String(raw?.fiches_product_id ?? "").trim();
    const code = String(raw?.supplier_code ?? "").trim();
    if (!productId || !code || code.length > 128) {
      results.push({ fiches_product_id: productId || null, status: "invalid" });
      continue;
    }

    const { rows } = await client.query(
      `SELECT id, supplier_id, source_code FROM supplier_products
       WHERE id = $1 AND tenant_id = $2
       FOR UPDATE`,
      [productId, tenantId]
    );
    const product = rows[0];
    if (!product) {
      results.push({ fiches_product_id: productId, status: "not_found" });
      continue;
    }

    const wanted = normalizeCode(code);
    if (product.source_code) {
      const same = normalizeCode(product.source_code) === wanted;
      results.push({
        fiches_product_id: productId,
        status: same ? "unchanged" : "already_coded",
        supplier_code: product.source_code,
      });
      continue;
    }

    const { rows: siblings } = await client.query(
      `SELECT id, name, source_code FROM supplier_products
       WHERE tenant_id = $1 AND supplier_id = $2 AND id <> $3 AND source_code IS NOT NULL`,
      [tenantId, product.supplier_id, productId]
    );
    const conflict = siblings.find((row) => normalizeCode(row.source_code) === wanted);
    if (conflict) {
      results.push({
        fiches_product_id: productId,
        status: "conflict",
        conflicting_product_id: conflict.id,
        conflicting_product_name: conflict.name,
      });
      continue;
    }

    await client.query(
      "UPDATE supplier_products SET source_code = $1, updated_at = now() WHERE id = $2 AND tenant_id = $3",
      [code, productId, tenantId]
    );
    results.push({ fiches_product_id: productId, status: "updated", supplier_code: code });
  }
  return { results };
}
