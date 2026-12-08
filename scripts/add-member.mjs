// Ajoute une personne à une organisation existante (par défaut : celle du camping).
//
//   npm run membres:ajouter -- --email second@exemple.fr --nom "Prénom Nom" --role editor
//
// Rôles : owner, admin, editor (lecture et écriture), viewer (lecture seule).
// Connexion : voir scripts/railwayPool.mjs.
// Le mot de passe provisoire s'affiche une seule fois : à transmettre de vive voix
// ou par un autre canal que l’e-mail (il ne peut pas encore être changé dans l’application).

import { parseArgs } from "node:util";

import { MEMBER_ROLES, addMember } from "../server/members.js";
import { createAdminPool } from "./railwayPool.mjs";

const CAMPSITE_TENANT = "00000000-0000-4000-8000-000000000001";

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    nom: { type: "string" },
    role: { type: "string", default: "editor" },
    organisation: { type: "string" },
    env: { type: "string", default: ".env.railway" },
  },
});

if (!values.email || !values.nom) {
  console.error(
    'Usage : npm run membres:ajouter -- --email adresse@exemple.fr --nom "Prénom Nom" [--role ' +
      `${MEMBER_ROLES.join("|")}] [--organisation <id>]`
  );
  process.exit(1);
}

const pool = createAdminPool(values.env);

try {
  const member = await addMember(pool, {
    tenantId: values.organisation || process.env.DEFAULT_TENANT_ID || CAMPSITE_TENANT,
    email: values.email,
    displayName: values.nom,
    role: values.role,
  });
  console.log(`Compte créé dans « ${member.tenantName} » (${process.env.PGHOST})`);
  console.log(`  Nom          : ${member.displayName}`);
  console.log(`  E-mail       : ${member.email}`);
  console.log(`  Rôle         : ${member.role}`);
  console.log(`  Mot de passe : ${member.password}`);
  console.log("Ce mot de passe ne sera plus affiché.");
} catch (error) {
  console.error(`Échec : ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
