import assert from "node:assert/strict";
import test from "node:test";

import { registerTenant, request, startIntegrationServer, testDatabaseUrl } from "./integrationHarness.js";

const options = { skip: !testDatabaseUrl, timeout: 60_000 };
const emailEnv = {
  EMAIL_PROVIDER: "memory",
  EMAIL_FROM: "Fiches-recettes <noreply@mail.chefside.fr>",
  APP_PUBLIC_URL: "https://fiches.chefside.fr",
};

/** L'envoi du « mot de passe oublié » se fait après la réponse : on attend qu'il arrive. */
async function waitFor(outbox, count) {
  for (let i = 0; i < 50 && outbox.length < count; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  return outbox;
}
const tokenFrom = (message, param) => new URL(message.text.match(/https:\/\/\S+/)[0]).searchParams.get(param);

test("without an e-mail provider nothing changes and the forgotten-password route is off", options, async (t) => {
  const { baseUrl } = await startIntegrationServer(t);
  const status = await request(baseUrl, "/api/auth/status");
  assert.equal(status.payload.passwordResetEnabled, false);
  const forgot = await request(baseUrl, "/api/auth/password/forgot", { method: "POST", body: { email: "x@y.test" } });
  assert.equal(forgot.response.status, 503);
  assert.equal(forgot.payload.error, "email_unavailable");

  const owner = await registerTenant(baseUrl, { email: "sans@mail.test", organizationName: "Sans mail" });
  const created = await request(baseUrl, "/api/members/invites", { method: "POST", token: owner.token, body: { email: "commis@sans.test", role: "editor" } });
  assert.equal(created.response.status, 201);
  assert.equal(created.payload.emailSent, false);
  assert.ok(created.payload.token);
});

test("registration and invitations send their e-mail with a working link", options, async (t) => {
  const { baseUrl, emailOutbox } = await startIntegrationServer(t, { env: emailEnv });
  const owner = await registerTenant(baseUrl, { email: "patron@mail.test", organizationName: "Bistrot <Mail>" });
  await waitFor(emailOutbox, 1);
  assert.equal(emailOutbox[0].to, "patron@mail.test");
  assert.equal(emailOutbox[0].tag, "welcome");

  const created = await request(baseUrl, "/api/members/invites", {
    method: "POST",
    token: owner.token,
    body: { email: "commis@mail.test", role: "viewer", lang: "it" },
  });
  assert.equal(created.response.status, 201);
  assert.equal(created.payload.emailSent, true);
  const invite = emailOutbox.at(-1);
  assert.equal(invite.to, "commis@mail.test");
  assert.equal(invite.tag, "member_invite");
  assert.match(invite.subject, /Bistrot <Mail>/);
  assert.match(invite.text, /sola lettura/);
  assert.ok(invite.html.includes("Bistrot &lt;Mail&gt;"));
  // Le lien de l'e-mail est celui renvoyé à la personne qui invite, et il fonctionne.
  assert.equal(tokenFrom(invite, "invite"), created.payload.token);
  const seen = await request(baseUrl, `/api/invites/${tokenFrom(invite, "invite")}`);
  assert.equal(seen.payload.email, "commis@mail.test");
});

test("a forgotten password is reset once by e-mail link, without revealing which accounts exist", options, async (t) => {
  const { baseUrl, pool, emailOutbox } = await startIntegrationServer(t, { env: emailEnv });
  assert.equal((await request(baseUrl, "/api/auth/status")).payload.passwordResetEnabled, true);
  await registerTenant(baseUrl, { email: "oubli@mail.test", organizationName: "Oubli" });
  await waitFor(emailOutbox, 1);
  emailOutbox.length = 0;

  const unknown = await request(baseUrl, "/api/auth/password/forgot", { method: "POST", body: { email: "personne@mail.test" } });
  const known = await request(baseUrl, "/api/auth/password/forgot", { method: "POST", body: { email: " Oubli@Mail.test ", lang: "en" } });
  assert.equal(unknown.response.status, 200);
  assert.deepEqual(unknown.payload, known.payload);
  await waitFor(emailOutbox, 1);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(emailOutbox.length, 1);
  assert.equal(emailOutbox[0].to, "oubli@mail.test");
  assert.match(emailOutbox[0].subject, /Reset your/);
  const token = tokenFrom(emailOutbox[0], "reset");
  assert.ok(token.length >= 40);
  // Seule l'empreinte est gardée.
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM password_resets WHERE token_hash = $1", [token])).rows[0].n, 0);

  const tooShort = await request(baseUrl, "/api/auth/password/reset", { method: "POST", body: { token, password: "court" } });
  assert.equal(tooShort.response.status, 400);
  const done = await request(baseUrl, "/api/auth/password/reset", { method: "POST", body: { token, password: "nouveau-mot-de-passe" } });
  assert.equal(done.response.status, 200);
  const again = await request(baseUrl, "/api/auth/password/reset", { method: "POST", body: { token, password: "encore-un-autre-mdp" } });
  assert.equal(again.payload.error, "reset_invalid");

  const oldLogin = await request(baseUrl, "/api/auth/login", { method: "POST", body: { email: "oubli@mail.test", password: "tenant-password-123" } });
  assert.equal(oldLogin.response.status, 401);
  const newLogin = await request(baseUrl, "/api/auth/login", { method: "POST", body: { email: "oubli@mail.test", password: "nouveau-mot-de-passe" } });
  assert.equal(newLogin.response.status, 200);
});

test("reset links expire, and a new request cancels the previous link", options, async (t) => {
  const { baseUrl, pool, emailOutbox } = await startIntegrationServer(t, { env: emailEnv });
  await registerTenant(baseUrl, { email: "expire@mail.test", organizationName: "Expire" });
  await waitFor(emailOutbox, 1);
  emailOutbox.length = 0;

  await request(baseUrl, "/api/auth/password/forgot", { method: "POST", body: { email: "expire@mail.test" } });
  await waitFor(emailOutbox, 1);
  await request(baseUrl, "/api/auth/password/forgot", { method: "POST", body: { email: "expire@mail.test" } });
  await waitFor(emailOutbox, 2);
  const [first, second] = emailOutbox.map((message) => tokenFrom(message, "reset"));

  const replaced = await request(baseUrl, "/api/auth/password/reset", { method: "POST", body: { token: first, password: "mot-de-passe-perime" } });
  assert.equal(replaced.payload.error, "reset_invalid");

  await pool.query("UPDATE password_resets SET expires_at = now() - interval '1 minute' WHERE used_at IS NULL");
  const expired = await request(baseUrl, "/api/auth/password/reset", { method: "POST", body: { token: second, password: "mot-de-passe-perime" } });
  assert.equal(expired.payload.error, "reset_invalid");
});
