// Réparation : relie aux produits du catalogue les ingrédients de fiches restés sans lien.
// Jusqu'à la PR #19, un produit saisi dans une ligne de fiche n'était pas relié
// (supplierProductId absent) : le coût s'affichait par le nom, mais les alertes de prix
// et l'export CookOps ne voyaient pas la fiche.
//
// Règle prudente : un ingrédient n'est relié que si son fournisseur est connu (par id, ou
// par un nom qui ne désigne qu'un seul fournisseur) et qu'un seul produit de ce fournisseur
// porte le même nom (comparaison de normalizeName, comme les mises à jour de prix).
// Tout le reste est listé, sans rien modifier.

import { normalizeName } from "./prices.js";

function groupBy(rows, key) {
  const map = new Map();
  for (const row of rows) {
    const k = key(row);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(row);
  }
  return map;
}

/**
 * Parcourt les fiches (d'un établissement, ou de tous) et relie ce qui peut l'être sans doute.
 * Sans `apply`, ne modifie rien. Avec `apply`, à appeler dans une transaction.
 */
export async function relinkFicheProducts(client, { tenantId = null, apply = false } = {}) {
  const scope = tenantId ? "WHERE tenant_id = $1" : "";
  const params = tenantId ? [tenantId] : [];
  const { rows: suppliers } = await client.query(`SELECT id, tenant_id, name FROM suppliers ${scope}`, params);
  const { rows: products } = await client.query(
    `SELECT id, tenant_id, supplier_id, name FROM supplier_products ${scope}`,
    params
  );
  const { rows: fiches } = await client.query(
    `SELECT f.id, f.tenant_id, f.title, f.data, t.name AS tenant_name
     FROM fiches AS f LEFT JOIN tenants AS t ON t.id = f.tenant_id
     ${tenantId ? "WHERE f.tenant_id = $1" : ""}
     ORDER BY t.name, f.title
     ${apply ? "FOR UPDATE OF f" : ""}`,
    params
  );

  const supplierById = new Map(suppliers.map((s) => [s.id, s]));
  const suppliersByName = groupBy(suppliers, (s) => `${s.tenant_id}|${normalizeName(s.name)}`);
  const productsByName = groupBy(products, (p) => `${p.supplier_id}|${normalizeName(p.name)}`);

  const linked = [];
  const unmatched = [];
  let fichesUpdated = 0;

  for (const fiche of fiches) {
    const ingredients = Array.isArray(fiche.data?.ingredients) ? fiche.data.ingredients : [];
    let changed = false;
    const next = ingredients.map((ing) => {
      if (!ing || ing.supplierProductId || ing.subFicheId !== undefined) return ing;
      const name = String(ing.name ?? "").trim();
      const supplierText = String(ing.supplier ?? "").trim();
      if (!name || (!ing.supplierId && !supplierText)) return ing; // ingrédient libre : rien à relier

      const where = { tenant: fiche.tenant_name ?? fiche.tenant_id, fiche: fiche.title, ingredient: name };
      let supplier = ing.supplierId ? supplierById.get(ing.supplierId) : undefined;
      if (supplier && supplier.tenant_id !== fiche.tenant_id) supplier = undefined;
      if (!supplier) {
        const candidates = suppliersByName.get(`${fiche.tenant_id}|${normalizeName(supplierText)}`) ?? [];
        if (candidates.length !== 1) {
          unmatched.push({ ...where, supplier: supplierText, reason: candidates.length ? "fournisseur ambigu" : "fournisseur introuvable" });
          return ing;
        }
        supplier = candidates[0];
      }

      const matches = productsByName.get(`${supplier.id}|${normalizeName(name)}`) ?? [];
      if (matches.length !== 1) {
        unmatched.push({ ...where, supplier: supplier.name, reason: matches.length ? "produit ambigu" : "produit introuvable" });
        return ing;
      }
      changed = true;
      linked.push({ ...where, supplier: supplier.name, product: matches[0].name });
      return { ...ing, supplier: supplier.name, supplierId: supplier.id, supplierProductId: matches[0].id };
    });

    if (changed) {
      fichesUpdated += 1;
      if (apply) {
        await client.query(
          "UPDATE fiches SET data = jsonb_set(data, '{ingredients}', $2::jsonb), updated_at = now() WHERE id = $1",
          [fiche.id, JSON.stringify(next)]
        );
      }
    }
  }

  return { linked, unmatched, fichesUpdated };
}
