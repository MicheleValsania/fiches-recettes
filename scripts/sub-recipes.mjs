// Remplace les préparations « Interne » par leur fiche (sous-fiche), quand le coût suit.
// Règles et cas refusés : src/utils/subRecipeConversion.ts.
//
//   npm run fiches:sous-fiches              → aperçu, ne modifie rien
//   npm run fiches:sous-fiches -- --apply   → enregistre
//
// Les produits « Interne » restent dans le catalogue : à supprimer à la main s'ils ne servent plus.
// Faire une sauvegarde avant --apply (scripts/backup-railway.ps1).
// Connexion : voir scripts/railwayPool.mjs.

import { parseArgs } from "node:util";

import { createAdminPool } from "./railwayPool.mjs";
import { planSubRecipeConversion } from "../.tmp/scripts/src/utils/subRecipeConversion.js";

const { values } = parseArgs({
  options: {
    apply: { type: "boolean", default: false },
    env: { type: "string", default: ".env.railway" },
  },
});

const euros = (value) => (value == null ? "?" : `${value.toFixed(2).replace(".", ",")} €`);
const REASONS = {
  noFiche: () => "aucune fiche de ce nom",
  severalFiches: (s) => `${s.count} fiches portent ce nom`,
  incomplete: (s) => `coût de la fiche incomplet, sans prix : ${s.missing.join(", ") || "?"}`,
  unitMismatch: (s) =>
    s.costUnit === "pc"
      ? `la fiche donne un coût par portion, la ligne est en « ${s.qty} » : indiquer le rendement dans la fiche (ex. 1,2 kg)`
      : `la fiche donne un coût par ${s.costUnit}, la ligne est en « ${s.qty} »`,
  subRecipe: (s) =>
    ({
      cycle: "les deux fiches s'utiliseraient l'une l'autre",
      no_yield: "rendement et portions manquent dans la fiche",
      depth: "trop de niveaux de sous-fiches",
      missing: "fiche introuvable",
    })[s.error],
};

const pool = createAdminPool(values.env);
const client = await pool.connect();

try {
  await client.query("BEGIN");
  const { rows: tenants } = await client.query("SELECT id, name FROM tenants ORDER BY name");
  console.log(`Base : ${process.env.PGHOST}${values.apply ? "" : "  (aperçu, rien n'est modifié)"}`);

  for (const tenant of tenants) {
    const { rows: suppliers } = await client.query("SELECT id, name FROM suppliers WHERE tenant_id = $1", [tenant.id]);
    const { rows: products } = await client.query(
      `SELECT id, supplier_id AS "supplierId", name, unit_price AS "unitPrice", unit, source_code AS "supplierCode"
       FROM supplier_products WHERE tenant_id = $1`,
      [tenant.id]
    );
    const { rows } = await client.query(
      `SELECT id, title, data FROM fiches WHERE tenant_id = $1 ORDER BY title ${values.apply ? "FOR UPDATE" : ""}`,
      [tenant.id]
    );
    const fiches = rows.map((r) => ({ ...r.data, id: r.id, title: r.title ?? r.data?.title ?? "", ingredients: r.data?.ingredients ?? [] }));
    const { items, changed } = await planSubRecipeConversion(fiches, suppliers, products);
    if (items.length === 0) continue;

    const ok = items.filter((i) => i.status.code === "ok");
    const refused = items.filter((i) => i.status.code !== "ok");
    console.log(`\n=== ${tenant.name} ===`);
    console.log(`\nÀ convertir : ${ok.length} ligne(s) dans ${changed.length} fiche(s)   [coût de la ligne : prix Interne → sous-fiche]`);
    for (const i of ok) {
      console.log(`  ${i.ficheTitle} · ${i.ingredient} (${i.qty}) → « ${i.subFicheTitle} »   ${euros(i.before)} → ${euros(i.after)}`);
    }
    console.log(`\nLaissés tels quels : ${refused.length}`);
    for (const i of refused) {
      console.log(`  ${i.ficheTitle} · ${i.ingredient} (${i.qty}) : ${REASONS[i.status.code](i.status)}`);
    }

    if (values.apply) {
      for (const fiche of changed) {
        await client.query(
          "UPDATE fiches SET data = jsonb_set(data, '{ingredients}', $3::jsonb), updated_at = now() WHERE id = $1 AND tenant_id = $2",
          [fiche.id, tenant.id, JSON.stringify(fiche.ingredients)]
        );
      }
    }
  }

  await client.query(values.apply ? "COMMIT" : "ROLLBACK");
  if (!values.apply) console.log("\nPour enregistrer : npm run fiches:sous-fiches -- --apply");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(`Échec : ${error.message}`);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
