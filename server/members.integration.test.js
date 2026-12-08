import assert from "node:assert/strict";
import test from "node:test";

import { addMember, resetPassword } from "./members.js";
import { loginLegacy, registerTenant, request, startIntegrationServer, testDatabaseUrl } from "./integrationHarness.js";

const DEFAULT_TENANT = "00000000-0000-4000-8000-000000000001";

test(
  "a member added to an existing organisation logs in and sees its fiches",
  { skip: !testDatabaseUrl, timeout: 30_000 },
  async (t) => {
    const { baseUrl, pool } = await startIntegrationServer(t);
    const legacyToken = await loginLegacy(baseUrl);
    const fiche = {
      id: "11111111-1111-4111-8111-111111111111",
      title: "Pizza Calabrese",
      portions: 1,
      ingredients: [],
      steps: [],
      allergens: [],
      equipment: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    await request(baseUrl, "/api/fiches", { method: "POST", token: legacyToken, body: fiche });

    const created = await addMember(pool, {
      tenantId: DEFAULT_TENANT,
      email: "  Second@Camping.test ",
      displayName: "Second de cuisine",
      role: "editor",
    });
    assert.equal(created.email, "second@camping.test");
    assert.equal(created.tenantName, "Tenant A");
    assert.ok(created.password.length >= 16);

    const login = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      body: { email: "second@camping.test", password: created.password },
    });
    assert.equal(login.response.status, 200);
    assert.equal(login.payload.tenant.id, DEFAULT_TENANT);
    assert.equal(login.payload.user.role, "editor");

    const list = await request(baseUrl, "/api/fiches", { token: login.payload.token });
    assert.ok(list.payload.some((item) => item.id === fiche.id));
  }
);

test(
  "a viewer can read but not write",
  { skip: !testDatabaseUrl, timeout: 30_000 },
  async (t) => {
    const { baseUrl, pool } = await startIntegrationServer(t);
    const created = await addMember(pool, {
      tenantId: DEFAULT_TENANT,
      email: "salle@camping.test",
      displayName: "Salle",
      role: "viewer",
    });
    const login = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      body: { email: "salle@camping.test", password: created.password },
    });
    assert.equal((await request(baseUrl, "/api/fiches", { token: login.payload.token })).response.status, 200);
    const write = await request(baseUrl, "/api/suppliers", {
      method: "POST",
      token: login.payload.token,
      body: { name: "Metro" },
    });
    assert.equal(write.response.status, 403);
  }
);

test(
  "refuses an unknown organisation, a bad role and an e-mail already used",
  { skip: !testDatabaseUrl, timeout: 30_000 },
  async (t) => {
    const { baseUrl, pool } = await startIntegrationServer(t);
    await registerTenant(baseUrl, { email: "chef@ailleurs.test", organizationName: "Ailleurs" });

    await assert.rejects(
      addMember(pool, { tenantId: "00000000-0000-4000-8000-0000000000ff", email: "a@b.test", displayName: "Ab", role: "editor" }),
      /organisation introuvable/i
    );
    await assert.rejects(
      addMember(pool, { tenantId: DEFAULT_TENANT, email: "a@b.test", displayName: "Ab", role: "chef" }),
      /rôle/i
    );
    await assert.rejects(
      addMember(pool, { tenantId: DEFAULT_TENANT, email: "pas-un-email", displayName: "Ab", role: "editor" }),
      /e-mail/i
    );
    // Un compte existant appartient déjà à une organisation : la connexion n'en ouvre qu'une.
    await assert.rejects(
      addMember(pool, { tenantId: DEFAULT_TENANT, email: "CHEF@ailleurs.test", displayName: "Chef", role: "editor" }),
      /existe déjà/
    );
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM app_users WHERE lower(email) = 'a@b.test'");
    assert.equal(rows[0].n, 0);
  }
);

test(
  "resetting a password replaces the old one and keeps the organisation",
  { skip: !testDatabaseUrl, timeout: 30_000 },
  async (t) => {
    const { baseUrl, pool } = await startIntegrationServer(t);
    await registerTenant(baseUrl, { email: "chef@bistrot.test", organizationName: "Bistrot" });

    const reset = await resetPassword(pool, { email: " CHEF@bistrot.test " });
    assert.equal(reset.email, "chef@bistrot.test");
    assert.equal(reset.tenantName, "Bistrot");
    assert.ok(reset.password.length >= 16);

    const oldLogin = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      body: { email: "chef@bistrot.test", password: "tenant-password-123" },
    });
    assert.equal(oldLogin.response.status, 401);
    const newLogin = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      body: { email: "chef@bistrot.test", password: reset.password },
    });
    assert.equal(newLogin.response.status, 200);
    assert.equal(newLogin.payload.tenant.name, "Bistrot");

    await assert.rejects(resetPassword(pool, { email: "inconnu@bistrot.test" }), /aucun compte/i);
  }
);
