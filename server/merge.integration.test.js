import assert from "node:assert/strict";
import test from "node:test";

import { addMember } from "./members.js";
import { registerTenant, request, startIntegrationServer, testDatabaseUrl } from "./integrationHarness.js";

const options = { skip: !testDatabaseUrl, timeout: 30_000 };

async function setup(t) {
  const { baseUrl, pool } = await startIntegrationServer(t);
  const { token, tenantId } = await registerTenant(baseUrl, { email: "fusion@exemple.test", organizationName: "Fusion" });
  const call = (path, method = "GET", body) => request(baseUrl, path, { method, token, body });
  const supplier = async (name) => (await call("/api/suppliers", "POST", { name })).payload;
  const product = async (supplierId, body) => (await call(`/api/suppliers/${supplierId}/products`, "POST", body)).payload;
  return { baseUrl, pool, token, tenantId, call, supplier, product };
}

function fiche(id, ingredients) {
  return {
    id,
    title: "Fiche fusion",
    portions: 1,
    ingredients,
    steps: [],
    allergens: [],
    equipment: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

test("merging suppliers moves products, merges twins and updates fiches", options, async (t) => {
  const { call, supplier, product } = await setup(t);
  const kept = await supplier("AEM srl");
  const duplicate = await supplier("AEM");
  const keptCream = await product(kept.id, { name: "Crème 35 %", unitPrice: 4.9, unit: "l" });
  const twinCream = await product(duplicate.id, { name: "crème 35 %", supplierCode: "C-35", unitPrice: 5.1, unit: "l" });
  const butter = await product(duplicate.id, { name: "Beurre doux", unitPrice: 9.5, unit: "kg" });

  const id = "55555555-5555-4555-8555-555555555555";
  await call("/api/fiches", "POST", fiche(id, [
    { name: "crème 35 %", qty: "200 ml", supplier: "AEM", supplierId: duplicate.id, supplierProductId: twinCream.id },
    { name: "Beurre doux", qty: "50 g", supplier: "AEM", supplierId: duplicate.id, supplierProductId: butter.id },
    { name: "Sel", qty: "2 g", supplier: "Autre" },
  ]));

  const merged = await call(`/api/suppliers/${duplicate.id}/merge`, "POST", { into: kept.id });
  assert.equal(merged.response.status, 200);
  assert.deepEqual([merged.payload.productsMoved, merged.payload.productsMerged, merged.payload.fichesUpdated], [1, 1, 1]);

  const suppliers = (await call("/api/suppliers")).payload.map((s) => s.name);
  assert.ok(!suppliers.includes("AEM"));
  const products = (await call(`/api/suppliers/${kept.id}/products`)).payload;
  assert.deepEqual(products.map((p) => p.name).sort(), ["Beurre doux", "Crème 35 %"]);
  const cream = products.find((p) => p.id === keptCream.id);
  assert.equal(Number(cream.unitPrice), 4.9); // le prix du produit conservé reste
  assert.equal(cream.supplierCode, "C-35"); // le code manquant est repris du doublon

  const saved = (await call(`/api/fiches/${id}`)).payload;
  assert.deepEqual(
    saved.ingredients.map((i) => [i.name, i.supplier, i.supplierId ?? null, i.supplierProductId ?? null]),
    [
      ["Crème 35 %", "AEM srl", kept.id, keptCream.id],
      ["Beurre doux", "AEM srl", kept.id, butter.id],
      ["Sel", "Autre", null, null],
    ]
  );
});

test("merging two products of a supplier keeps the price history", options, async (t) => {
  const { call, supplier, product } = await setup(t);
  const metro = await supplier("Metro");
  const kept = await product(metro.id, { name: "Mascarpone 500 g", unitPrice: 6.4, unit: "kg" });
  const duplicate = await product(metro.id, { name: "Mascarpone pot 500g", unitPrice: 6.2, unit: "kg" });
  const id = "66666666-6666-4666-8666-666666666666";
  // Fiche ancienne : reliée seulement par les noms.
  await call("/api/fiches", "POST", fiche(id, [{ name: "Mascarpone pot 500g", qty: "250 g", supplier: "metro" }]));

  const merged = await call(`/api/suppliers/${metro.id}/products/${duplicate.id}/merge`, "POST", { into: kept.id });
  assert.equal(merged.payload.fichesUpdated, 1);
  assert.ok(merged.payload.historyMoved >= 1);
  const history = (await call(`/api/suppliers/${metro.id}/products/${kept.id}/price-history`)).payload;
  assert.ok(JSON.stringify(history).includes("6.2"));
  const ingredient = (await call(`/api/fiches/${id}`)).payload.ingredients[0];
  assert.deepEqual([ingredient.name, ingredient.supplierProductId], ["Mascarpone 500 g", kept.id]);

  assert.equal((await call(`/api/suppliers/${metro.id}/products/${kept.id}/merge`, "POST", { into: kept.id })).response.status, 400);
});

test("only owners and admins can merge", options, async (t) => {
  const { baseUrl, pool, tenantId, supplier } = await setup(t);
  const a = await supplier("Pomona");
  const b = await supplier("Pomona SAS");
  const editor = await addMember(pool, { tenantId, email: "commis@fusion.test", displayName: "Commis", role: "editor" });
  const login = await request(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { email: "commis@fusion.test", password: editor.password },
  });
  const refused = await request(baseUrl, `/api/suppliers/${b.id}/merge`, {
    method: "POST",
    token: login.payload.token,
    body: { into: a.id },
  });
  assert.equal(refused.response.status, 403);
});
