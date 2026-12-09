// Relie aux produits du catalogue les ingrédients de fiches restés sans lien (voir server/relink.js).
//
//   npm run fiches:relier              → aperçu, ne modifie rien
//   npm run fiches:relier -- --apply   → enregistre les liens
//
// Faire une sauvegarde avant --apply (scripts/backup-railway.ps1).
// Connexion : voir scripts/railwayPool.mjs.

import { parseArgs } from "node:util";

import { relinkFicheProducts } from "../server/relink.js";
import { createAdminPool } from "./railwayPool.mjs";

const { values } = parseArgs({
  options: {
    apply: { type: "boolean", default: false },
    env: { type: "string", default: ".env.railway" },
  },
});

const pool = createAdminPool(values.env);
const client = await pool.connect();

try {
  await client.query("BEGIN");
  const result = await relinkFicheProducts(client, { apply: values.apply });
  await client.query(values.apply ? "COMMIT" : "ROLLBACK");

  console.log(`Base : ${process.env.PGHOST}${values.apply ? "" : "  (aperçu, rien n'est modifié)"}`);
  console.log(`\nÀ relier : ${result.linked.length} ingrédient(s) dans ${result.fichesUpdated} fiche(s)`);
  for (const l of result.linked) console.log(`  ${l.tenant} · ${l.fiche} · ${l.ingredient} → ${l.product} (${l.supplier})`);
  console.log(`\nNon reliés, à vérifier dans la fiche : ${result.unmatched.length}`);
  for (const u of result.unmatched) console.log(`  ${u.tenant} · ${u.fiche} · ${u.ingredient} (${u.supplier}) : ${u.reason}`);
  if (!values.apply && result.linked.length) console.log("\nPour enregistrer : npm run fiches:relier -- --apply");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(`Échec : ${error.message}`);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
