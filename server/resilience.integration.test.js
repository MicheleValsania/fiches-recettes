import assert from "node:assert/strict";
import test from "node:test";

import pg from "pg";

import { registerTenant, request, startIntegrationServer, testDatabaseUrl } from "./integrationHarness.js";

const options = { skip: !testDatabaseUrl, timeout: 30_000 };

test("the server survives Postgres closing its idle connections", options, async (t) => {
  const { baseUrl, pool } = await startIntegrationServer(t);
  const { token } = await registerTenant(baseUrl, { email: "coupure@exemple.test", organizationName: "Coupure" });
  assert.equal((await request(baseUrl, "/api/fiches", { token })).response.status, 200);
  assert.ok(pool.idleCount > 0, "the pool keeps idle connections between requests");

  // Comme un redémarrage ou une maintenance de l'hébergeur : Postgres coupe les connexions inactives.
  const admin = new pg.Pool({ connectionString: testDatabaseUrl });
  await admin.query(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
    [pool.options.database]
  );
  await admin.end();
  await new Promise((resolve) => setTimeout(resolve, 200));

  // Le serveur répond toujours : le pool a écarté les connexions coupées et en ouvre de nouvelles.
  assert.equal((await request(baseUrl, "/api/fiches", { token })).response.status, 200);
});
