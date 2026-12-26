import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { addMember } from "../../server/members.js";
import { registerTenant, request, startIntegrationServer, testDatabaseUrl } from "../../server/integrationHarness.js";
import { createMcpHttpServer } from "../src/app.js";
import { readConfig } from "../src/config.js";

// Bout en bout : client MCP officiel → ce serveur → API Express réelle sur une base temporaire.

const MCP_SECRET = "local-integration-mcp-server-secret-0123456789";
const options = { skip: !testDatabaseUrl, timeout: 90_000 };
const EXPECTED_TOOLS = ["build_order_list", "get_cost_impact", "get_fiche", "get_price_history", "list_fiches", "list_products", "list_suppliers"];

async function startStack(t, { ratePerMinute = 60, logger } = {}) {
  const { baseUrl, pool } = await startIntegrationServer(t, { env: { MCP_SERVER_SECRET: MCP_SECRET } });
  const { problems, config } = readConfig({ FICHES_API_URL: `${baseUrl}/api`, MCP_SERVER_SECRET: MCP_SECRET, MCP_RATE_LIMIT_PER_MINUTE: String(ratePerMinute) });
  assert.deepEqual(problems, []);
  const mcp = createMcpHttpServer(config, { logger });
  await new Promise((resolve) => mcp.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => mcp.close(resolve)));
  return { baseUrl, pool, mcpUrl: `http://127.0.0.1:${mcp.address().port}/mcp` };
}

async function connect(t, mcpUrl, token) {
  const client = new Client({ name: "integration-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: { headers: token ? { Authorization: `Bearer ${token}` } : {} },
  });
  await client.connect(transport);
  t.after(() => client.close());
  return client;
}

async function personalToken(baseUrl, sessionToken, body = { name: "MCP test" }) {
  const created = await request(baseUrl, "/api/account/mcp-tokens", { method: "POST", token: sessionToken, body });
  assert.equal(created.response.status, 201);
  return created.payload;
}

const call = async (client, name, args = {}) => {
  const result = await client.callTool({ name, arguments: args });
  return { ...result, data: JSON.parse(result.content[0].text) };
};

async function seed(baseUrl, token, label) {
  const supplier = (await request(baseUrl, "/api/suppliers", { method: "POST", token, body: { name: `Primeur ${label}` } })).payload;
  const product = (
    await request(baseUrl, `/api/suppliers/${supplier.id}/products`, {
      method: "POST",
      token,
      body: { name: `Crème 35 % ${label}`, unitPrice: 4, unit: "l", supplierCode: `CR-${label}` },
    })
  ).payload;
  await request(baseUrl, `/api/suppliers/${supplier.id}/products/${product.id}`, {
    method: "PUT",
    token,
    body: { name: product.name, unitPrice: 5, unit: "l", supplierCode: `CR-${label}` },
  });
  const ficheId = crypto.randomUUID();
  await request(baseUrl, "/api/fiches", {
    method: "POST",
    token,
    body: {
      id: ficheId,
      title: `Panna cotta ${label}`,
      category: "Desserts",
      portions: 4,
      sellingPriceTtc: 9,
      ingredients: [
        { name: "Crème", qty: "0,5 l", supplierId: supplier.id, supplier: supplier.name, supplierProductId: product.id },
        { name: "Vanille", qty: "1 pc" },
      ],
      steps: [],
      allergens: [],
      equipment: [],
    },
  });
  return { supplier, product, ficheId };
}

test("read tools over MCP: annotations, data of one establishment only, costing from the API", options, async (t) => {
  const { baseUrl, mcpUrl } = await startStack(t);
  const a = await registerTenant(baseUrl, { email: "mcp-a@example.test", organizationName: "MCP A" });
  const b = await registerTenant(baseUrl, { email: "mcp-b@example.test", organizationName: "MCP B" });
  const seededA = await seed(baseUrl, a.token, "A");
  const seededB = await seed(baseUrl, b.token, "B");
  const client = await connect(t, mcpUrl, (await personalToken(baseUrl, a.token)).token);

  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), EXPECTED_TOOLS);
  for (const tool of tools) {
    assert.deepEqual(
      tool.annotations,
      { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      tool.name
    );
  }

  const fiches = await call(client, "list_fiches", { query: "PANNA" });
  assert.equal(fiches.isError, undefined);
  assert.ok(fiches.data.fiches.some((fiche) => fiche.id === seededA.ficheId));
  assert.ok(!fiches.data.fiches.some((fiche) => fiche.id === seededB.ficheId));
  assert.equal((await call(client, "list_fiches", { category: "desserts" })).data.total >= 1, true);
  assert.equal((await call(client, "list_fiches", { category: "Entrées" })).data.total, 0);

  // Food cost : celui de l'API, sans recalcul. Vanille sans prix → incomplet, pas de pourcentage.
  const fiche = await call(client, "get_fiche", { fiche_id: seededA.ficheId });
  const api = (await request(baseUrl, `/api/fiches/${seededA.ficheId}/costing`, { token: a.token })).payload;
  const { ok: _ok, ...contract } = api;
  assert.deepEqual(fiche.data.costing, contract);
  assert.equal(fiche.data.costing.food_cost.complete, false);
  assert.equal(fiche.data.costing.margin.food_cost_pct, null);
  assert.equal(fiche.data.fiche.title, "Panna cotta A");
  assert.equal(fiche.data.review.status, "to_review");
  assert.deepEqual(fiche.data.review.issues, [{ code: "service" }]);

  // Autre établissement : not_found, jamais forbidden.
  const foreign = await call(client, "get_fiche", { fiche_id: seededB.ficheId });
  assert.equal(foreign.isError, true);
  assert.equal(foreign.data.code, "not_found");

  const suppliers = await call(client, "list_suppliers", {});
  const supplierNames = suppliers.data.suppliers.map((supplier) => supplier.name);
  assert.ok(supplierNames.includes("Primeur A"));
  assert.ok(!supplierNames.includes("Primeur B"));
  assert.deepEqual((await call(client, "list_suppliers", { query: "primeur" })).data.suppliers.map((supplier) => supplier.name), ["Primeur A"]);

  // Une seule normalisation : « creme 35 » trouve « Crème 35 % A ».
  const products = await call(client, "list_products", { query: "creme 35" });
  assert.equal(products.data.products.length, 1);
  assert.deepEqual(products.data.products[0], {
    ...products.data.products[0],
    name: "Crème 35 % A",
    supplier_name: "Primeur A",
    code: "CR-A",
    unit_price_ht: 5,
    unit: "l",
  });
  assert.equal((await call(client, "list_products", { supplier_id: seededB.supplier.id })).data.total, 0);

  const history = await call(client, "get_price_history", { product_id: seededA.product.id });
  assert.ok(history.data.history.length >= 1);
  assert.equal(history.data.history[0].unit_price_ht, 5);
  const foreignHistory = await call(client, "get_price_history", { product_id: seededB.product.id });
  assert.equal(foreignHistory.isError, true);
  assert.equal(foreignHistory.data.code, "not_found");

  // Calculs faits par Express, rien n'est écrit.
  const impact = await call(client, "get_cost_impact", { product_id: seededA.product.id, new_unit_price: 6 });
  assert.equal(impact.isError, undefined);
  assert.deepEqual(impact.data.fiches.map((item) => [item.id, item.via]), [[seededA.ficheId, "direct"]]);
  // 0,5 l × (6 − 5) € / 4 portions.
  assert.equal(impact.data.fiches[0].delta_per_portion_ht, 0.125);
  assert.equal((await call(client, "list_products", { query: "creme 35" })).data.products[0].unit_price_ht, 5);
  assert.equal((await call(client, "get_cost_impact", { product_id: seededB.product.id, new_unit_price: 6 })).data.code, "not_found");

  const order = await call(client, "build_order_list", { lines: [{ fiche_id: seededA.ficheId, portions: 8 }] });
  assert.deepEqual(order.data.lines.map((line) => [line.product_name, line.qty_net, line.unit]), [["Crème 35 % A", 1, "l"]]);
  assert.deepEqual(order.data.unresolved.map((line) => [line.ingredient, line.reason]), [["Vanille", "not_linked"]]);
  const foreignOrder = await call(client, "build_order_list", { lines: [{ fiche_id: seededB.ficheId, portions: 4 }] });
  assert.deepEqual(foreignOrder.data.unresolved.map((line) => line.reason), ["fiche_not_found"]);
});

test("proposal tools: only with the propose scope, nothing is written, a person decides", options, async (t) => {
  const { baseUrl, mcpUrl } = await startStack(t);
  const a = await registerTenant(baseUrl, { email: "mcp-prop@example.test", organizationName: "MCP Prop" });
  const b = await registerTenant(baseUrl, { email: "mcp-prop-b@example.test", organizationName: "MCP Prop B" });
  const { ficheId } = await seed(baseUrl, a.token, "P");
  const foreign = await seed(baseUrl, b.token, "Q");
  const before = (await request(baseUrl, `/api/fiches/${ficheId}`, { token: a.token })).payload;
  await request(baseUrl, "/api/fiches", { method: "POST", token: a.token, body: { ...before, storageProfiles: [{ id: "ancien" }] } });
  const client = await connect(t, mcpUrl, (await personalToken(baseUrl, a.token, { name: "Claude", scopes: ["read", "propose"] })).token);

  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), [...EXPECTED_TOOLS, "get_proposal", "list_proposals", "propose_update_fiche"].sort());
  const propose = tools.find((tool) => tool.name === "propose_update_fiche");
  assert.deepEqual(propose.annotations, { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
  assert.match(client.getInstructions(), /approuve dans Fiches/);
  assert.equal((await call(client, "get_fiche", { fiche_id: ficheId })).data.fiche.storageProfiles, undefined);

  const changes = {
    ingredients: [{ from: 1, qty: "2 pc" }, { from: 0 }],
    allergens: ["Lait"],
    foodSafety: { service: "advance", controls: [{ type: "cooling", tempC: "6", time: "2" }], storage: [{ mode: "FRESH", tempMaxC: "3", unit: "days", source: "pending" }] },
  };
  const created = await call(client, "propose_update_fiche", { fiche_id: ficheId, reason: "Compléter l'hygiène", changes });
  assert.equal(created.isError, undefined, JSON.stringify(created.data));
  assert.equal(created.data.status, "pending");
  assert.deepEqual(created.data.issues_after.map((issue) => issue.code), ["storage_duration", "storage_pending"]);
  const listed = await call(client, "list_proposals");
  assert.deepEqual(listed.data.proposals.map((item) => [item.proposal_id, item.status]), [[created.data.proposal_id, "pending"]]);
  assert.deepEqual((await request(baseUrl, `/api/fiches/${ficheId}`, { token: a.token })).payload.allergens, []);

  // Champ interdit : refusé par le schéma. Allergène inconnu : refusé par l'API, avec l'endroit.
  assert.equal((await client.callTool({ name: "propose_update_fiche", arguments: { fiche_id: ficheId, reason: "x", changes: { sellingPriceTtc: 1 } } })).isError, true);
  const unknown = await call(client, "propose_update_fiche", { fiche_id: ficheId, reason: "x", changes: { allergens: ["Tomate"] } });
  assert.equal(unknown.data.details.problems[0].field, "allergens[0]");
  assert.equal((await call(client, "propose_update_fiche", { fiche_id: foreign.ficheId, reason: "x", changes })).data.code, "not_found");

  const approved = await request(baseUrl, `/api/proposals/${created.data.proposal_id}/approve`, { method: "POST", token: a.token, body: {} });
  assert.equal(approved.payload.status, "applied");
  assert.equal((await call(client, "get_proposal", { proposal_id: created.data.proposal_id })).data.status, "applied");
  const after = (await request(baseUrl, `/api/fiches/${ficheId}`, { token: a.token })).payload;
  assert.deepEqual(after.ingredients.map((line) => [line.name, line.qty]), [["Vanille", "2 pc"], ["Crème", "0,5 l"]]);
  assert.equal(after.ingredients[1].supplierProductId, before.ingredients[0].supplierProductId);
  assert.deepEqual(after.storageProfiles, [{ id: "ancien" }]);
});

test("authentication: missing, unknown, revoked tokens and origins are refused; the token never reaches other routes", options, async (t) => {
  const logged = [];
  const logger = { error: (...args) => logged.push(args.join(" ")), log: () => {} };
  const { baseUrl, pool, mcpUrl } = await startStack(t, { logger });
  const owner = await registerTenant(baseUrl, { email: "mcp-auth@example.test", organizationName: "MCP Auth" });

  const initialize = (headers) =>
    fetch(mcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "raw", version: "1" } },
      }),
    });

  const missing = await initialize({});
  assert.equal(missing.status, 401);
  assert.match(missing.headers.get("www-authenticate"), /^Bearer /);
  assert.equal((await initialize({ Authorization: `Bearer ${owner.token}` })).status, 401, "une session de l'app n'est pas un jeton MCP");
  assert.equal((await initialize({ Authorization: `Bearer frm_${"x".repeat(43)}` })).status, 401);

  const created = await personalToken(baseUrl, owner.token);
  assert.equal((await initialize({ Authorization: `Bearer ${created.token}` })).status, 200);
  assert.equal((await initialize({ Authorization: `Bearer ${created.token}`, Origin: "https://evil.example" })).status, 403);
  assert.equal((await fetch(mcpUrl, { headers: { Authorization: `Bearer ${created.token}` } })).status, 405);

  // Révocation : refusée dès la requête suivante, même avec une credential en cache.
  const client = await connect(t, mcpUrl, created.token);
  assert.equal((await call(client, "list_suppliers")).isError, undefined);
  await request(baseUrl, `/api/account/mcp-tokens/${created.tokenInfo.id}`, { method: "DELETE", token: owner.token });
  const afterRevoke = await call(client, "list_suppliers");
  assert.equal(afterRevoke.isError, true);
  assert.equal(afterRevoke.data.code, "unauthorized");
  assert.equal((await initialize({ Authorization: `Bearer ${created.token}` })).status, 401);

  // Le jeton n'apparaît ni dans les journaux du serveur MCP ni dans le registre de Fiches.
  const secretPart = created.token.slice(4);
  assert.ok(logged.every((line) => !line.includes(secretPart)));
  const audit = await pool.query("SELECT details::text AS details FROM audit_log");
  assert.ok(audit.rows.every((row) => !row.details.includes(secretPart)));
});

test("a viewer reads through MCP; requests are limited per token", options, async (t) => {
  const { baseUrl, pool, mcpUrl } = await startStack(t, { ratePerMinute: 5 });
  const owner = await registerTenant(baseUrl, { email: "mcp-rate@example.test", organizationName: "MCP Rate" });
  const viewer = await addMember(pool, { tenantId: owner.tenantId, email: "lecteur@mcp.test", displayName: "Lecteur", role: "viewer" });
  const login = await request(baseUrl, "/api/auth/login", { method: "POST", body: { email: viewer.email, password: viewer.password } });
  const client = await connect(t, mcpUrl, (await personalToken(baseUrl, login.payload.token)).token);

  // initialize + notification initialized = 2 requêtes ; il en reste 3.
  assert.equal((await call(client, "list_fiches")).isError, undefined);
  assert.equal((await call(client, "list_suppliers")).isError, undefined);
  assert.equal((await call(client, "list_products")).isError, undefined);
  await assert.rejects(() => client.callTool({ name: "list_fiches", arguments: {} }), /429|Too many/);
});
