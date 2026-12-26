import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { registerTenant, request, startIntegrationServer, testDatabaseUrl } from "./integrationHarness.js";
import { addMember } from "./members.js";

// Propositions d'une IA : rien n'est écrit sans une personne (Spécification MCP v1.3, §5).

const MCP_SECRET = "local-integration-mcp-server-secret-0123456789";
const options = { skip: !testDatabaseUrl, timeout: 90_000 };

const newFiche = (extra = {}) => ({
  id: crypto.randomUUID(),
  title: "Suprême de volaille",
  portions: 10,
  allergens: ["Lait"],
  equipment: [],
  ingredients: [
    { name: "Filet poulet 5 kg", displayName: "suprême", qty: "2 kg", supplierId: "f1", supplierProductId: "p1", unitPrice: 9.5 },
    { name: "beurre", qty: "200 g" },
  ],
  steps: ["Cuire à 63 °C", "Refroidir"],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...extra,
});
const complete = { service: "immediate", controls: [{ type: "cooking", tempC: "68", time: "30" }], storage: [] };

async function setup(t, email = "chef@test.fr") {
  const { baseUrl, pool } = await startIntegrationServer(t, { env: { MCP_SERVER_SECRET: MCP_SECRET, APP_PUBLIC_URL: "https://fiches.test" } });
  const { token, tenantId } = await registerTenant(baseUrl, { email, organizationName: "Chef A" });
  const as = (session) => ({
    post: (path, body = {}) => request(baseUrl, `/api${path}`, { method: "POST", token: session, body }),
    get: (path) => request(baseUrl, `/api${path}`, { token: session }),
  });
  /** Credential d'une IA, comme l'obtient le serveur MCP. */
  const aiOf = async (session, scopes = ["read", "propose"]) => {
    const created = await as(session).post("/account/mcp-tokens", { name: "Claude cuisine", scopes, expiresInDays: 30 });
    assert.equal(created.response.status, 201);
    const res = await fetch(`${baseUrl}/api/mcp/exchange`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-MCP-Server-Secret": MCP_SECRET },
      body: JSON.stringify({ token: created.payload.token }),
    });
    return as((await res.json()).access_token);
  };
  const member = async (role, mail) => {
    const { password } = await addMember(pool, { tenantId, email: mail, displayName: role, role });
    return (await as().post("/auth/login", { email: mail, password })).payload.token;
  };
  return { baseUrl, pool, token, tenantId, chef: as(token), as, aiOf, member };
}

test("an AI proposes, a person applies; prices and links stay, the AI can never decide", options, async (t) => {
  const { chef, pool, token, aiOf } = await setup(t);
  const fiche = newFiche();
  await chef.post("/fiches", fiche);
  const ai = await aiOf(token);

  const created = await ai.post("/proposals", {
    fiche_id: fiche.id,
    reason: "63 °C ne suffit pas.",
    changes: {
      title: fiche.title, // identique : non montré
      steps: ["Cuire à 68 °C, 30 min", "Refroidir"],
      allergens: ["milk", "Solfiti"],
      ingredients: [{ from: 0, qty: "2,2 kg", name: "suprême paré" }, { name: "sel", qty: "20 g" }],
      foodSafety: complete,
    },
  });
  assert.equal(created.response.status, 201, JSON.stringify(created.payload));
  assert.equal(created.payload.status, "pending");
  assert.equal(created.payload.token_name, "Claude cuisine");
  assert.equal(created.payload.approval_url, "https://fiches.test/?propositions=1");
  assert.deepEqual(created.payload.fields, ["ingredients", "steps", "allergens", "foodSafety"]);
  assert.deepEqual(created.payload.after.allergens, ["Lait", "Sulfites"]);
  assert.deepEqual(created.payload.issues_after, []);
  const days = (new Date(created.payload.expires_at) - Date.now()) / 86_400_000;
  assert.ok(days > 6.9 && days <= 7);
  const id = created.payload.proposal_id;

  // Rien n'a changé, et l'IA ne peut ni approuver, ni refuser, ni valider.
  assert.deepEqual((await chef.get(`/fiches/${fiche.id}`)).payload.steps, fiche.steps);
  for (const path of [`/proposals/${id}/approve`, `/proposals/${id}/reject`, `/fiches/${fiche.id}/validate`]) {
    assert.equal((await ai.post(path, { validate: true })).response.status, 403, path);
  }

  // Un prix mis à jour entre-temps ne périme pas la proposition, et n'est pas perdu.
  await pool.query("UPDATE fiches SET data = jsonb_set(data, '{ingredients,0,unitPrice}', '11') WHERE id = $1", [fiche.id]);
  assert.equal((await ai.get(`/proposals/${id}`)).payload.status, "pending");
  // Valider exige l'empreinte de ce qui a été relu : un allergène changé entre-temps bloque le clic.
  const { result } = (await chef.get(`/proposals/${id}`)).payload;
  assert.deepEqual(result.allergens, ["Lait", "Sulfites"]);
  assert.equal((await chef.post(`/proposals/${id}/approve`, { validate: true, fingerprint: "autre" })).payload.code, "review_changed");
  const approved = await chef.post(`/proposals/${id}/approve`, { validate: true, fingerprint: result.fingerprint });
  assert.deepEqual(approved.payload, { ok: true, status: "applied", review_status: "validated" });

  const stored = (await chef.get(`/fiches/${fiche.id}`)).payload;
  assert.deepEqual(stored.ingredients[0], {
    name: "Filet poulet 5 kg", displayName: "suprême paré", qty: "2,2 kg", supplierId: "f1", supplierProductId: "p1", unitPrice: 11,
  });
  assert.equal(stored.ingredients.length, 2);
  assert.equal(stored.ingredients[1].name, "sel");
  assert.equal(stored.validation.validatedBy, "Chef A");
  assert.equal(stored.revision, 2);
  assert.equal((await chef.post(`/proposals/${id}/approve`)).payload.code, "conflict");

  const { rows } = await pool.query("SELECT action, details FROM audit_log WHERE action IN ('proposal.applied', 'fiche.validated') ORDER BY action");
  assert.deepEqual(rows.map((row) => row.action), ["fiche.validated", "proposal.applied"]);
  assert.equal(rows[1].details.token, "Claude cuisine");
  assert.equal(rows[1].details.channel, "mcp");
});

test("invalid proposals are refused with every problem listed", options, async (t) => {
  const { chef, pool, token, aiOf } = await setup(t);
  const fiche = newFiche();
  await chef.post("/fiches", fiche);
  const ai = await aiOf(token);
  const refused = async (changes) => {
    const { response, payload } = await ai.post("/proposals", { fiche_id: fiche.id, reason: "essai", changes });
    assert.equal(response.status, 400, JSON.stringify(changes));
    assert.equal(payload.code, "validation_error");
    return (payload.details?.problems ?? []).map((problem) => problem.field);
  };
  assert.deepEqual(await refused({ sellingPriceTtc: 12, validation: {}, storageProfiles: [] }), ["sellingPriceTtc", "validation", "storageProfiles"]);
  assert.deepEqual(await refused({ allergens: ["Lait", "Tomate"], portions: 0 }), ["allergens[1]", "portions"]);
  assert.deepEqual(await refused({ ingredients: [{ from: 0, unitPrice: 1 }, { from: 0 }, { from: 9 }, { qty: "1 kg" }] }), [
    "ingredients[0].unitPrice", "ingredients[1].from", "ingredients[2].from", "ingredients[3].name",
  ]);
  assert.deepEqual(await refused({ foodSafety: { ...complete, controls: [{ type: "magic" }] } }), ["foodSafety.controls"]);
  assert.deepEqual(await refused({ foodSafety: { ...complete, controls: [{ type: "cooking", temperature: "68" }] } }), ["foodSafety.controls[0].temperature"]);
  assert.deepEqual(await refused({ steps: ["Cuire \uFFFD c\u0153ur"] }), ["steps[0]"]);
  assert.deepEqual(await refused({}), ["changes"]);
  assert.deepEqual(await refused({ title: fiche.title }), []);
  assert.equal((await ai.post("/proposals", { fiche_id: fiche.id, changes: { notes: "x" } })).payload.details.field, "reason");
  assert.equal((await pool.query("SELECT 1 FROM proposals")).rowCount, 0);
});

test("stale, superseded, expired and rejected proposals change nothing", options, async (t) => {
  const { chef, pool, token, aiOf } = await setup(t);
  const fiche = newFiche();
  await chef.post("/fiches", fiche);
  const ai = await aiOf(token);
  const propose = async (changes) => (await ai.post("/proposals", { fiche_id: fiche.id, reason: "essai", changes })).payload.proposal_id;

  const first = await propose({ notes: "un" });
  const second = await propose({ notes: "deux" });
  assert.equal((await ai.get(`/proposals/${first}`)).payload.status, "superseded");

  // Un autre champ modifié ne gêne pas ; le champ touché, si.
  await chef.post("/fiches", { ...fiche, title: "Suprême" });
  assert.equal((await chef.get(`/proposals/${second}`)).payload.status, "pending");
  await chef.post("/fiches", { ...fiche, title: "Suprême", notes: "à la main" });
  assert.equal((await chef.get(`/proposals/${second}`)).payload.status, "stale");
  assert.equal((await chef.post(`/proposals/${second}/approve`)).payload.code, "stale");
  assert.equal((await pool.query("SELECT status FROM proposals WHERE id = $1", [second])).rows[0].status, "stale");

  const third = await propose({ notes: "trois" });
  await pool.query("UPDATE proposals SET expires_at = now() - interval '1 minute' WHERE id = $1", [third]);
  assert.equal((await chef.post(`/proposals/${third}/approve`)).payload.code, "proposal_expired");
  assert.deepEqual((await chef.get("/proposals")).payload.proposals, []);

  const fourth = await propose({ foodSafety: { service: "advance", controls: [], storage: [] } });
  const { fingerprint } = (await chef.get(`/proposals/${fourth}`)).payload.result;
  const incomplete = await chef.post(`/proposals/${fourth}/approve`, { validate: true, fingerprint });
  assert.equal(incomplete.response.status, 400);
  assert.deepEqual(incomplete.payload.details.issues, [{ code: "storage" }]);
  assert.equal((await chef.post(`/proposals/${fourth}/reject`)).payload.status, "rejected");
  const stored = (await chef.get(`/fiches/${fiche.id}`)).payload;
  assert.equal(stored.notes, "à la main");
  assert.equal(stored.foodSafety, undefined);
});

test("isolation, roles and scopes", options, async (t) => {
  const { baseUrl, chef, token, as, aiOf, member } = await setup(t);
  const other = await registerTenant(baseUrl, { email: "b@test.fr", organizationName: "Chef B" });
  const fiche = newFiche();
  await chef.post("/fiches", fiche);
  const body = { fiche_id: fiche.id, reason: "essai", changes: { notes: "IA" } };

  const otherAi = await aiOf(other.token);
  assert.equal((await otherAi.post("/proposals", body)).payload.code, "not_found");
  assert.equal((await (await aiOf(token, ["read"])).post("/proposals", body)).payload.code, "scope_missing");

  const editorSession = await member("editor", "ed@test.fr");
  const editor = as(editorSession);
  const viewer = as(await member("viewer", "vi@test.fr"));
  const mine = (await (await aiOf(token)).post("/proposals", body)).payload.proposal_id;
  const theirs = (await (await aiOf(editorSession)).post("/proposals", body)).payload.proposal_id;

  assert.equal((await as(other.token).get(`/proposals/${mine}`)).response.status, 404);
  assert.equal((await as(other.token).post(`/proposals/${mine}/approve`)).response.status, 404);
  assert.equal((await as(other.token).get(`/fiches/${fiche.id}/review`)).response.status, 404);
  // Le rédacteur ne voit que les siennes et ne valide pas ; le viewer ne décide rien ; le chef voit tout.
  assert.deepEqual((await editor.get("/proposals")).payload.proposals.map((p) => p.proposal_id), [theirs]);
  assert.equal((await editor.post(`/proposals/${mine}/reject`)).response.status, 404);
  assert.equal((await editor.post(`/proposals/${theirs}/approve`, { validate: true })).payload.code, "manager_only");
  assert.equal((await viewer.post(`/proposals/${theirs}/approve`)).response.status, 403);
  assert.equal((await viewer.post("/proposals", body)).response.status, 403);
  assert.equal((await chef.get("/proposals")).payload.proposals.length, 2);
  assert.equal((await editor.post(`/proposals/${theirs}/approve`)).payload.status, "applied");
  // Même champ : l'autre proposition est périmée.
  assert.equal((await chef.post(`/proposals/${mine}/approve`)).payload.code, "stale");
});

test("a save based on an older version is refused; without a version it works as before", options, async (t) => {
  const { chef, pool } = await setup(t);
  const fiche = newFiche();
  assert.equal((await chef.post("/fiches", { ...fiche, revision: 7 })).payload.revision, 1);
  assert.equal((await chef.post("/fiches", { ...fiche, revision: 1, notes: "A" })).payload.revision, 2);
  const late = await chef.post("/fiches", { ...fiche, revision: 1, notes: "B" });
  assert.equal(late.response.status, 409);
  assert.equal(late.payload.code, "conflict");
  const stored = (await chef.get(`/fiches/${fiche.id}`)).payload;
  assert.equal(stored.notes, "A");
  assert.equal(stored.revision, 2);
  assert.equal((await chef.post("/fiches", { ...fiche, notes: "C" })).payload.revision, 3);
  assert.equal((await pool.query("SELECT data ? 'revision' AS leaked FROM fiches")).rows[0].leaked, false);
  const review = (await chef.get(`/fiches/${fiche.id}/review`)).payload;
  assert.equal(review.ok, true);
  assert.equal(review.review_status, "to_review");
});
