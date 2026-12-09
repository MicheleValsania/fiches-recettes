import assert from "node:assert/strict";
import test from "node:test";

import { EXAMPLE_SUPPLIER } from "./exampleData.js";
import { loginLegacy, registerTenant, request, startIntegrationServer, testDatabaseUrl } from "./integrationHarness.js";

test(
  "a new organisation starts with an example supplier, its products and a linked fiche",
  { skip: !testDatabaseUrl, timeout: 30_000 },
  async (t) => {
    const { baseUrl } = await startIntegrationServer(t);
    const { token } = await registerTenant(baseUrl, { email: "pilote@exemple.test", organizationName: "Pilote" });

    const suppliers = (await request(baseUrl, "/api/suppliers", { token })).payload;
    const supplier = suppliers.find((item) => item.name === EXAMPLE_SUPPLIER);
    assert.ok(supplier);
    const products = (await request(baseUrl, `/api/suppliers/${supplier.id}/products`, { token })).payload;
    assert.equal(products.length, 4);
    const creme = products.find((item) => item.name.startsWith("Crème"));
    assert.equal(Number(creme.unitPrice), 4.9);
    assert.equal(creme.unit, "l");

    const history = await request(baseUrl, `/api/suppliers/${supplier.id}/products/${creme.id}/price-history`, { token });
    assert.equal(history.response.status, 200);

    const list = (await request(baseUrl, "/api/fiches", { token })).payload;
    assert.equal(list.length, 1);
    assert.equal(list[0].category, "Base dessert");
    const fiche = (await request(baseUrl, `/api/fiches/${list[0].id}`, { token })).payload;
    const ids = new Set(products.map((item) => item.id));
    assert.ok(fiche.ingredients.every((ingredient) => ids.has(ingredient.supplierProductId)));
    assert.ok(fiche.ingredients.every((ingredient) => ingredient.supplierId === supplier.id));

    // L'organisation du camping n'est pas concernée.
    const legacy = await loginLegacy(baseUrl);
    const legacySuppliers = (await request(baseUrl, "/api/suppliers", { token: legacy })).payload;
    assert.ok(!legacySuppliers.some((item) => item.name === EXAMPLE_SUPPLIER));
  }
);

test(
  "first-steps progress keeps the current step ids only",
  { skip: !testDatabaseUrl, timeout: 30_000 },
  async (t) => {
    const { baseUrl } = await startIntegrationServer(t);
    const { token } = await registerTenant(baseUrl, { email: "etapes@exemple.test", organizationName: "Étapes" });
    const saved = await request(baseUrl, "/api/onboarding", {
      method: "PUT",
      token,
      body: { completedSteps: ["example", "link", "create", "guide"], tourSeen: true },
    });
    assert.equal(saved.response.status, 200);
    const read = (await request(baseUrl, "/api/onboarding", { token })).payload;
    assert.deepEqual([...read.completedSteps].sort(), ["example", "guide", "link"]);
  }
);
