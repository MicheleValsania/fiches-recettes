import assert from "node:assert/strict";
import test from "node:test";

import {
  INTEGRATION_SERVICE_TOKEN,
  loginLegacy,
  registerTenant,
  request,
  startIntegrationServer,
  testDatabaseUrl,
} from "./integrationHarness.js";

test(
  "service catalog and supplier code writes stay in the service tenant and never overwrite codes",
  { skip: !testDatabaseUrl, timeout: 30_000 },
  async (t) => {
    const { baseUrl } = await startIntegrationServer(t);
    const tokenA = await loginLegacy(baseUrl);
    const { token: tokenB } = await registerTenant(baseUrl, {
      email: "owner-codes-b@example.test",
      organizationName: "Codes B",
    });

    const supplier = (
      await request(baseUrl, "/api/suppliers", { method: "POST", token: tokenA, body: { name: "Metro" } })
    ).payload;
    const productPath = `/api/suppliers/${supplier.id}/products`;
    const create = async (body) =>
      (await request(baseUrl, productPath, { method: "POST", token: tokenA, body })).payload;
    const butter = await create({ name: "Beurre doux 82% plaque 1kg", unitPrice: 10, unit: "kg" });
    const cream = await create({ name: "Creme 35% 5L", supplierCode: "C35", unitPrice: 4, unit: "l" });
    const flour = await create({ name: "Farine T55 25kg", unitPrice: 0.9, unit: "kg" });

    const supplierB = (
      await request(baseUrl, "/api/suppliers", { method: "POST", token: tokenB, body: { name: "Private B" } })
    ).payload;
    await request(baseUrl, `/api/suppliers/${supplierB.id}/products`, {
      method: "POST",
      token: tokenB,
      body: { name: "Secret product" },
    });

    assert.equal((await request(baseUrl, "/api/integration/catalog", { token: tokenA })).response.status, 403);

    const catalog = await request(baseUrl, "/api/integration/catalog", { serviceToken: INTEGRATION_SERVICE_TOKEN });
    assert.equal(catalog.response.status, 200);
    assert.deepEqual(
      catalog.payload.suppliers.map((row) => row.name),
      ["Metro"]
    );
    const products = Object.fromEntries(catalog.payload.suppliers[0].products.map((row) => [row.name, row]));
    assert.equal(products["Creme 35% 5L"].supplier_code, "C35");
    assert.equal(products["Beurre doux 82% plaque 1kg"].supplier_code, null);
    assert.equal(products["Beurre doux 82% plaque 1kg"].unit_price, 10);

    const write = await request(baseUrl, "/api/integration/supplier-product-codes", {
      method: "POST",
      serviceToken: INTEGRATION_SERVICE_TOKEN,
      body: {
        updates: [
          { fiches_product_id: butter.id, supplier_code: "B01" },
          { fiches_product_id: cream.id, supplier_code: "c 35" },
          { fiches_product_id: cream.id, supplier_code: "OTHER" },
          { fiches_product_id: flour.id, supplier_code: "C35" },
          { fiches_product_id: "missing", supplier_code: "X" },
          { fiches_product_id: flour.id, supplier_code: "" },
        ],
      },
    });
    assert.equal(write.response.status, 200);
    assert.deepEqual(
      write.payload.results.map((row) => row.status),
      ["updated", "unchanged", "already_coded", "conflict", "not_found", "invalid"]
    );
    assert.equal(write.payload.results[3].conflicting_product_name, "Creme 35% 5L");

    const after = (await request(baseUrl, productPath, { token: tokenA })).payload;
    const codes = Object.fromEntries(after.map((row) => [row.name, row.supplierCode]));
    assert.equal(codes["Beurre doux 82% plaque 1kg"], "B01");
    assert.equal(codes["Creme 35% 5L"], "C35");
    assert.equal(codes["Farine T55 25kg"], null);

    // Once coded, CookOps price updates match by supplier + code.
    const push = await request(baseUrl, "/api/integration/supplier-prices", {
      method: "POST",
      serviceToken: INTEGRATION_SERVICE_TOKEN,
      body: { updates: [{ ref: "r1", supplier_name: "METRO", supplier_code: "b01", unit_price: 11, unit: "kg" }] },
    });
    assert.equal(push.payload.results[0].status, "updated");
  }
);
