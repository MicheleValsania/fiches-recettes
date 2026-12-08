// Ajoute une personne à une organisation existante (par défaut : celle du camping).
//
//   npm run membres:ajouter -- --email second@exemple.fr --nom "Prénom Nom" --role editor
//
// Rôles : owner, admin, editor (lecture et écriture), viewer (lecture seule).
// Connexion : variables PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE,
// lues dans .env.railway (comme scripts/backup-railway.ps1) ou dans l'environnement.
// Le mot de passe provisoire s'affiche une seule fois : à transmettre de vive voix
// ou par un autre canal que l’e-mail (il ne peut pas encore être changé dans l’application).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import pg from "pg";

import { MEMBER_ROLES, addMember } from "../server/members.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CAMPSITE_TENANT = "00000000-0000-4000-8000-000000000001";

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const [name, ...rest] = line.split("=");
    if (!process.env[name.trim()]) process.env[name.trim()] = rest.join("=").trim();
  }
}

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

loadEnvFile(path.resolve(root, values.env));
for (const name of ["PGHOST", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE"]) {
  if (!process.env[name]) {
    console.error(`Variable ${name} manquante (fichier ${values.env} ou environnement).`);
    process.exit(1);
  }
}

const pool = new pg.Pool({
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT),
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  database: process.env.PGDATABASE,
});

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
