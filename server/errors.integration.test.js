import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { addMember } from "./members.js";
import { registerTenant, request, startIntegrationServer, testDatabaseUrl } from "./integrationHarness.js";

// Format unique des erreurs (Spécification MCP v1.3, §8) sur ce que le serveur MCP rencontrera :
// contrôle d'accès, routes de lecture autorisées, route inconnue, corps illisible.

const MCP_SECRET = "local-integration-mcp-server-secret-0123456789";

function assertUniform(payload, code, { retryable = false } = {}) {
  assert.equal(payload.ok, false);
  assert.equal(payload.code, code);
  assert.equal(typeof payload.message, "string");
  assert.ok(payload.message.length > 0);
  assert.equal(payload.retryable, retryable);
  assert.equal(payload.error, undefined, "une seule forme : pas de champ `error`");
}

async function exchange(baseUrl, token) {
  const response = await fetch(`${baseUrl}/api/mcp/exchange`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-MCP-Server-Secret": MCP_SECRET },
    body: JSON.stringify({ token }),
  });
  return response.json();
}

test("access, not found and validation errors share the single shape", { skip: !testDatabaseUrl, timeout: 60_000 }, async (t) => {
  const { baseUrl, pool } = await startIntegrationServer(t, { env: { MCP_SERVER_SECRET: MCP_SECRET } });
  const a = await registerTenant(baseUrl, { email: "errors-a@example.test", organizationName: "Tenant Errors A" });
  const b = await registerTenant(baseUrl, { email: "errors-b@example.test", organizationName: "Tenant Errors B" });
  const ficheB = crypto.randomUUID();
  await request(baseUrl, "/api/fiches", {
    method: "POST",
    token: b.token,
    body: { id: ficheB, title: "B", portions: 1, ingredients: [], steps: [], allergens: [], equipment: [] },
  });

  // Sans credential, credential invalide.
  const anonymous = await request(baseUrl, "/api/fiches");
  assert.equal(anonymous.response.status, 401);
  assertUniform(anonymous.payload, "unauthorized");
  assertUniform((await request(baseUrl, "/api/fiches", { token: "garbage" })).payload, "unauthorized");

  // Lecture seule.
  const viewer = await addMember(pool, { tenantId: a.tenantId, email: "lecteur@errors.test", displayName: "Lecteur", role: "viewer" });
  const viewerLogin = await request(baseUrl, "/api/auth/login", { method: "POST", body: { email: viewer.email, password: viewer.password } });
  const readOnly = await request(baseUrl, "/api/suppliers", { method: "POST", token: viewerLogin.payload.token, body: { name: "X" } });
  assert.equal(readOnly.response.status, 403);
  assertUniform(readOnly.payload, "read_only");

  // Autre établissement : not_found, jamais forbidden.
  for (const path of [`/api/fiches/${ficheB}`, `/api/fiches/${ficheB}/costing`]) {
    const missing = await request(baseUrl, path, { token: a.token });
    assert.equal(missing.response.status, 404, path);
    assertUniform(missing.payload, "not_found");
  }

  // Paramètre invalide.
  const badFilter = await request(baseUrl, "/api/fiches?archived=yes", { token: a.token });
  assert.equal(badFilter.response.status, 400);
  assertUniform(badFilter.payload, "validation_error");
  assert.deepEqual(badFilter.payload.details, { field: "archived" });
  for (const archived of ["exclude", "only", "include"]) {
    assert.equal((await request(baseUrl, `/api/fiches?archived=${archived}`, { token: a.token })).response.status, 200, archived);
  }

  // Route inconnue : JSON, pas la page HTML d'Express.
  const unknown = await request(baseUrl, "/api/does-not-exist", { token: a.token });
  assert.equal(unknown.response.status, 404);
  assertUniform(unknown.payload, "not_found");

  // Corps illisible.
  const invalidJson = await fetch(`${baseUrl}/api/costing/preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${a.token}` },
    body: "{",
  });
  assert.equal(invalidJson.status, 400);
  assertUniform(await invalidJson.json(), "validation_error");

  // Credential MCP : refus et lectures manquantes au même format.
  const created = await request(baseUrl, "/api/account/mcp-tokens", { method: "POST", token: a.token, body: { name: "Erreurs" } });
  const credential = (await exchange(baseUrl, created.payload.token)).access_token;
  assertUniform((await request(baseUrl, "/api/members", { token: credential })).payload, "forbidden");
  assertUniform((await request(baseUrl, "/api/fiches", { method: "POST", token: credential, body: {} })).payload, "scope_missing");
  assertUniform((await request(baseUrl, `/api/fiches/${ficheB}`, { token: credential })).payload, "not_found");
  assertUniform((await request(baseUrl, "/api/costing/preview", { method: "POST", token: credential, body: {} })).payload, "validation_error");
  // Listes d'un fournisseur ou d'un produit inconnus : vides, comme pour un autre établissement (rien n'est révélé).
  assert.deepEqual((await request(baseUrl, `/api/suppliers/${crypto.randomUUID()}/products`, { token: credential })).payload, []);
});
