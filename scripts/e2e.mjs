// Tests de parcours dans un vrai navigateur (Playwright), sur une base PostgreSQL neuve :
//   npm run test:e2e
// Base de départ : E2E_DATABASE_URL, sinon TEST_DATABASE_URL, sinon le Postgres local.
// Le script crée une base « e2e_… », lance les tests (playwright.config.ts démarre l'API
// et l'application), puis supprime la base.

import { spawn } from "node:child_process";
import crypto from "node:crypto";

import pg from "pg";

const baseUrl =
  process.env.E2E_DATABASE_URL || process.env.TEST_DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:5432/postgres";
const database = `e2e_${crypto.randomBytes(4).toString("hex")}`;
const admin = new pg.Client({ connectionString: baseUrl });
await admin.connect();
await admin.query(`CREATE DATABASE ${database}`);

const url = new URL(baseUrl);
const env = {
  ...process.env,
  PGHOST: url.hostname,
  PGPORT: url.port || "5432",
  PGUSER: decodeURIComponent(url.username),
  PGPASSWORD: decodeURIComponent(url.password),
  PGDATABASE: database,
};

const code = await new Promise((resolve) => {
  const child = spawn("npx", ["playwright", "test", ...process.argv.slice(2)], { stdio: "inherit", env, shell: false });
  child.on("exit", (exitCode) => resolve(exitCode ?? 1));
});

await admin.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
await admin.end();
process.exit(code);
