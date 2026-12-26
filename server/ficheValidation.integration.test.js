import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { safetyFingerprint } from "../src/utils/foodSafety.ts";
import { registerTenant, request, startIntegrationServer, testDatabaseUrl } from "./integrationHarness.js";

const options = { skip: testDatabaseUrl ? false : "TEST_DATABASE_URL is not configured" };

const newFiche = (extra = {}) => ({
  id: crypto.randomUUID(),
  title: "Tajine",
  portions: 10,
  allergens: ["Sulfites"],
  equipment: [],
  ingredients: [{ name: "agneau", qty: "2 kg" }],
  steps: ["Cuire"],
  foodSafety: { service: "immediate", controls: [{ type: "cooking", tempC: "90" }], storage: [] },
  ...extra,
});

test("a person validates exactly what is stored; nobody can declare it from a save", options, async (t) => {
  const { baseUrl, pool } = await startIntegrationServer(t);
  const { token } = await registerTenant(baseUrl, { email: "a@test.fr", organizationName: "Chef A" });
  const { token: otherToken } = await registerTenant(baseUrl, { email: "b@test.fr", organizationName: "Chef B" });
  const save = (fiche, as = token) => request(baseUrl, "/api/fiches", { method: "POST", token: as, body: fiche });
  const read = async (id) => (await request(baseUrl, `/api/fiches/${id}`, { token })).payload;
  const validate = (id, fingerprint, as = token) =>
    request(baseUrl, `/api/fiches/${id}/validate`, { method: "POST", token: as, body: { fingerprint } });

  // Validation envoyée par un client : ignorée. Champs inconnus du bloc : retirés. Anciens blocs : gardés.
  const fiche = newFiche({ storageProfiles: [{ id: "ancien" }] });
  const forged = { validatedAt: "2026-01-01", validatedBy: "IA", fingerprint: safetyFingerprint(fiche) };
  assert.equal((await save({ ...fiche, validation: forged, foodSafety: { ...fiche.foodSafety, evil: true } })).response.status, 200);
  let stored = await read(fiche.id);
  assert.equal(stored.validation, undefined);
  assert.deepEqual(stored.foodSafety, fiche.foodSafety);
  assert.deepEqual(stored.storageProfiles, [{ id: "ancien" }]);

  // Contenu différent de celui que la personne a vu, autre établissement, fiche incomplète.
  assert.equal((await validate(fiche.id, "autre")).payload.code, "conflict");
  assert.equal((await validate(fiche.id, safetyFingerprint(fiche), otherToken)).response.status, 404);
  const incomplete = newFiche({ foodSafety: { service: "advance", controls: [], storage: [] } });
  await save(incomplete);
  const refused = await validate(incomplete.id, safetyFingerprint(incomplete));
  assert.equal(refused.response.status, 400);
  assert.deepEqual(refused.payload.details.issues, [{ code: "storage" }]);

  // Validée, avec le nom, la date et une ligne au registre.
  const ok = await validate(fiche.id, safetyFingerprint(fiche));
  assert.equal(ok.response.status, 200);
  assert.equal(ok.payload.validation.validatedBy, "Chef A");
  stored = await read(fiche.id);
  assert.deepEqual(stored.validation, ok.payload.validation);
  const { rows } = await pool.query("SELECT target_id FROM audit_log WHERE action = 'fiche.validated'");
  assert.deepEqual(rows, [{ target_id: fiche.id }]);

  // Un enregistrement sans la validation ne l'efface pas ; un contenu changé ne correspond plus.
  await save({ ...fiche, steps: ["Cuire moins"], validation: undefined });
  stored = await read(fiche.id);
  assert.equal(stored.validation.fingerprint, ok.payload.validation.fingerprint);
  assert.notEqual(safetyFingerprint(stored), stored.validation.fingerprint);

  // L'identifiant d'une fiche d'un autre établissement reste refusé.
  assert.equal((await save(fiche, otherToken)).response.status, 409);
});

test("editors, viewers and the CookOps service cannot validate", options, async (t) => {
  const { baseUrl, pool } = await startIntegrationServer(t);
  const { token, tenantId } = await registerTenant(baseUrl, { email: "c@test.fr", organizationName: "Chef C" });
  const fiche = newFiche();
  await request(baseUrl, "/api/fiches", { method: "POST", token, body: fiche });
  const attempt = (auth) =>
    request(baseUrl, `/api/fiches/${fiche.id}/validate`, { method: "POST", body: { fingerprint: safetyFingerprint(fiche) }, ...auth });
  for (const [role, code] of [["editor", "manager_only"], ["viewer", "read_only"]]) {
    await pool.query("UPDATE tenant_memberships SET role = $2 WHERE tenant_id = $1", [tenantId, role]);
    const { response, payload } = await attempt({ token });
    assert.equal(response.status, 403);
    assert.equal(payload.code, code);
  }
  const service = await attempt({ serviceToken: "local-integration-service-token" });
  assert.equal(service.response.status, 403);
});
