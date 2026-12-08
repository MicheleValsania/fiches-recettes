// Connexion à la base pour les commandes d'administration (membres, mots de passe).
// Variables PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE lues dans .env.railway
// (comme scripts/backup-railway.ps1) ou dans l'environnement.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const [name, ...rest] = line.split("=");
    if (!process.env[name.trim()]) process.env[name.trim()] = rest.join("=").trim();
  }
}

export function createAdminPool(envFile = ".env.railway") {
  loadEnvFile(path.resolve(root, envFile));
  for (const name of ["PGHOST", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE"]) {
    if (!process.env[name]) {
      console.error(`Variable ${name} manquante (fichier ${envFile} ou environnement).`);
      process.exit(1);
    }
  }
  return new pg.Pool({
    host: process.env.PGHOST,
    port: Number(process.env.PGPORT),
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE,
  });
}
