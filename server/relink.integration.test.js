import assert from "node:assert/strict";
import test from "node:test";

import { relinkFicheProducts } from "./relink.js";
import { registerTenant, request, startIntegrationServer, testDatabaseUrl } from "./integrationHarness.js";

const options = { skip: !testDatabaseUrl, timeout: 30_000 };

const fiche = (id, title, ingredients) => ({
  id,
  title,
  portions: 1,
  ingredients,
  steps: [],
  allergens: [],
  equipment: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

test("relinks only unambiguous ingredients, and only with --apply", options, async (t) => {
  const { baseUrl, pool } = await startIntegrationServer(t);
  const { token, tenantId } = await registerTenant(baseUrl, { email: "relier@exemple.test", organizationName: "Relier" });
  const call = (path, method = "GET", body) => request(baseUrl, path, { method, token, body });
  const primeur = (await call("/api/suppliers", "POST", { name: "Primeur" })).payload;
  const cream = (await call(`/api/suppliers/${primeur.id}/products`, "POST", { name: "Crème liquide 35 %", unitPrice: 4.9, unit: "l" })).payload;
  const butter = (await call(`/api/suppliers/${primeur.id}/products`, "POST", { name: "Beurre doux", unitPrice: 9.5, unit: "kg" })).payload;

  const id = "77777777-7777-4777-8777-777777777777";
  await call("/api/fiches", "POST", fiche(id, "Crème test", [
    { name: "crème liquide 35 %", qty: "0,5 l", supplier: "Primeur", supplierId: primeur.id }, // id du fournisseur
    { name: "Beurre doux", qty: "50 g", supplier: "primeur" }, // seulement le nom du fournisseur
    { name: "Beurre doux", qty: "10 g", supplier: "Primeur", supplierId: primeur.id, supplierProductId: butter.id }, // déjà relié
    { name: "Sel", qty: "2 g" }, // libre
    { name: "Farine", qty: "100 g", supplier: "Primeur" }, // produit absent du catalogue
    { name: "Lait", qty: "1 l", supplier: "Inconnu" },
  ]));

  // Un autre établissement, avec un fournisseur du même nom : jamais touché.
  const other = await registerTenant(baseUrl, { email: "autre@exemple.test", organizationName: "Autre" });
  const otherCall = (path, method = "GET", body) => request(baseUrl, path, { method, token: other.token, body });
  await otherCall("/api/suppliers", "POST", { name: "Primeur" });
  await otherCall("/api/fiches", "POST", fiche("88888888-8888-4888-8888-888888888888", "Autre fiche", [
    { name: "Crème liquide 35 %", qty: "1 l", supplier: "Primeur" },
  ]));

  const preview = await relinkFicheProducts(pool, { tenantId });
  assert.equal(preview.linked.length, 2);
  assert.deepEqual(preview.unmatched.map((u) => [u.ingredient, u.reason]), [
    ["Farine", "produit introuvable"],
    ["Lait", "fournisseur introuvable"],
  ]);
  const untouched = (await call(`/api/fiches/${id}`)).payload;
  assert.equal(untouched.ingredients[0].supplierProductId, undefined); // l'aperçu ne modifie rien

  const applied = await relinkFicheProducts(pool, { tenantId, apply: true });
  assert.equal(applied.fichesUpdated, 1);
  const saved = (await call(`/api/fiches/${id}`)).payload;
  assert.deepEqual(
    saved.ingredients.map((i) => [i.name, i.supplierId ?? null, i.supplierProductId ?? null]),
    [
      ["crème liquide 35 %", primeur.id, cream.id],
      ["Beurre doux", primeur.id, butter.id],
      ["Beurre doux", primeur.id, butter.id],
      ["Sel", null, null],
      ["Farine", null, null],
      ["Lait", null, null],
    ]
  );
  assert.equal(saved.ingredients[1].supplier, "Primeur");

  // Une seconde passe ne trouve plus rien à faire.
  assert.equal((await relinkFicheProducts(pool, { tenantId, apply: true })).linked.length, 0);
  const otherFiche = (await otherCall("/api/fiches/88888888-8888-4888-8888-888888888888")).payload;
  assert.equal(otherFiche.ingredients[0].supplierProductId, undefined);
});

test("names that differ only by punctuation are matched like in the app, twins are reported as ambiguous", options, async (t) => {
  const { baseUrl, pool } = await startIntegrationServer(t);
  const { token, tenantId } = await registerTenant(baseUrl, { email: "ponctuation@exemple.test", organizationName: "Ponctuation" });
  const call = (path, method = "GET", body) => request(baseUrl, path, { method, token, body });
  const crèmerie = (await call("/api/suppliers", "POST", { name: "Crèmerie & Fils" })).payload;
  const cream = (await call(`/api/suppliers/${crèmerie.id}/products`, "POST", { name: "Crème 35 %", unitPrice: 5, unit: "l" })).payload;
  const primeur = (await call("/api/suppliers", "POST", { name: "Primeur" })).payload;
  await call(`/api/suppliers/${primeur.id}/products`, "POST", { name: "Citron, jaune", unitPrice: 3, unit: "kg" });
  await call(`/api/suppliers/${primeur.id}/products`, "POST", { name: "citron jaune", unitPrice: 3.2, unit: "kg" });

  await call("/api/fiches", "POST", fiche("99999999-9999-4999-8999-999999999991", "Ponctuation", [
    { name: "Crème 35%", qty: "0,2 l", supplier: "crèmerie fils" }, // fournisseur et produit écrits autrement
    { name: "Citron jaune", qty: "1 kg", supplier: "Primeur" }, // deux produits identiques une fois normalisés
  ]));

  const result = await relinkFicheProducts(pool, { tenantId, apply: true });
  assert.deepEqual(result.linked.map((l) => [l.ingredient, l.product]), [["Crème 35%", "Crème 35 %"]]);
  assert.deepEqual(result.unmatched.map((u) => [u.ingredient, u.reason]), [["Citron jaune", "produit ambigu"]]);
  const saved = (await call("/api/fiches/99999999-9999-4999-8999-999999999991")).payload;
  assert.equal(saved.ingredients[0].supplierProductId, cream.id);
  assert.equal(saved.ingredients[1].supplierProductId, undefined); // jamais choisi au hasard
});
