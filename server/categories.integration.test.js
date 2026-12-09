import assert from "node:assert/strict";
import test from "node:test";

import { ensureCategorySchema } from "./categories.js";
import { addMember } from "./members.js";
import { loginLegacy, registerTenant, request, startIntegrationServer, testDatabaseUrl } from "./integrationHarness.js";

const CAMPSITE = "00000000-0000-4000-8000-000000000001";
const options = { skip: !testDatabaseUrl, timeout: 30_000 };

function fiche(id, extra) {
  return {
    id,
    title: `Fiche ${id.slice(0, 4)}`,
    portions: 1,
    ingredients: [],
    steps: [],
    allergens: [],
    equipment: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...extra,
  };
}

test("campsite migration: accents fixed, groups in French, fiches still in their category", options, async (t) => {
  const { baseUrl, pool } = await startIntegrationServer(t);
  const token = await loginLegacy(baseUrl);
  // État d'avant : noms sans accents, fiches reliées par le nom (ou parfois par l'id).
  await pool.query("UPDATE categories SET display_name = 'Entree' WHERE tenant_id = $1 AND id = 'entree'", [CAMPSITE]);
  const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"];
  for (const [id, category] of [[ids[0], "Entree"], [ids[1], "plat_poisson"], [ids[2], "pizza"]]) {
    await request(baseUrl, "/api/fiches", { method: "POST", token, body: fiche(id, { category }) });
  }
  const client = await pool.connect();
  try {
    await ensureCategorySchema(client);
    await ensureCategorySchema(client); // relancée au démarrage suivant : sans effet
  } finally {
    client.release();
  }

  const read = async (id) => (await request(baseUrl, `/api/fiches/${id}`, { token })).payload;
  assert.deepEqual([await read(ids[0])].map((f) => [f.categoryId, f.category]), [["entree", "Entrée"]]);
  assert.deepEqual([await read(ids[1])].map((f) => [f.categoryId, f.category]), [["plat_poisson", "Poisson"]]);
  assert.deepEqual([await read(ids[2])].map((f) => [f.categoryId, f.category]), [["pizza", "Pizza"]]);

  const sites = (await request(baseUrl, "/api/sites", { token })).payload;
  assert.deepEqual(sites.map((site) => site.name), ["Commun", "Restaurant", "Snack-bar"]);
  const settings = (await request(baseUrl, "/api/settings", { token })).payload;
  assert.equal(settings.categoriesSetupDone, true);
});

test("a new establishment chooses a template once", options, async (t) => {
  const { baseUrl } = await startIntegrationServer(t);
  const { token } = await registerTenant(baseUrl, { email: "multi@exemple.test", organizationName: "Multi" });
  assert.equal((await request(baseUrl, "/api/settings", { token })).payload.categoriesSetupDone, false);
  assert.deepEqual((await request(baseUrl, "/api/categories", { token })).payload, []);

  const templates = (await request(baseUrl, "/api/category-templates?lang=fr", { token })).payload;
  assert.ok(templates.some((template) => template.id === "creperie"));

  const setup = await request(baseUrl, "/api/categories/setup", {
    method: "POST",
    token,
    body: { lang: "fr", sites: [{ template: "pizzeria", name: "Pizzeria" }, { template: "creperie", name: "Crêperie" }] },
  });
  assert.equal(setup.response.status, 201);
  const sites = (await request(baseUrl, "/api/sites", { token })).payload;
  assert.deepEqual(sites.map((site) => site.name), ["Commun", "Pizzeria", "Crêperie"]);
  const categories = (await request(baseUrl, "/api/categories", { token })).payload;
  const crepes = categories.filter((category) => category.siteId === sites[2].id).map((c) => c.displayName);
  assert.ok(crepes.includes("Galette salée"));
  assert.equal((await request(baseUrl, "/api/settings", { token })).payload.categoriesSetupDone, true);

  const again = await request(baseUrl, "/api/categories/setup", {
    method: "POST",
    token,
    body: { lang: "fr", sites: [{ template: "bar" }] },
  });
  assert.equal(again.response.status, 409);
});

test("renaming a category updates its fiches; deleting one moves them", options, async (t) => {
  const { baseUrl } = await startIntegrationServer(t);
  const { token } = await registerTenant(baseUrl, { email: "crud@exemple.test", organizationName: "Crud" });
  await request(baseUrl, "/api/categories/setup", { method: "POST", token, body: { lang: "fr", sites: [] } });

  const site = (await request(baseUrl, "/api/sites", { method: "POST", token, body: { name: "Traiteur" } })).payload;
  const post = (name) => request(baseUrl, "/api/categories", { method: "POST", token, body: { name, siteId: site.id } });
  const verrine = (await post("Verrine")).payload;
  const buffet = (await post("Buffet")).payload;
  assert.equal((await post("verrine")).response.status, 409);

  const id = "44444444-4444-4444-8444-444444444444";
  await request(baseUrl, "/api/fiches", {
    method: "POST",
    token,
    body: fiche(id, { category: "Verrine", categoryId: verrine.id }),
  });

  const renamed = await request(baseUrl, `/api/categories/${verrine.id}`, {
    method: "PATCH",
    token,
    body: { name: "Verrines & mises en bouche" },
  });
  assert.equal(renamed.payload.fichesUpdated, 1);
  assert.equal((await request(baseUrl, `/api/fiches/${id}`, { token })).payload.category, "Verrines & mises en bouche");

  const refused = await request(baseUrl, `/api/categories/${verrine.id}`, { method: "DELETE", token });
  assert.equal(refused.response.status, 409);
  assert.equal(refused.payload.count, 1);
  const moved = await request(baseUrl, `/api/categories/${verrine.id}?moveTo=${buffet.id}`, { method: "DELETE", token });
  assert.equal(moved.payload.fichesMoved, 1);
  const after = (await request(baseUrl, `/api/fiches/${id}`, { token })).payload;
  assert.deepEqual([after.categoryId, after.category], [buffet.id, "Buffet"]);

  assert.equal((await request(baseUrl, `/api/sites/${site.id}`, { method: "DELETE", token })).response.status, 409);
  await request(baseUrl, `/api/categories/${buffet.id}?moveTo=none`, { method: "DELETE", token });
  assert.equal((await request(baseUrl, `/api/fiches/${id}`, { token })).payload.category, "");
  assert.equal((await request(baseUrl, `/api/sites/${site.id}`, { method: "DELETE", token })).response.status, 200);
});

test("only owners and admins manage sites and categories", options, async (t) => {
  const { baseUrl, pool } = await startIntegrationServer(t);
  const { tenantId } = await registerTenant(baseUrl, { email: "chef@roles.test", organizationName: "Roles" });
  const editor = await addMember(pool, { tenantId, email: "commis@roles.test", displayName: "Commis", role: "editor" });
  const login = await request(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { email: "commis@roles.test", password: editor.password },
  });
  const token = login.payload.token;
  assert.equal((await request(baseUrl, "/api/settings", { token })).payload.canManage, false);
  const refused = await request(baseUrl, "/api/sites", { method: "POST", token, body: { name: "Bar" } });
  assert.equal(refused.response.status, 403);
  const setup = await request(baseUrl, "/api/categories/setup", { method: "POST", token, body: { sites: [] } });
  assert.equal(setup.response.status, 403);
});
