import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { addMember } from "./members.js";
import { loginLegacy, registerTenant, request, startIntegrationServer, testDatabaseUrl } from "./integrationHarness.js";

// Jetons personnels et échange MCP (Spécification MCP v1.3, §3 et §9 points 3-4).

const MCP_SECRET = "local-integration-mcp-server-secret-0123456789";
const options = { skip: !testDatabaseUrl, timeout: 60_000 };

async function exchange(baseUrl, token, secret = MCP_SECRET) {
  const response = await fetch(`${baseUrl}/api/mcp/exchange`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(secret ? { "X-MCP-Server-Secret": secret } : {}) },
    body: JSON.stringify({ token }),
  });
  return { response, payload: await response.json() };
}

async function createToken(baseUrl, sessionToken, body) {
  return request(baseUrl, "/api/account/mcp-tokens", { method: "POST", token: sessionToken, body });
}

async function login(baseUrl, email, password) {
  const result = await request(baseUrl, "/api/auth/login", { method: "POST", body: { email, password } });
  assert.equal(result.response.status, 200);
  return result.payload.token;
}

const fiche = (id, title) => ({
  id,
  title,
  portions: 4,
  ingredients: [],
  steps: [],
  allergens: [],
  equipment: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

test("without MCP_SERVER_SECRET the exchange endpoint is off", options, async (t) => {
  const { baseUrl } = await startIntegrationServer(t, { env: { MCP_SERVER_SECRET: "" } });
  const result = await exchange(baseUrl, "frm_whatever");
  assert.equal(result.response.status, 404);
  assert.equal(result.payload.code, "not_found");
});

test("a personal token is shown once, stored hashed, exchanged for a read credential isolated by tenant", options, async (t) => {
  const { baseUrl, pool } = await startIntegrationServer(t, { env: { MCP_SERVER_SECRET: MCP_SECRET } });
  const a = await registerTenant(baseUrl, { email: "owner-a@example.test", organizationName: "Tenant MCP A" });
  const b = await registerTenant(baseUrl, { email: "owner-b@example.test", organizationName: "Tenant MCP B" });
  const ficheA = crypto.randomUUID();
  const ficheB = crypto.randomUUID();
  assert.equal((await request(baseUrl, "/api/fiches", { method: "POST", token: a.token, body: fiche(ficheA, "Fiche A") })).response.status, 200);
  assert.equal((await request(baseUrl, "/api/fiches", { method: "POST", token: b.token, body: fiche(ficheB, "Fiche B") })).response.status, 200);

  const created = await createToken(baseUrl, a.token, { name: "Claude cuisine", scopes: ["read"] });
  assert.equal(created.response.status, 201);
  const personal = created.payload.token;
  assert.match(personal, /^frm_[A-Za-z0-9_-]{43}$/);
  assert.equal(created.payload.tokenInfo.status, "active");
  assert.deepEqual(created.payload.tokenInfo.scopes, ["read"]);
  const days = (new Date(created.payload.tokenInfo.expiresAt) - Date.now()) / 86_400_000;
  assert.ok(days > 89 && days <= 90, "90 jours par défaut");

  // Jamais relisible : ni dans la liste, ni en base, ni dans le registre.
  const list = await request(baseUrl, "/api/account/mcp-tokens", { token: a.token });
  assert.equal(list.payload.tokens.length, 1);
  assert.ok(!JSON.stringify(list.payload).includes(personal.slice(4)));
  assert.equal(list.payload.tokens[0].hint, `${personal.slice(0, 10)}…`);
  const stored = await pool.query("SELECT token_hash FROM mcp_tokens");
  assert.equal(stored.rows[0].token_hash, crypto.createHash("sha256").update(personal).digest("hex"));
  const auditRows = await pool.query("SELECT action, details::text FROM audit_log WHERE action LIKE 'mcp_token.%'");
  assert.deepEqual(auditRows.rows.map((row) => row.action), ["mcp_token.created"]);
  assert.ok(auditRows.rows.every((row) => !row.details.includes(personal.slice(4))));

  // Tenant B ne voit ni ne révoque le jeton de A.
  assert.equal((await request(baseUrl, "/api/account/mcp-tokens", { token: b.token })).payload.tokens.length, 0);
  const crossRevoke = await request(baseUrl, `/api/account/mcp-tokens/${created.payload.tokenInfo.id}`, { method: "DELETE", token: b.token });
  assert.equal(crossRevoke.response.status, 404);

  // Le jeton personnel est refusé par l'API : il ne vaut qu'auprès du serveur MCP.
  assert.equal((await request(baseUrl, "/api/fiches", { token: personal })).response.status, 401);

  // Échange : secret du serveur MCP obligatoire.
  assert.equal((await exchange(baseUrl, personal, "")).response.status, 401);
  assert.equal((await exchange(baseUrl, personal, `${MCP_SECRET}x`)).payload.code, "unauthorized");
  assert.equal((await exchange(baseUrl, "frm_unknown-token-value")).payload.code, "unauthorized");
  const exchanged = await exchange(baseUrl, personal);
  assert.equal(exchanged.response.status, 200);
  assert.equal(exchanged.response.headers.get("cache-control"), "no-store");
  assert.equal(exchanged.payload.expires_in, 300);
  assert.deepEqual(exchanged.payload.scopes, ["read"]);
  assert.equal(exchanged.payload.role, "owner");
  const credential = exchanged.payload.access_token;
  assert.ok((await pool.query("SELECT last_used_at FROM mcp_tokens")).rows[0].last_used_at);

  // Lecture dans son établissement, jamais dans un autre : not_found, pas forbidden.
  const fiches = await request(baseUrl, "/api/fiches", { token: credential });
  assert.equal(fiches.response.status, 200);
  assert.ok(fiches.payload.some((item) => item.id === ficheA));
  assert.ok(!fiches.payload.some((item) => item.id === ficheB));
  assert.equal((await request(baseUrl, `/api/fiches/${ficheA}/costing`, { token: credential })).response.status, 200);
  assert.equal((await request(baseUrl, `/api/fiches/${ficheB}`, { token: credential })).response.status, 404);
  assert.equal((await request(baseUrl, `/api/fiches/${ficheB}/costing`, { token: credential })).response.status, 404);

  // Scope read : aucune écriture, même pour un propriétaire.
  const write = await request(baseUrl, "/api/fiches", { method: "POST", token: credential, body: fiche(ficheA, "Réécrite") });
  assert.equal(write.response.status, 403);
  assert.deepEqual(write.payload, { ok: false, code: "scope_missing", message: "Scope propose required.", retryable: false });
  const deletion = await request(baseUrl, `/api/fiches/${ficheA}`, { method: "DELETE", token: credential });
  assert.equal(deletion.payload.code, "scope_missing");
  assert.equal((await request(baseUrl, `/api/fiches/${ficheA}`, { token: a.token })).payload.title, "Fiche A");

  // Routes hors liste : équipe, registre, gestion des jetons.
  for (const path of ["/api/members", "/api/audit", "/api/account/mcp-tokens", "/api/settings"]) {
    const denied = await request(baseUrl, path, { token: credential });
    assert.equal(denied.response.status, 403, path);
    assert.equal(denied.payload.code, "forbidden", path);
  }
  assert.equal((await createToken(baseUrl, credential, { name: "escalade" })).payload.code, "scope_missing");
  assert.equal((await request(baseUrl, "/api/auth/status", { token: credential })).payload.authenticated, false);

  // Révocation : la credential déjà remise tombe à la requête suivante.
  const revoke = await request(baseUrl, `/api/account/mcp-tokens/${created.payload.tokenInfo.id}`, { method: "DELETE", token: a.token });
  assert.equal(revoke.response.status, 200);
  assert.equal((await request(baseUrl, "/api/fiches", { token: credential })).response.status, 401);
  assert.equal((await exchange(baseUrl, personal)).payload.code, "token_revoked");
  assert.equal((await request(baseUrl, "/api/account/mcp-tokens", { token: a.token })).payload.tokens.length, 0);
  const actions = (await pool.query("SELECT action FROM audit_log WHERE action LIKE 'mcp_token.%' ORDER BY id")).rows;
  assert.deepEqual(actions.map((row) => row.action), ["mcp_token.created", "mcp_token.revoked"]);
});

test("expiry, propose scope, role changes and member removal", options, async (t) => {
  const { baseUrl, pool } = await startIntegrationServer(t, { env: { MCP_SERVER_SECRET: MCP_SECRET } });
  const owner = await registerTenant(baseUrl, { email: "owner-c@example.test", organizationName: "Tenant MCP C" });

  // Expiration : jeton et credential refusés.
  const expiring = await createToken(baseUrl, owner.token, { name: "Court", scopes: ["read"], expiresInDays: 30 });
  const expiringCredential = (await exchange(baseUrl, expiring.payload.token)).payload.access_token;
  await pool.query("UPDATE mcp_tokens SET expires_at = now() - interval '1 second' WHERE id = $1", [expiring.payload.tokenInfo.id]);
  assert.equal((await exchange(baseUrl, expiring.payload.token)).payload.code, "token_expired");
  assert.equal((await request(baseUrl, "/api/fiches", { token: expiringCredential })).response.status, 401);
  assert.equal((await request(baseUrl, "/api/account/mcp-tokens", { token: owner.token })).payload.tokens[0].status, "expired");

  // Propose : accepté pour un rédacteur, mais aucune écriture directe.
  const editor = await addMember(pool, { tenantId: owner.tenantId, email: "redacteur@example.test", displayName: "Rédacteur", role: "editor" });
  const editorSession = await login(baseUrl, editor.email, editor.password);
  const proposeToken = await createToken(baseUrl, editorSession, { name: "Propositions", scopes: ["read", "propose"] });
  assert.equal(proposeToken.response.status, 201);
  const proposeExchange = await exchange(baseUrl, proposeToken.payload.token);
  assert.deepEqual(proposeExchange.payload.scopes, ["read", "propose"]);
  const proposeCredential = proposeExchange.payload.access_token;
  const direct = await request(baseUrl, "/api/suppliers", { method: "POST", token: proposeCredential, body: { name: "Direct" } });
  assert.equal(direct.payload.code, "forbidden");

  // Déclassé en viewer : la credential en cours et les échanges suivants restent en lecture.
  const downgrade = await request(baseUrl, `/api/members/${editor.userId}`, { method: "PATCH", token: owner.token, body: { role: "viewer" } });
  assert.equal(downgrade.response.status, 200);
  assert.deepEqual((await exchange(baseUrl, proposeToken.payload.token)).payload.scopes, ["read"]);
  assert.equal((await request(baseUrl, "/api/fiches", { token: proposeCredential })).response.status, 200);

  // Un viewer crée seulement des jetons en lecture, et peut révoquer les siens.
  const viewerPropose = await createToken(baseUrl, editorSession, { name: "Interdit", scopes: ["read", "propose"] });
  assert.equal(viewerPropose.response.status, 403);
  assert.equal(viewerPropose.payload.code, "read_only");
  const viewerRead = await createToken(baseUrl, editorSession, { name: "Lecture", scopes: ["read"] });
  assert.equal(viewerRead.response.status, 201);
  const viewerList = await request(baseUrl, "/api/account/mcp-tokens", { token: editorSession });
  assert.deepEqual(viewerList.payload.allowedScopes, ["read"]);
  assert.equal(
    (await request(baseUrl, `/api/account/mcp-tokens/${viewerRead.payload.tokenInfo.id}`, { method: "DELETE", token: editorSession })).response.status,
    200
  );

  // Membre retiré : compte supprimé, jetons supprimés avec lui.
  const removal = await request(baseUrl, `/api/members/${editor.userId}`, { method: "DELETE", token: owner.token });
  assert.equal(removal.response.status, 200);
  assert.equal((await exchange(baseUrl, proposeToken.payload.token)).payload.code, "unauthorized");
  assert.equal((await request(baseUrl, "/api/fiches", { token: proposeCredential })).response.status, 401);
});

test("token creation is validated, limited and needs a personal session", options, async (t) => {
  const { baseUrl } = await startIntegrationServer(t, { env: { MCP_SERVER_SECRET: MCP_SECRET } });
  const owner = await registerTenant(baseUrl, { email: "owner-d@example.test", organizationName: "Tenant MCP D" });

  for (const body of [
    { name: "" },
    { name: "x".repeat(81) },
    { name: "Sans read", scopes: ["propose"] },
    { name: "Inconnu", scopes: ["read", "admin"] },
    { name: "Durée", expiresInDays: 7 },
  ]) {
    const result = await createToken(baseUrl, owner.token, body);
    assert.equal(result.response.status, 400, JSON.stringify(body));
    assert.equal(result.payload.code, "validation_error");
    assert.equal(result.payload.retryable, false);
  }

  for (let index = 0; index < 10; index += 1) {
    assert.equal((await createToken(baseUrl, owner.token, { name: `Jeton ${index}` })).response.status, 201);
  }
  const tooMany = await createToken(baseUrl, owner.token, { name: "Onzième" });
  assert.equal(tooMany.response.status, 409);
  assert.equal(tooMany.payload.code, "conflict");

  // Accès historique (mot de passe partagé) : pas de compte, pas de jeton.
  const legacy = await loginLegacy(baseUrl);
  assert.equal((await createToken(baseUrl, legacy, { name: "Historique" })).response.status, 403);
});

test("repeated wrong MCP server secrets are rate limited", options, async (t) => {
  const { baseUrl } = await startIntegrationServer(t, { env: { MCP_SERVER_SECRET: MCP_SECRET } });
  for (let index = 0; index < 5; index += 1) {
    assert.equal((await exchange(baseUrl, "frm_x", "wrong-secret")).response.status, 401);
  }
  const blocked = await exchange(baseUrl, "frm_x", "wrong-secret");
  assert.equal(blocked.response.status, 429);
  assert.equal(blocked.payload.code, "rate_limited");
  assert.equal(blocked.payload.retryable, true);
  assert.ok(Number(blocked.response.headers.get("retry-after")) > 0);
});

test("a token stays bound to its user and tenant, even for a member of several tenants", options, async (t) => {
  const { baseUrl, pool } = await startIntegrationServer(t, { env: { MCP_SERVER_SECRET: MCP_SECRET } });
  const a = await registerTenant(baseUrl, { email: "multi-a@example.test", organizationName: "Tenant Multi A" });
  const b = await registerTenant(baseUrl, { email: "multi-b@example.test", organizationName: "Tenant Multi B" });
  const ficheB = crypto.randomUUID();
  await request(baseUrl, "/api/fiches", { method: "POST", token: b.token, body: fiche(ficheB, "Fiche B") });

  // Le propriétaire de A est aussi membre de B (cas que l'interface ne crée pas, mais que la base permet).
  const { rows } = await pool.query("SELECT id FROM app_users WHERE email = 'multi-a@example.test'");
  const userA = rows[0].id;
  await pool.query("INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES ($1, $2, 'owner')", [b.tenantId, userA]);

  const created = await createToken(baseUrl, a.token, { name: "Lié à A" });
  const stored = await pool.query("SELECT tenant_id, user_id FROM mcp_tokens WHERE id = $1", [created.payload.tokenInfo.id]);
  assert.deepEqual(stored.rows[0], { tenant_id: a.tenantId, user_id: userA });

  const credential = (await exchange(baseUrl, created.payload.token)).payload.access_token;
  assert.equal((await request(baseUrl, `/api/fiches/${ficheB}`, { token: credential })).response.status, 404);
  assert.ok(!(await request(baseUrl, "/api/fiches", { token: credential })).payload.some((item) => item.id === ficheB));

  // Retiré de A mais toujours membre de B : le jeton de A ne vaut plus, il ne bascule pas sur B.
  await pool.query("DELETE FROM tenant_memberships WHERE tenant_id = $1 AND user_id = $2", [a.tenantId, userA]);
  assert.equal((await exchange(baseUrl, created.payload.token)).payload.code, "unauthorized");
  assert.equal((await request(baseUrl, "/api/fiches", { token: credential })).response.status, 401);
});

test("the previous MCP server secret is accepted during a rotation", options, async (t) => {
  const previous = "previous-integration-mcp-server-secret-012345";
  const { baseUrl } = await startIntegrationServer(t, { env: { MCP_SERVER_SECRET: MCP_SECRET, MCP_SERVER_SECRET_PREVIOUS: previous } });
  const owner = await registerTenant(baseUrl, { email: "rotation@example.test", organizationName: "Tenant Rotation" });
  const created = await createToken(baseUrl, owner.token, { name: "Rotation" });
  assert.equal((await exchange(baseUrl, created.payload.token, MCP_SECRET)).response.status, 200);
  assert.equal((await exchange(baseUrl, created.payload.token, previous)).response.status, 200);
  assert.equal((await exchange(baseUrl, created.payload.token, "another-secret-of-sufficient-length-000000")).response.status, 401);
  process.env.MCP_SERVER_SECRET_PREVIOUS = "";
});

test("an unreadable body is refused with 400 and never written to the logs", options, async (t) => {
  const { baseUrl } = await startIntegrationServer(t, { env: { MCP_SERVER_SECRET: MCP_SECRET } });
  const secretPart = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_xyzw";
  const logged = [];
  const original = console.error;
  console.error = (...args) => logged.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
  t.after(() => {
    console.error = original;
  });

  const response = await fetch(`${baseUrl}/api/mcp/exchange`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-MCP-Server-Secret": MCP_SECRET },
    body: `{"token":"frm_${secretPart}"`,
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    ok: false,
    code: "validation_error",
    message: "Request body is not valid JSON.",
    retryable: false,
    details: { reason: "invalid_body" },
  });
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: `{"email":"x@example.test","password":"${secretPart}`,
  });
  assert.equal(login.status, 400);
  assert.ok(logged.every((line) => !line.includes(secretPart)), logged.join("\n"));
});
