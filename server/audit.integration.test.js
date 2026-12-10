import assert from "node:assert/strict";
import test from "node:test";

import { purgeOldAudit } from "./audit.js";
import {
  INTEGRATION_SERVICE_TOKEN,
  loginLegacy,
  registerTenant,
  request,
  startIntegrationServer,
  testDatabaseUrl,
} from "./integrationHarness.js";
import { resetPassword } from "./members.js";

const options = { skip: !testDatabaseUrl, timeout: 60_000 };

async function setup(t) {
  const { baseUrl, pool } = await startIntegrationServer(t);
  const owner = await registerTenant(baseUrl, { email: "patron@audit.test", organizationName: "Audit" });
  const call = (path, method = "GET", body, token = owner.token) => request(baseUrl, path, { method, token, body });
  const journal = async (token = owner.token, query = "") => (await call(`/api/audit${query}`, "GET", undefined, token)).payload.entries;
  return { baseUrl, pool, owner, call, journal };
}

/** Invite puis accepte : renvoie la session du nouveau membre. */
async function join(call, baseUrl, email, role) {
  const created = await call("/api/members/invites", "POST", { email, role });
  const accepted = await request(baseUrl, `/api/invites/${created.payload.token}/accept`, {
    method: "POST",
    body: { displayName: email.split("@")[0], password: "mot-de-passe-membre" },
  });
  return accepted.payload;
}

const fiche = (id, title) => ({
  id,
  title,
  portions: 1,
  ingredients: [],
  steps: [],
  allergens: [],
  equipment: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

test("member operations are recorded with author and target, readable by managers only", options, async (t) => {
  const { baseUrl, call, journal } = await setup(t);
  const editor = await join(call, baseUrl, "commis@audit.test", "editor");
  const pending = await call("/api/members/invites", "POST", { email: "parti@audit.test", role: "viewer" });
  await call(`/api/members/invites/${pending.payload.invite.id}`, "DELETE");
  await call(`/api/members/${editor.user.id}`, "PATCH", { role: "viewer" });
  await call(`/api/members/${editor.user.id}`, "PATCH", { role: "viewer" }); // aucun changement : pas de ligne
  await call(`/api/members/${editor.user.id}`, "DELETE");

  const entries = await journal();
  assert.deepEqual(
    entries.map((entry) => entry.action),
    ["member.removed", "member.role_changed", "member.invite_revoked", "member.invited", "member.joined", "member.invited"]
  );
  const [removed, roleChanged, , , joined] = entries;
  assert.equal(removed.actorLabel, "Audit"); // nom affiché du propriétaire
  assert.equal(removed.targetLabel, "commis@audit.test");
  assert.deepEqual(roleChanged.details, { from: "editor", to: "viewer" });
  // Le membre a rejoint lui-même ; son nom reste lisible après la suppression de son compte.
  assert.equal(joined.actorLabel, "commis");
  assert.equal(joined.actorKind, "user");

  // Un rédacteur ne lit pas le registre.
  const reader = await join(call, baseUrl, "lecteur@audit.test", "editor");
  const refused = await request(baseUrl, "/api/audit", { token: reader.token });
  assert.equal(refused.response.status, 403);
});

test("deletions, archiving, renames, merges and settings are recorded; ordinary edits are not", options, async (t) => {
  const { call, journal } = await setup(t);
  const id = "a1a1a1a1-1111-4111-8111-111111111111";
  await call("/api/fiches", "POST", fiche(id, "Tarte fine"));
  await call("/api/fiches", "POST", { ...fiche(id, "Tarte fine aux pommes"), updatedAt: "2026-01-02T00:00:00.000Z" });
  await call(`/api/fiches/${id}/archive`, "PATCH", { archived: true });
  await call(`/api/fiches/${id}/archive`, "PATCH", { archived: true }); // déjà archivée
  await call(`/api/fiches/${id}/archive`, "PATCH", { archived: false });
  await call(`/api/fiches/${id}`, "DELETE");

  const kept = (await call("/api/suppliers", "POST", { name: "Metro" })).payload;
  const twin = (await call("/api/suppliers", "POST", { name: "METRO cash" })).payload;
  await call(`/api/suppliers/${kept.id}`, "PUT", { name: "Metro Cash" });
  const butter = (await call(`/api/suppliers/${kept.id}/products`, "POST", { name: "Beurre", unitPrice: 9, unit: "kg" })).payload;
  await call(`/api/suppliers/${kept.id}/products/${butter.id}/name`, "PUT", { name: "Beurre doux" });
  await call(`/api/suppliers/${twin.id}/merge`, "POST", { into: kept.id });
  await call(`/api/suppliers/${kept.id}/products/${butter.id}`, "DELETE");
  const gone = (await call("/api/suppliers", "POST", { name: "Ancien" })).payload;
  await call(`/api/suppliers/${gone.id}`, "DELETE");
  await call("/api/settings", "PATCH", { name: "Audit & Co" });

  const entries = await journal();
  assert.deepEqual(
    entries.map((entry) => entry.action),
    [
      "settings.renamed",
      "supplier.deleted",
      "product.deleted",
      "supplier.merged",
      "product.renamed",
      "price.changed",
      "supplier.renamed",
      "fiche.deleted",
      "fiche.restored",
      "fiche.archived",
    ]
  );
  const byAction = Object.fromEntries(entries.map((entry) => [entry.action, entry]));
  assert.equal(byAction["fiche.deleted"].targetLabel, "Tarte fine aux pommes");
  assert.equal(byAction["supplier.deleted"].targetLabel, "Ancien");
  assert.deepEqual(byAction["supplier.renamed"].details, { from: "Metro", to: "Metro Cash" });
  assert.equal(byAction["supplier.merged"].details.from, "METRO cash");
  assert.equal(byAction["supplier.merged"].targetLabel, "Metro Cash");
  assert.deepEqual(byAction["product.deleted"].details, { supplier: "Metro Cash" });
  assert.deepEqual(byAction["settings.renamed"].details, { from: "Audit", to: "Audit & Co" });
});

test("price changes record who and what, without duplicating unchanged prices", options, async (t) => {
  const { call, journal } = await setup(t);
  const supplier = (await call("/api/suppliers", "POST", { name: "Primeur" })).payload;
  const path = `/api/suppliers/${supplier.id}/products`;
  const lemon = (await call(path, "POST", { name: "Citron", unitPrice: 3, unit: "kg" })).payload;
  await call(`${path}/${lemon.id}`, "PUT", { unitPrice: 3, unit: "kg" }); // même prix
  await call(`${path}/${lemon.id}`, "PUT", { unitPrice: 3.6, unit: "kg", priceSource: "csv" });

  const prices = (await journal()).filter((entry) => entry.action === "price.changed");
  assert.equal(prices.length, 2);
  assert.deepEqual(prices[0].details, { supplier: "Primeur", from: 3, fromUnit: "kg", to: 3.6, toUnit: "kg", source: "csv" });
  assert.deepEqual(prices[1].details, { supplier: "Primeur", from: null, fromUnit: null, to: 3, toUnit: "kg", source: "manual" });
  assert.equal(prices[0].targetLabel, "Citron");
});

test("password changes, resets and CookOps syncs are recorded; each tenant sees only its own journal", options, async (t) => {
  const { baseUrl, pool, owner, call, journal } = await setup(t);
  await call("/api/account/password", "POST", { currentPassword: "tenant-password-123", newPassword: "nouveau-mot-de-passe" });
  await resetPassword(pool, { email: "patron@audit.test" });
  const entries = await journal();
  assert.deepEqual(entries.slice(0, 2).map((entry) => [entry.action, entry.actorKind]), [
    ["account.password_reset_by_script", "script"],
    ["account.password_changed", "user"],
  ]);
  // Aucun mot de passe ni empreinte dans le registre.
  assert.ok(!JSON.stringify(entries).match(/password_hash|scrypt|nouveau-mot-de-passe/));

  // La synchronisation CookOps arrive dans l'établissement du service (connexion historique).
  const legacy = await loginLegacy(baseUrl);
  const sync = await request(baseUrl, "/api/integration/supplier-prices", {
    method: "POST",
    serviceToken: INTEGRATION_SERVICE_TOKEN,
    body: { updates: [{ ref: "facture-1:1", supplier_name: "Inconnu", supplier_code: "X", unit_price: 2, unit: "kg" }] },
  });
  assert.equal(sync.response.status, 200);
  const serviceJournal = (await request(baseUrl, "/api/audit", { token: legacy })).payload.entries;
  assert.equal(serviceJournal[0].action, "price.synced");
  assert.equal(serviceJournal[0].actorKind, "service");
  assert.equal(serviceJournal[0].details.received, 1);
  assert.ok(!(await journal(owner.token)).some((entry) => entry.action === "price.synced"));
});

test("the journal is paged, has no write route, and old lines are purged", options, async (t) => {
  const { baseUrl, pool, owner, call, journal } = await setup(t);
  for (let i = 0; i < 5; i += 1) await call("/api/settings", "PATCH", { name: `Audit ${i}` });
  const first = (await call("/api/audit?limit=2")).payload;
  assert.equal(first.entries.length, 2);
  const second = (await call(`/api/audit?limit=2&before=${first.nextBefore}`)).payload;
  assert.equal(second.entries.length, 2);
  assert.ok(Number(second.entries[0].id) < Number(first.entries[1].id));

  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const attempt = await fetch(`${baseUrl}/api/audit`, {
      method,
      headers: { Authorization: `Bearer ${owner.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "faux" }),
    });
    assert.equal(attempt.status, 404, method);
  }

  await pool.query("UPDATE audit_log SET occurred_at = now() - interval '400 days' WHERE tenant_id = $1", [owner.tenantId]);
  assert.equal(await purgeOldAudit(pool), 5);
  assert.deepEqual(await journal(), []);
});
