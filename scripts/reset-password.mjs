// Remplace le mot de passe d'un compte par un mot de passe provisoire.
//
//   npm run membres:reinitialiser -- --email chef@exemple.fr
//
// Le nouveau mot de passe s'affiche une seule fois : à transmettre de vive voix ou par
// un autre canal que l'e-mail. L'ancien ne fonctionne plus ; une session déjà ouverte
// reste valable jusqu'à son expiration (8 h au plus).
// Connexion : voir scripts/railwayPool.mjs.

import { parseArgs } from "node:util";

import { resetPassword } from "../server/members.js";
import { createAdminPool } from "./railwayPool.mjs";

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    env: { type: "string", default: ".env.railway" },
  },
});

if (!values.email) {
  console.error("Usage : npm run membres:reinitialiser -- --email adresse@exemple.fr");
  process.exit(1);
}

const pool = createAdminPool(values.env);

try {
  const account = await resetPassword(pool, { email: values.email });
  console.log(`Mot de passe réinitialisé (${process.env.PGHOST})`);
  console.log(`  Nom           : ${account.displayName}`);
  console.log(`  E-mail        : ${account.email}`);
  console.log(`  Établissement : ${account.tenantName ?? "-"}`);
  console.log(`  Mot de passe  : ${account.password}`);
  console.log("Ce mot de passe ne sera plus affiché.");
} catch (error) {
  console.error(`Échec : ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
