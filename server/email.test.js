import assert from "node:assert/strict";
import test from "node:test";

import { createEmailService, readEmailConfig } from "./email.js";
import { inviteEmail, passwordResetEmail, welcomeEmail } from "./emailTemplates.js";

const quietLogger = { info() {}, error() {} };
const resendEnv = {
  EMAIL_PROVIDER: "resend",
  RESEND_API_KEY: "re_test_key",
  EMAIL_FROM: "Fiches-recettes <noreply@mail.chefside.fr>",
  APP_PUBLIC_URL: "https://fiches.chefside.fr/",
};

test("no provider by default: nothing to configure, nothing sent", async () => {
  const { config, problems } = readEmailConfig({});
  assert.deepEqual(problems, []);
  const service = createEmailService(config, { logger: quietLogger });
  assert.equal(service.enabled, false);
  assert.deepEqual(await service.send({ to: "a@b.test", subject: "x", text: "x" }), { ok: false, error: "email_disabled" });
});

test("configuration problems are reported before start-up", () => {
  assert.match(readEmailConfig({ EMAIL_PROVIDER: "brevo" }).problems[0], /EMAIL_PROVIDER must be one of/);
  const missing = readEmailConfig({ EMAIL_PROVIDER: "resend" }).problems.join(" ");
  assert.match(missing, /EMAIL_FROM/);
  assert.match(missing, /APP_PUBLIC_URL/);
  assert.match(missing, /RESEND_API_KEY/);
  assert.match(readEmailConfig({ ...resendEnv, APP_PUBLIC_URL: "http://fiches.chefside.fr" }).problems[0], /https/);
  assert.deepEqual(readEmailConfig({ ...resendEnv, EMAIL_PROVIDER: "console", APP_PUBLIC_URL: "http://localhost:5173" }).problems, []);
  const ok = readEmailConfig(resendEnv);
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.config.publicUrl, "https://fiches.chefside.fr");
});

test("resend transport posts one message with the key in the header only", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ id: "msg_1" }), { status: 200 });
  };
  const { config } = readEmailConfig({ ...resendEnv, EMAIL_REPLY_TO: "contact@chefside.fr" });
  const service = createEmailService(config, { fetchImpl, logger: quietLogger });
  const result = await service.send({
    to: "chef@test.fr",
    subject: "Sujet\nsur deux lignes",
    text: "t",
    html: "<p>h</p>",
    tag: "member_invite",
    idempotencyKey: "member-invite-1",
  });
  assert.deepEqual(result, { ok: true, id: "msg_1" });
  assert.equal(calls[0].url, "https://api.resend.com/emails");
  assert.equal(calls[0].init.headers.Authorization, "Bearer re_test_key");
  assert.equal(calls[0].init.headers["Idempotency-Key"], "member-invite-1");
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body, {
    from: "Fiches-recettes <noreply@mail.chefside.fr>",
    to: ["chef@test.fr"],
    subject: "Sujet sur deux lignes",
    text: "t",
    html: "<p>h</p>",
    reply_to: "contact@chefside.fr",
    tags: [{ name: "type", value: "member_invite" }],
  });
  assert.ok(!calls[0].init.body.includes("re_test_key"));
  assert.equal(service.link("reset", "a b"), "https://fiches.chefside.fr/?reset=a%20b");
});

test("provider failures and network errors never throw and never log the key", async () => {
  const logged = [];
  const logger = { info() {}, error: (line) => logged.push(line) };
  const { config } = readEmailConfig(resendEnv);

  const refused = createEmailService(config, {
    logger,
    fetchImpl: async () => new Response(JSON.stringify({ name: "validation_error", message: "domain" }), { status: 422 }),
  });
  assert.deepEqual(await refused.send({ to: "a@b.test", subject: "s", text: "t", tag: "welcome" }), {
    ok: false,
    error: "resend_422_validation_error",
  });

  const offline = createEmailService(config, {
    logger,
    fetchImpl: async () => {
      throw new TypeError("fetch failed");
    },
  });
  assert.equal((await offline.send({ to: "a@b.test", subject: "s", text: "t" })).ok, false);
  assert.equal(logged.length, 2);
  assert.ok(logged.every((line) => !line.includes("re_test_key")));
});

test("templates escape user values in HTML and keep the link in plain text", () => {
  const invite = inviteEmail({
    lang: "fr",
    organizationName: "Chez <Michel>",
    inviterName: "Michel & Co",
    role: "editor",
    url: "https://fiches.chefside.fr/?invite=abc",
    expiresDays: 7,
  });
  assert.match(invite.subject, /Chez <Michel>/);
  assert.ok(invite.html.includes("Chez &lt;Michel&gt;"));
  assert.ok(!invite.html.includes("<Michel>"));
  assert.ok(invite.text.includes("https://fiches.chefside.fr/?invite=abc"));
  assert.match(invite.text, /rédacteur/);

  const reset = passwordResetEmail({ lang: "it", url: "https://x.test/?reset=t", expiresMinutes: 60 });
  assert.match(reset.subject, /Reimposta/);
  assert.match(reset.text, /60 minuti/);
  // Langue inconnue : français.
  assert.match(welcomeEmail({ lang: "de", displayName: "A", organizationName: "B", url: "https://x.test" }).subject, /Bienvenue/);
});
