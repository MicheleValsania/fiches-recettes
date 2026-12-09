import assert from "node:assert/strict";
import test from "node:test";

import { loginLegacy, registerTenant, request, startIntegrationServer, testDatabaseUrl } from "./integrationHarness.js";

const options = { skip: !testDatabaseUrl, timeout: 30_000 };
const login = (baseUrl, password) =>
  request(baseUrl, "/api/auth/login", { method: "POST", body: { email: "chef@motdepasse.test", password } });

test("a user changes their password with the current one", options, async (t) => {
  const { baseUrl } = await startIntegrationServer(t);
  const { token } = await registerTenant(baseUrl, { email: "chef@motdepasse.test", organizationName: "Mot de passe" });
  const change = (body) => request(baseUrl, "/api/account/password", { method: "POST", token, body });

  const wrong = await change({ currentPassword: "pas-le-bon-mot", newPassword: "nouveau-mot-de-passe" });
  assert.equal(wrong.response.status, 403);
  const short = await change({ currentPassword: "tenant-password-123", newPassword: "court" });
  assert.equal(short.response.status, 400);
  const same = await change({ currentPassword: "tenant-password-123", newPassword: "tenant-password-123" });
  assert.equal(same.response.status, 400);

  const ok = await change({ currentPassword: "tenant-password-123", newPassword: "nouveau-mot-de-passe" });
  assert.equal(ok.response.status, 200);
  assert.equal((await login(baseUrl, "tenant-password-123")).response.status, 401);
  assert.equal((await login(baseUrl, "nouveau-mot-de-passe")).response.status, 200);
});

test("the shared campsite access has no personal password to change", options, async (t) => {
  const { baseUrl } = await startIntegrationServer(t);
  const token = await loginLegacy(baseUrl);
  const refused = await request(baseUrl, "/api/account/password", {
    method: "POST",
    token,
    body: { currentPassword: "x", newPassword: "nouveau-mot-de-passe" },
  });
  assert.equal(refused.response.status, 400);
  assert.equal(refused.payload.error, "no_personal_account");
});

test("a read-only account can still change its own password", options, async (t) => {
  const { baseUrl, pool } = await startIntegrationServer(t);
  const { tenantId } = await registerTenant(baseUrl, { email: "chef@lecture.test", organizationName: "Lecture" });
  const { addMember } = await import("./members.js");
  const viewer = await addMember(pool, { tenantId, email: "salle@lecture.test", displayName: "Salle", role: "viewer" });
  const session = await request(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { email: "salle@lecture.test", password: viewer.password },
  });
  const changed = await request(baseUrl, "/api/account/password", {
    method: "POST",
    token: session.payload.token,
    body: { currentPassword: viewer.password, newPassword: "ma-propre-phrase-secrete" },
  });
  assert.equal(changed.response.status, 200);
  const write = await request(baseUrl, "/api/suppliers", { method: "POST", token: session.payload.token, body: { name: "X" } });
  assert.equal(write.response.status, 403);
});
