import assert from "node:assert/strict";
import test from "node:test";

import { registerTenant, request, startIntegrationServer, testDatabaseUrl } from "./integrationHarness.js";

const options = { skip: !testDatabaseUrl, timeout: 60_000 };
const PASSWORD = "mot-de-passe-invite";

test("a named invite is used once to create an account with the chosen role", options, async (t) => {
  const { baseUrl, pool } = await startIntegrationServer(t);
  const owner = await registerTenant(baseUrl, { email: "patron@invites.test", organizationName: "Invites" });
  const asOwner = (path, method = "GET", body) => request(baseUrl, path, { method, token: owner.token, body });

  const created = await asOwner("/api/members/invites", "POST", { email: " Commis@Invites.test ", role: "editor" });
  assert.equal(created.response.status, 201);
  const { token, invite } = created.payload;
  assert.equal(invite.email, "commis@invites.test");
  assert.ok(token.length >= 40);

  // La personne invitée voit l'invitation, sans session.
  const seen = await request(baseUrl, `/api/invites/${token}`);
  assert.deepEqual([seen.payload.email, seen.payload.role, seen.payload.organizationName], ["commis@invites.test", "editor", "Invites"]);

  const tooShort = await request(baseUrl, `/api/invites/${token}/accept`, { method: "POST", body: { displayName: "Léo", password: "court" } });
  assert.equal(tooShort.response.status, 400);
  const accepted = await request(baseUrl, `/api/invites/${token}/accept`, { method: "POST", body: { displayName: "Léo Commis", password: PASSWORD } });
  assert.equal(accepted.response.status, 201);
  assert.equal(accepted.payload.user.role, "editor");
  assert.equal(accepted.payload.tenant.id, owner.tenantId);

  // Une seule fois.
  const again = await request(baseUrl, `/api/invites/${token}/accept`, { method: "POST", body: { displayName: "Autre", password: PASSWORD } });
  assert.equal(again.payload.error, "invite_used");
  assert.equal((await request(baseUrl, `/api/invites/${token}`)).payload.error, "invite_used");

  // Le nouveau compte se connecte et écrit dans l'établissement.
  const login = await request(baseUrl, "/api/auth/login", { method: "POST", body: { email: "commis@invites.test", password: PASSWORD } });
  assert.equal(login.response.status, 200);
  const fiches = await request(baseUrl, "/api/fiches", { token: login.payload.token });
  assert.equal(fiches.response.status, 200);

  // Il apparaît dans la liste, l'invitation n'est plus en attente ; un rédacteur ne voit pas la liste.
  const list = await asOwner("/api/members");
  assert.deepEqual(list.payload.members.map((m) => [m.email, m.role, m.isSelf]), [
    ["patron@invites.test", "owner", true],
    ["commis@invites.test", "editor", false],
  ]);
  assert.deepEqual(list.payload.invites, []);
  assert.equal((await request(baseUrl, "/api/members", { token: login.payload.token })).response.status, 403);

  // Une adresse déjà inscrite ne peut pas être invitée.
  assert.equal((await asOwner("/api/members/invites", "POST", { email: "commis@invites.test", role: "viewer" })).payload.error, "account_exists");

  // Rôle changé, puis membre retiré : sa session est refusée tout de suite.
  const commisId = list.payload.members[1].userId;
  assert.equal((await asOwner(`/api/members/${commisId}`, "PATCH", { role: "viewer" })).response.status, 200);
  const readOnly = await request(baseUrl, "/api/fiches", { method: "POST", token: login.payload.token, body: { id: "x", title: "x" } });
  assert.equal(readOnly.response.status, 403);
  assert.equal((await asOwner(`/api/members/${commisId}`, "DELETE")).response.status, 200);
  assert.equal((await request(baseUrl, "/api/fiches", { token: login.payload.token })).response.status, 401);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM app_users WHERE email = 'commis@invites.test'")).rows[0].n, 0);
});

test("invites expire, can be revoked or replaced, and only the owner grants admin", options, async (t) => {
  const { baseUrl, pool } = await startIntegrationServer(t);
  const owner = await registerTenant(baseUrl, { email: "chef@regles.test", organizationName: "Règles" });
  const asOwner = (path, method = "GET", body) => request(baseUrl, path, { method, token: owner.token, body });

  const first = (await asOwner("/api/members/invites", "POST", { email: "second@regles.test", role: "admin" })).payload;
  const replaced = (await asOwner("/api/members/invites", "POST", { email: "second@regles.test", role: "admin" })).payload;
  assert.equal((await request(baseUrl, `/api/invites/${first.token}`)).payload.error, "invite_revoked");
  assert.equal((await asOwner("/api/members")).payload.invites.length, 1);

  await request(baseUrl, `/api/invites/${replaced.token}/accept`, { method: "POST", body: { displayName: "Second", password: PASSWORD } });
  const admin = (await request(baseUrl, "/api/auth/login", { method: "POST", body: { email: "second@regles.test", password: PASSWORD } })).payload.token;
  const asAdmin = (path, method = "GET", body) => request(baseUrl, path, { method, token: admin, body });

  assert.equal((await asAdmin("/api/members/invites", "POST", { email: "autre@regles.test", role: "admin" })).payload.error, "owner_only");
  const ownerId = (await asAdmin("/api/members")).payload.members.find((m) => m.role === "owner").userId;
  assert.equal((await asAdmin(`/api/members/${ownerId}`, "DELETE")).payload.error, "owner_only");
  assert.equal((await asOwner(`/api/members/${ownerId}`, "DELETE")).payload.error, "not_self");

  const viewer = (await asAdmin("/api/members/invites", "POST", { email: "plonge@regles.test", role: "viewer" })).payload;
  assert.equal((await asAdmin(`/api/members/invites/${viewer.invite.id}`, "DELETE")).response.status, 200);
  assert.equal((await request(baseUrl, `/api/invites/${viewer.token}`)).payload.error, "invite_revoked");

  const late = (await asOwner("/api/members/invites", "POST", { email: "tard@regles.test", role: "editor" })).payload;
  await pool.query("UPDATE member_invites SET expires_at = now() - interval '1 minute' WHERE id = $1", [late.invite.id]);
  assert.equal((await request(baseUrl, `/api/invites/${late.token}/accept`, { method: "POST", body: { displayName: "Tard", password: PASSWORD } })).payload.error, "invite_expired");
  assert.equal((await request(baseUrl, "/api/invites/n-importe-quoi")).payload.error, "invite_invalid");

  // Un autre établissement ne voit ni ne retire ces invitations.
  const other = await registerTenant(baseUrl, { email: "autre@ailleurs.test", organizationName: "Ailleurs" });
  assert.deepEqual((await request(baseUrl, "/api/members", { token: other.token })).payload.invites, []);
  assert.equal((await request(baseUrl, `/api/members/invites/${late.invite.id}`, { method: "DELETE", token: other.token })).response.status, 404);
});
