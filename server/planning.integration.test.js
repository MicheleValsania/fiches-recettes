import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { addMember } from "./members.js";
import { registerTenant, request, startIntegrationServer, testDatabaseUrl } from "./integrationHarness.js";

// Produits, impact d'un prix et liste d'achat (server/planning.js), sur une base temporaire.

const fiche = (id, title, ingredients, extra = {}) => ({
  id,
  title,
  portions: 4,
  ingredients,
  steps: [],
  allergens: [],
  equipment: [],
  ...extra,
});

async function seed(baseUrl, token) {
  const post = (path, body, method = "POST") => request(baseUrl, path, { method, token, body });
  const supplier = (await post("/api/suppliers", { name: "Crèmerie" })).payload;
  const creme = (await post(`/api/suppliers/${supplier.id}/products`, { name: "Crème 35 %", unitPrice: 4, unit: "l", supplierCode: "CR" })).payload;
  const sucre = (await post(`/api/suppliers/${supplier.id}/products`, { name: "Sucre", unitPrice: 1, unit: "kg" })).payload;
  const ids = { caramel: crypto.randomUUID(), panna: crypto.randomUUID(), tarte: crypto.randomUUID(), archived: crypto.randomUUID(), other: crypto.randomUUID() };
  // Caramel : 1 kg de rendement, 400 ml de crème (reliée par le nom seulement) et 800 g de sucre.
  await post(
    "/api/fiches",
    fiche(ids.caramel, "Caramel", [
      { name: "Crème 35 %", qty: "400 ml", supplierId: supplier.id },
      { name: "Sucre", qty: "800 g", supplierId: supplier.id, supplierProductId: sucre.id },
    ], { batchYieldQty: 1, batchYieldUnit: "kg" })
  );
  await post(
    "/api/fiches",
    fiche(ids.panna, "Panna cotta", [
      { name: "Crème 35 %", qty: "500 ml", supplierId: supplier.id, supplierProductId: creme.id },
      { name: "Caramel", qty: "100 g", subFicheId: ids.caramel },
    ], { sellingPriceTtc: 8.8 })
  );
  await post("/api/fiches", fiche(ids.tarte, "Tarte caramel", [{ name: "Caramel", qty: "200 g", subFicheId: ids.caramel }]));
  await post("/api/fiches", fiche(ids.archived, "Ancienne panna", [{ name: "Crème 35 %", qty: "1 l", supplierId: supplier.id, supplierProductId: creme.id }]));
  await post(`/api/fiches/${ids.archived}/archive`, { archived: true }, "PATCH");
  await post("/api/fiches", fiche(ids.other, "Sans crème", [{ name: "Sucre", qty: "10 g", supplierId: supplier.id, supplierProductId: sucre.id }]));
  return { supplier, creme, sucre, ids };
}

test("products, price history, price impact and order list for one establishment", { skip: !testDatabaseUrl, timeout: 60_000 }, async (t) => {
  const { baseUrl, pool } = await startIntegrationServer(t);
  const a = await registerTenant(baseUrl, { email: "planning-a@example.test", organizationName: "Planning A" });
  const b = await registerTenant(baseUrl, { email: "planning-b@example.test", organizationName: "Planning B" });
  const { supplier, creme, ids } = await seed(baseUrl, a.token);

  // Produits : un seul appel, filtre normalisé, fournisseur nommé.
  const products = await request(baseUrl, "/api/products?query=creme%2035", { token: a.token });
  assert.deepEqual(
    products.payload.map((product) => [product.name, product.supplierName, product.unitPrice, product.unit]),
    [["Crème 35 %", "Crèmerie", 4, "l"]]
  );
  assert.ok(!(await request(baseUrl, "/api/products", { token: b.token })).payload.some((product) => product.id === creme.id));

  // Historique par produit seul ; autre établissement → not_found.
  await request(baseUrl, `/api/suppliers/${supplier.id}/products/${creme.id}`, {
    method: "PUT",
    token: a.token,
    body: { name: "Crème 35 %", unitPrice: 4.4, unit: "l", supplierCode: "CR" },
  });
  const history = await request(baseUrl, `/api/products/${creme.id}/price-history`, { token: a.token });
  assert.equal(Number(history.payload[0].unitPrice), 4.4);
  const foreign = await request(baseUrl, `/api/products/${creme.id}/price-history`, { token: b.token });
  assert.equal(foreign.response.status, 404);
  assert.equal(foreign.payload.code, "not_found");

  // Impact : crème 4,40 → 5,50 €/l. Directe (panna), par sous-recette (tarte), jamais l'archivée ni « Sans crème ».
  const impact = await request(baseUrl, "/api/costing/impact", { method: "POST", token: a.token, body: { product_id: creme.id, new_unit_price: 5.5 } });
  assert.equal(impact.response.status, 200);
  assert.deepEqual(impact.payload.product.current, { unit_price_ht: 4.4, unit: "l" });
  assert.deepEqual(impact.payload.product.new, { unit_price_ht: 5.5, unit: "l" });
  const byTitle = Object.fromEntries(impact.payload.fiches.map((item) => [item.title, item]));
  assert.deepEqual(Object.keys(byTitle).sort(), ["Caramel", "Panna cotta", "Tarte caramel"]);
  assert.equal(byTitle["Panna cotta"].via, "direct");
  assert.equal(byTitle["Caramel"].via, "direct", "relié par le nom : même résolution que le food cost");
  assert.equal(byTitle["Tarte caramel"].via, "sub_recipe");

  // Avant = le food cost de l'API ; après = +1,10 € × (0,5 l + 0,1 kg de caramel × 0,4 l) / 4 portions.
  const costing = (await request(baseUrl, `/api/fiches/${ids.panna}/costing`, { token: a.token })).payload;
  assert.equal(byTitle["Panna cotta"].before.known_per_portion_ht, Math.round(costing.food_cost.known_per_portion_ht * 10_000) / 10_000);
  assert.equal(byTitle["Panna cotta"].delta_per_portion_ht, Math.round((1.1 * (0.5 + 0.04)) / 4 * 10_000) / 10_000);
  assert.ok(byTitle["Panna cotta"].after.food_cost_pct > byTitle["Panna cotta"].before.food_cost_pct);
  // Rien n'est écrit.
  assert.equal((await request(baseUrl, "/api/products?query=creme", { token: a.token })).payload[0].unitPrice, 4.4);

  assert.equal((await request(baseUrl, "/api/costing/impact", { method: "POST", token: b.token, body: { product_id: creme.id, new_unit_price: 5 } })).response.status, 404);
  for (const body of [{}, { product_id: creme.id }, { product_id: creme.id, new_unit_price: -1 }, { product_id: creme.id, new_unit_price: 5, unit: "box" }]) {
    const invalid = await request(baseUrl, "/api/costing/impact", { method: "POST", token: a.token, body });
    assert.equal(invalid.response.status, 400, JSON.stringify(body));
    assert.equal(invalid.payload.code, "validation_error");
  }

  // Liste d'achat : 8 panna (2 fiches) + 4 tartes (1 fiche).
  const order = await request(baseUrl, "/api/orders/build-list", {
    method: "POST",
    token: a.token,
    body: { lines: [{ fiche_id: ids.panna, portions: 8 }, { fiche_id: ids.tarte, portions: 4 }, { fiche_id: crypto.randomUUID(), portions: 1 }] },
  });
  assert.equal(order.response.status, 200);
  const byProduct = Object.fromEntries(order.payload.lines.map((line) => [line.product_name, line]));
  // Crème : 2 × 0,5 l + caramel (0,2 + 0,2 kg) × 0,4 l = 1,16 l. Sucre : 0,4 kg × 0,8 = 0,32 kg.
  assert.equal(byProduct["Crème 35 %"].qty_net, 1.16);
  assert.equal(byProduct["Crème 35 %"].supplier_code, "CR");
  assert.equal(byProduct["Sucre"].qty_net, 0.32);
  // Share of each planned fiche, so that an ordering tool can show quantities per dish.
  const creamShares = byProduct["Crème 35 %"].fiches;
  assert.ok(creamShares.every((share) => typeof share.qty_net === "number" && typeof share.qty_gross === "number"));
  assert.equal(Math.round(creamShares.reduce((sum, share) => sum + share.qty_net, 0) * 1e6) / 1e6, 1.16);
  assert.equal(order.payload.unresolved[0].root_fiche_id, order.payload.unresolved[0].fiche_id);
  assert.deepEqual(order.payload.unresolved.map((line) => line.reason), ["fiche_not_found"]);
  const noExpand = await request(baseUrl, "/api/orders/build-list", {
    method: "POST",
    token: a.token,
    body: { lines: [{ fiche_id: ids.panna, portions: 4 }], expand_sub_recipes: false },
  });
  assert.deepEqual(noExpand.payload.preparations, [{ fiche_id: ids.caramel, title: "Caramel", qty: 0.1, unit: "kg" }]);
  // Une fiche d'un autre établissement n'est jamais lue.
  const crossOrder = await request(baseUrl, "/api/orders/build-list", { method: "POST", token: b.token, body: { lines: [{ fiche_id: ids.panna, portions: 4 }] } });
  assert.deepEqual(crossOrder.payload.lines, []);
  assert.deepEqual(crossOrder.payload.unresolved.map((line) => line.reason), ["fiche_not_found"]);
  for (const body of [{}, { lines: [] }, { lines: [{ fiche_id: ids.panna, portions: 0 }] }]) {
    assert.equal((await request(baseUrl, "/api/orders/build-list", { method: "POST", token: a.token, body })).payload.code, "validation_error");
  }

  // Un viewer calcule sans écrire.
  const viewer = await addMember(pool, { tenantId: a.tenantId, email: "lecteur@planning.test", displayName: "Lecteur", role: "viewer" });
  const login = await request(baseUrl, "/api/auth/login", { method: "POST", body: { email: viewer.email, password: viewer.password } });
  assert.equal((await request(baseUrl, "/api/costing/impact", { method: "POST", token: login.payload.token, body: { product_id: creme.id, new_unit_price: 5 } })).response.status, 200);
  assert.equal((await request(baseUrl, "/api/orders/build-list", { method: "POST", token: login.payload.token, body: { lines: [{ fiche_id: ids.panna, portions: 4 }] } })).response.status, 200);
});
