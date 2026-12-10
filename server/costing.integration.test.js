import assert from "node:assert/strict";
import test from "node:test";

import { registerTenant, request, startIntegrationServer, testDatabaseUrl } from "./integrationHarness.js";

const options = { skip: !testDatabaseUrl, timeout: 60_000 };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);

async function setup(t, organizationName = "Costing") {
  const { baseUrl, pool } = await startIntegrationServer(t);
  const owner = await registerTenant(baseUrl, { email: `${organizationName.toLowerCase()}@costing.test`, organizationName });
  const call = (path, method = "GET", body, token = owner.token) => request(baseUrl, path, { method, token, body });
  return { baseUrl, pool, owner, call };
}

const fiche = (id, title, ingredients, extra = {}) => ({
  id,
  title,
  portions: 4,
  ingredients,
  steps: [],
  allergens: [],
  equipment: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...extra,
});

test("the example fiche is fully costed, with the figures of the example catalogue", options, async (t) => {
  const { call } = await setup(t);
  const list = (await call("/api/fiches")).payload;
  const example = list.find((item) => item.title === "Crème mascarpone (exemple)");
  const costing = (await call(`/api/fiches/${example.id}/costing`)).payload;

  // 250 g × 6,40 €/kg + 200 ml × 4,90 €/l + 3 × 0,33 € + 60 g × 1,30 €/kg = 3,648 €, pour 6 portions.
  assert.equal(costing.ok, true);
  close(costing.food_cost.known_total_ht, 3.648);
  close(costing.food_cost.known_per_portion_ht, 3.648 / 6);
  assert.equal(costing.food_cost.complete, true);
  assert.deepEqual(costing.food_cost.incomplete, []);
  assert.equal(costing.food_cost.currency, "EUR");
  assert.equal(costing.lines.length, 4);
  close(costing.lines.reduce((sum, line) => sum + line.cost_ht, 0), costing.food_cost.known_total_ht);
});

test("incomplete costs give no definitive percentage; not-costed lines are listed apart", options, async (t) => {
  const { call } = await setup(t);
  const supplier = (await call("/api/suppliers", "POST", { name: "Primeur" })).payload;
  const butter = (await call(`/api/suppliers/${supplier.id}/products`, "POST", { name: "Beurre doux", unitPrice: 10, unit: "kg" })).payload;
  const id = "c0c0c0c0-0000-4000-8000-000000000001";
  await call(
    "/api/fiches",
    "POST",
    fiche(
      id,
      "Pâte sablée",
      [
        { name: "Beurre doux", qty: "200 g", supplier: "Primeur", supplierId: supplier.id, supplierProductId: butter.id },
        { name: "Tuorlo", qty: "2 pc", supplier: "Primeur" },
        { name: "Eau", qty: "50 ml", notCosted: true },
        { name: "Farine", qty: "300 g" },
      ],
      { sellingPriceTtc: 5.5, vatRatePct: 10 }
    )
  );

  const costing = (await call(`/api/fiches/${id}/costing`)).payload;
  close(costing.food_cost.known_total_ht, 2);
  close(costing.food_cost.known_per_portion_ht, 0.5);
  assert.equal(costing.food_cost.complete, false);
  assert.deepEqual(costing.food_cost.incomplete, [
    { name: "Tuorlo", reason: "no_product" },
    { name: "Farine", reason: "no_supplier" },
  ]);
  assert.deepEqual(costing.food_cost.not_costed, [{ name: "Eau" }]);
  // Prix HT 5,00 € : 0,50 € connus = au moins 10 %.
  close(costing.selling.selling_price_ht, 5);
  assert.equal(costing.margin.food_cost_pct, null);
  close(costing.margin.minimum_food_cost_pct, 10);
  assert.equal(costing.margin.gross_margin_ht, null);
  assert.equal(costing.margin.multiplier, null);
});

test("complete costs give margin figures; a partly costed sub-recipe makes the fiche incomplete", options, async (t) => {
  const { call } = await setup(t);
  const supplier = (await call("/api/suppliers", "POST", { name: "Épicerie" })).payload;
  const sugar = (await call(`/api/suppliers/${supplier.id}/products`, "POST", { name: "Sucre", unitPrice: 2, unit: "kg" })).payload;
  const sub = "c0c0c0c0-0000-4000-8000-000000000002";
  const parent = "c0c0c0c0-0000-4000-8000-000000000003";
  const sugarLine = { name: "Sucre", qty: "500 g", supplier: "Épicerie", supplierId: supplier.id, supplierProductId: sugar.id };
  // Sirop : 1 € de sucre pour 1 l ; la vanille n'a pas de prix.
  await call("/api/fiches", "POST", fiche(sub, "Sirop", [sugarLine, { name: "Vanille", qty: "1 pc" }], { batchYieldQty: 1, batchYieldUnit: "l" }));
  await call(
    "/api/fiches",
    "POST",
    fiche(parent, "Granité", [{ name: "Sirop", qty: "200 ml", subFicheId: sub }, sugarLine], { sellingPriceTtc: 11, vatRatePct: 10 })
  );

  const partial = (await call(`/api/fiches/${parent}/costing`)).payload;
  close(partial.food_cost.known_total_ht, 0.2 + 1);
  assert.equal(partial.food_cost.complete, false);
  assert.deepEqual(partial.food_cost.incomplete, [{ name: "Sirop", reason: "sub_recipe", missing: ["Vanille"] }]);
  assert.equal(partial.margin.food_cost_pct, null);

  // La vanille devient « non chiffrée » : sous-recette complète, marges données.
  await call(
    "/api/fiches",
    "POST",
    fiche(sub, "Sirop", [sugarLine, { name: "Vanille", qty: "1 pc", notCosted: true }], {
      batchYieldQty: 1,
      batchYieldUnit: "l",
      updatedAt: "2026-01-02T00:00:00.000Z",
    })
  );
  const done = (await call(`/api/fiches/${parent}/costing`)).payload;
  assert.equal(done.food_cost.complete, true);
  close(done.food_cost.known_per_portion_ht, 1.2 / 4);
  close(done.margin.food_cost_pct, (0.3 / 10) * 100);
  close(done.margin.gross_margin_ht, 10 - 0.3);
  close(done.margin.multiplier, 10 / 0.3);
  // Coût unitaire de la sous-recette elle-même (par litre).
  const syrup = (await call(`/api/fiches/${sub}/costing`)).payload;
  assert.deepEqual(syrup.food_cost.unit_cost, { unit_price_ht: 1, unit: "l" });
});

test("a draft is costed without being saved, also for a read-only member", options, async (t) => {
  const { baseUrl, call } = await setup(t);
  const supplier = (await call("/api/suppliers", "POST", { name: "Crèmerie" })).payload;
  await call(`/api/suppliers/${supplier.id}/products`, "POST", { name: "Crème 35 %", unitPrice: 5, unit: "l" });
  const draft = { title: "Essai", portions: 2, ingredients: [{ name: "Crème 35 %", qty: "100 ml", supplier: "Crèmerie" }] };

  const preview = (await call("/api/costing/preview", "POST", draft)).payload;
  close(preview.food_cost.known_total_ht, 0.5);
  assert.equal(preview.food_cost.complete, true);
  assert.equal((await call("/api/fiches")).payload.filter((item) => item.title === "Essai").length, 0);

  const invalid = await call("/api/costing/preview", "POST", { title: "Sans lignes" });
  assert.equal(invalid.response.status, 400);
  assert.equal(invalid.payload.code, "validation_error");

  const invite = await call("/api/members/invites", "POST", { email: "lecteur@costing.test", role: "viewer" });
  const viewer = await request(baseUrl, `/api/invites/${invite.payload.token}/accept`, {
    method: "POST",
    body: { displayName: "Lecteur", password: "mot-de-passe-lecteur" },
  });
  const asViewer = await call("/api/costing/preview", "POST", draft, viewer.payload.token);
  assert.equal(asViewer.response.status, 200);
});

test("another tenant's fiche is not found, and its prices are never used", options, async (t) => {
  const { baseUrl, call } = await setup(t, "Premier");
  const other = await registerTenant(baseUrl, { email: "second@costing.test", organizationName: "Second" });
  const otherFiche = (await request(baseUrl, "/api/fiches", { token: other.token })).payload[0];

  const foreign = await call(`/api/fiches/${otherFiche.id}/costing`);
  assert.equal(foreign.response.status, 404);
  assert.equal(foreign.payload.code, "not_found");

  // Même nom de fournisseur et de produit chez l'autre établissement : rien ne remonte.
  const theirs = (await request(baseUrl, "/api/suppliers", { method: "POST", token: other.token, body: { name: "Commun" } })).payload;
  await request(baseUrl, `/api/suppliers/${theirs.id}/products`, {
    method: "POST",
    token: other.token,
    body: { name: "Sel", unitPrice: 1, unit: "kg" },
  });
  const draft = { portions: 1, ingredients: [{ name: "Sel", qty: "1 kg", supplier: "Commun" }] };
  const preview = (await call("/api/costing/preview", "POST", draft)).payload;
  assert.equal(preview.food_cost.known_total_ht, null);
  assert.deepEqual(preview.food_cost.incomplete, [{ name: "Sel", reason: "no_product" }]);
});
