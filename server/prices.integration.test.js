import assert from "node:assert/strict";
import crypto from "node:crypto";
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
  "price history and CookOps price updates stay inside the service tenant",
  { skip: !testDatabaseUrl, timeout: 30_000 },
  async (t) => {
    const { baseUrl } = await startIntegrationServer(t, { env: { PRICE_CHANGE_ALERT_PCT: "15" } });
    const tokenA = await loginLegacy(baseUrl);
    const { token: tokenB } = await registerTenant(baseUrl, {
      email: "owner-prices-b@example.test",
      organizationName: "Prices B",
    });

    const supplier = (
      await request(baseUrl, "/api/suppliers", { method: "POST", token: tokenA, body: { name: "Metro" } })
    ).payload;
    const productPath = `/api/suppliers/${supplier.id}/products`;
    const butter = (
      await request(baseUrl, productPath, {
        method: "POST",
        token: tokenA,
        body: { name: "Beurre", supplierCode: "B01", unitPrice: 10, unit: "kg" },
      })
    ).payload;
    const cream = (
      await request(baseUrl, productPath, {
        method: "POST",
        token: tokenA,
        body: { name: "Creme 35%", supplierCode: "C35", unitPrice: 4, unit: "l", priceSource: "csv" },
      })
    ).payload;

    // Manual change is recorded, an identical save is not.
    await request(baseUrl, `${productPath}/${butter.id}`, {
      method: "PUT",
      token: tokenA,
      body: { supplierCode: "B01", unitPrice: 11, unit: "kg" },
    });
    await request(baseUrl, `${productPath}/${butter.id}`, {
      method: "PUT",
      token: tokenA,
      body: { supplierCode: "B01", unitPrice: 11, unit: "kg" },
    });
    const manualHistory = await request(baseUrl, `${productPath}/${butter.id}/price-history`, { token: tokenA });
    assert.equal(manualHistory.response.status, 200);
    assert.deepEqual(
      manualHistory.payload.map((row) => [row.source, Number(row.unitPrice)]),
      [
        ["manual", 11],
        ["manual", 10],
      ]
    );
    const creamHistory = await request(baseUrl, `${productPath}/${cream.id}/price-history`, { token: tokenA });
    assert.equal(creamHistory.payload[0].source, "csv");

    const ficheId = crypto.randomUUID();
    await request(baseUrl, "/api/fiches", {
      method: "POST",
      token: tokenA,
      body: {
        id: ficheId,
        title: "Beurre blanc",
        portions: 4,
        ingredients: [{ name: "Beurre", qty: "200 g", supplierId: supplier.id, supplierProductId: butter.id }],
        steps: [],
        allergens: [],
        equipment: [],
      },
    });

    // Users cannot push service prices.
    const forbidden = await request(baseUrl, "/api/integration/supplier-prices", {
      method: "POST",
      token: tokenA,
      body: { updates: [{ ref: "x", unit_price: 1, unit: "kg" }] },
    });
    assert.equal(forbidden.response.status, 403);

    const push = await request(baseUrl, "/api/integration/supplier-prices", {
      method: "POST",
      serviceToken: INTEGRATION_SERVICE_TOKEN,
      body: {
        updates: [
          {
            ref: "invoice-1:line-1",
            supplier_name: " metro ",
            supplier_code: "b 01",
            unit_price: 13,
            unit: "kg",
            effective_date: "2026-12-01",
            document_ref: "FAC-001",
          },
          {
            ref: "invoice-1:line-2",
            fiches_product_id: cream.id,
            unit_price: 21,
            unit: "pc",
            pack_qty: 5,
            pack_unit: "l",
            effective_date: "2026-12-01",
          },
          { ref: "invoice-1:line-3", supplier_name: "Metro", supplier_code: "ZZZ", unit_price: 1, unit: "kg" },
          { ref: "invoice-1:line-4", fiches_product_id: butter.id, unit_price: 2, unit: "l" },
          { ref: "invoice-1:line-5", unit_price: -1, unit: "kg" },
        ],
      },
    });
    assert.equal(push.response.status, 200);
    const byRef = Object.fromEntries(push.payload.results.map((row) => [row.ref, row]));
    assert.equal(byRef["invoice-1:line-1"].status, "updated");
    assert.equal(byRef["invoice-1:line-1"].change_pct, 18.18);
    assert.equal(byRef["invoice-1:line-1"].flagged, true);
    assert.equal(byRef["invoice-1:line-2"].status, "updated");
    assert.equal(byRef["invoice-1:line-2"].unit_price, 4.2);
    assert.equal(byRef["invoice-1:line-2"].flagged, false);
    assert.equal(byRef["invoice-1:line-3"].status, "not_found");
    assert.equal(byRef["invoice-1:line-4"].status, "unit_mismatch");
    assert.equal(byRef["invoice-1:line-5"].status, "invalid");

    const replay = await request(baseUrl, "/api/integration/supplier-prices", {
      method: "POST",
      serviceToken: INTEGRATION_SERVICE_TOKEN,
      body: {
        updates: [
          { ref: "invoice-1:line-1", fiches_product_id: butter.id, unit_price: 99, unit: "kg" },
          {
            ref: "invoice-0:line-1",
            fiches_product_id: butter.id,
            unit_price: 9,
            unit: "kg",
            effective_date: "2026-11-01",
          },
        ],
      },
    });
    assert.deepEqual(
      replay.payload.results.map((row) => row.status),
      ["duplicate", "stale"]
    );

    const products = (await request(baseUrl, productPath, { token: tokenA })).payload;
    const prices = Object.fromEntries(products.map((row) => [row.name, Number(row.unitPrice)]));
    assert.equal(prices.Beurre, 13);
    assert.equal(prices["Creme 35%"], 4.2);

    const pending = await request(baseUrl, "/api/price-changes", { token: tokenA });
    assert.equal(pending.payload.length, 1);
    assert.equal(pending.payload[0].productName, "Beurre");
    assert.equal(pending.payload[0].affectedFiches, 1);
    assert.equal(pending.payload[0].documentRef, "FAC-001");

    assert.deepEqual((await request(baseUrl, "/api/price-changes", { token: tokenB })).payload, []);
    assert.equal(
      (
        await request(baseUrl, `/api/price-changes/${pending.payload[0].id}/acknowledge`, {
          method: "POST",
          token: tokenB,
        })
      ).response.status,
      404
    );

    const acknowledged = await request(baseUrl, `/api/price-changes/${pending.payload[0].id}/acknowledge`, {
      method: "POST",
      token: tokenA,
    });
    assert.equal(acknowledged.response.status, 200);
    assert.deepEqual((await request(baseUrl, "/api/price-changes", { token: tokenA })).payload, []);
    const all = await request(baseUrl, "/api/price-changes?pending=false", { token: tokenA });
    assert.equal(all.payload.length, 2);
  }
);

test(
  "CookOps prices find a supplier written with different punctuation, as the app would",
  { skip: !testDatabaseUrl, timeout: 30_000 },
  async (t) => {
    const { baseUrl } = await startIntegrationServer(t);
    const token = await loginLegacy(baseUrl);
    const supplier = (await request(baseUrl, "/api/suppliers", { method: "POST", token, body: { name: "Metro Cash & Carry" } })).payload;
    await request(baseUrl, `/api/suppliers/${supplier.id}/products`, {
      method: "POST",
      token,
      body: { name: "Beurre", supplierCode: "B01", unitPrice: 10, unit: "kg" },
    });

    const push = await request(baseUrl, "/api/integration/supplier-prices", {
      method: "POST",
      serviceToken: INTEGRATION_SERVICE_TOKEN,
      body: { updates: [{ ref: "ponctuation-1", supplier_name: "metro cash carry", supplier_code: "b01", unit_price: 11, unit: "kg" }] },
    });
    assert.equal(push.response.status, 200);
    assert.equal(push.payload.results[0].status, "updated");
    const products = (await request(baseUrl, `/api/suppliers/${supplier.id}/products`, { token })).payload;
    assert.equal(Number(products[0].unitPrice), 11);
  }
);
