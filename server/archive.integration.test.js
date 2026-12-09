import assert from "node:assert/strict";
import test from "node:test";

import { registerTenant, request, startIntegrationServer, testDatabaseUrl } from "./integrationHarness.js";

const options = { skip: !testDatabaseUrl, timeout: 30_000 };
const fiche = (id, title, ingredients = []) => ({
  id, title, portions: 1, ingredients, steps: [],
  createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
});

test("an archived fiche leaves the list, stays readable, and comes back", options, async (t) => {
  const { baseUrl } = await startIntegrationServer(t);
  const { token } = await registerTenant(baseUrl, { email: "archives@exemple.test", organizationName: "Archives" });
  const call = (path, method = "GET", body) => request(baseUrl, path, { method, token, body });
  const titles = async (query = "") => (await call(`/api/fiches${query}`)).payload.map((f) => f.title).sort();

  const pesto = "11111111-1111-4111-8111-111111111111";
  const bobun = "22222222-2222-4222-8222-222222222222";
  await call("/api/fiches", "POST", fiche(pesto, "Pesto"));
  await call("/api/fiches", "POST", fiche(bobun, "Bobun"));
  await call("/api/fiches", "POST", fiche("33333333-3333-4333-8333-333333333333", "Trofie", [{ name: "Pesto", qty: "70 g", subFicheId: pesto }]));
  const before = await titles();

  const archived = await call(`/api/fiches/${bobun}/archive`, "PATCH", { archived: true });
  assert.equal(archived.response.status, 200);
  assert.ok(archived.payload.archivedAt);
  assert.deepEqual(archived.payload.usedBy, []);
  assert.ok(!(await titles()).includes("Bobun"));
  assert.deepEqual(await titles("?archived=only"), ["Bobun"]);
  assert.ok((await titles("?archived=include")).includes("Bobun"));
  assert.equal((await call(`/api/fiches/${bobun}`)).payload.title, "Bobun"); // toujours lisible

  // Enregistrer une fiche archivée ne la restaure pas.
  await call("/api/fiches", "POST", { ...fiche(bobun, "Bobun"), portions: 2 });
  assert.deepEqual(await titles("?archived=only"), ["Bobun"]);

  // Une sous-recette archivée : la réponse dit qui l'utilise encore.
  const sub = await call(`/api/fiches/${pesto}/archive`, "PATCH", { archived: true });
  assert.deepEqual(sub.payload.usedBy.map((f) => f.title), ["Trofie"]);

  await call(`/api/fiches/${bobun}/archive`, "PATCH", { archived: false });
  await call(`/api/fiches/${pesto}/archive`, "PATCH", { archived: false });
  assert.deepEqual(await titles(), before);
  assert.equal((await call(`/api/fiches/${bobun}/archive`, "PATCH", { archived: "oui" })).response.status, 400);
  assert.equal((await call("/api/fiches/inconnue/archive", "PATCH", { archived: true })).response.status, 404);

  // Un autre établissement ne peut pas archiver cette fiche.
  const other = await registerTenant(baseUrl, { email: "autre-archives@exemple.test", organizationName: "Autre" });
  const foreign = await request(baseUrl, `/api/fiches/${bobun}/archive`, { method: "PATCH", token: other.token, body: { archived: true } });
  assert.equal(foreign.response.status, 404);
});
