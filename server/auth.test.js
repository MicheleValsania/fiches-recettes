import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { MCP_CREDENTIAL_TTL_SECONDS, createAuth, createLoginAttemptTracker, safeEqual } from "./auth.js";

function requestWith(headers = {}) {
  return {
    get(name) {
      return headers[name.toLowerCase()] || "";
    },
  };
}

test("safeEqual compares secrets without requiring equal input lengths", () => {
  assert.equal(safeEqual("same", "same"), true);
  assert.equal(safeEqual("short", "a much longer value"), false);
});

test("session tokens are signed and expire", () => {
  let timestamp = Date.parse("2026-10-06T08:00:00Z");
  const auth = createAuth({
    password: "a-long-password",
    tokenSecret: "a-separate-signing-secret",
    tenantId: "tenant-france",
    tokenTtlSeconds: 60,
    now: () => timestamp,
  });
  const session = auth.issueSessionToken();

  assert.equal(auth.verifySessionToken(session.token), true);
  assert.equal(auth.readSessionToken(session.token).tenantId, "tenant-france");
  assert.equal(auth.readSessionToken(session.token).role, "owner");
  assert.equal(auth.verifySessionToken(`${session.token}tampered`), false);
  timestamp += 61_000;
  assert.equal(auth.verifySessionToken(session.token), false);
});

test("browser sessions and service tokens authorize independently", () => {
  const auth = createAuth({
    password: "browser-password",
    tokenSecret: "signing-secret",
    serviceToken: "cookops-service-token",
    tenantId: "tenant-france",
  });
  const session = auth.issueSessionToken();

  assert.equal(auth.requestIsAuthorized(requestWith()), false);
  assert.equal(
    auth.requestIsAuthorized(requestWith({ authorization: `Bearer ${session.token}` })),
    true
  );
  assert.equal(
    auth.requestIsAuthorized(requestWith({ "x-service-token": "cookops-service-token" })),
    true
  );
  assert.deepEqual(
    auth.requestAuth(requestWith({ "x-service-token": "cookops-service-token" })),
    { tenantId: "tenant-france", userId: null, role: "service", kind: "service" }
  );
});

test("personal authentication remains active without a legacy password", () => {
  const auth = createAuth({
    enabled: true,
    tokenSecret: "signing-secret",
    tenantId: "tenant-france",
  });
  const session = auth.issueSessionToken({ userId: "user-1", role: "editor" });

  assert.equal(auth.authRequired, true);
  assert.equal(auth.passwordMatches("anything"), false);
  assert.equal(auth.readSessionToken(session.token).userId, "user-1");
});

test("session tokens carry the selected tenant and user membership", () => {
  const now = 1_800_000_000_000;
  const auth = createAuth({
    password: "password",
    tokenSecret: "shared-secret",
    tenantId: "tenant-france",
    now: () => now,
  });
  const session = auth.issueSessionToken({ tenantId: "tenant-italy", userId: "user-1", role: "editor" });
  const parsed = auth.readSessionToken(session.token);

  assert.deepEqual(parsed, {
    tenantId: "tenant-italy",
    userId: "user-1",
    role: "editor",
    expiresAt: Math.floor(now / 1000) + 8 * 60 * 60,
  });
});

test("login attempt tracking blocks repeated failures and resets after success", () => {
  let timestamp = 1_000;
  const attempts = createLoginAttemptTracker({ maxFailures: 2, windowMs: 10_000, now: () => timestamp });

  attempts.recordFailure("client");
  assert.equal(attempts.isBlocked("client").blocked, false);
  attempts.recordFailure("client");
  assert.equal(attempts.isBlocked("client").blocked, true);
  attempts.reset("client");
  assert.equal(attempts.isBlocked("client").blocked, false);
  attempts.recordFailure("client");
  timestamp += 11_000;
  assert.equal(attempts.isBlocked("client").blocked, false);
});

test("MCP credentials carry audience, scopes and token id, and last five minutes", () => {
  let timestamp = Date.parse("2026-12-11T10:00:00Z");
  const auth = createAuth({ enabled: true, tokenSecret: "signing-secret", tenantId: "tenant-france", now: () => timestamp });
  const credential = auth.issueMcpCredential({
    tenantId: "tenant-italy",
    userId: "user-1",
    role: "editor",
    tokenId: "token-1",
    scopes: ["read", "propose"],
  });

  assert.deepEqual(auth.requestAuth(requestWith({ authorization: `Bearer ${credential.token}` })), {
    tenantId: "tenant-italy",
    userId: "user-1",
    role: "editor",
    kind: "session",
    via: "mcp",
    mcpTokenId: "token-1",
    scopes: ["read", "propose"],
  });
  timestamp += MCP_CREDENTIAL_TTL_SECONDS * 1000 + 1000;
  assert.equal(auth.readSessionToken(credential.token), null);
});

test("an MCP credential needs the read scope and a token id", () => {
  const auth = createAuth({ enabled: true, tokenSecret: "signing-secret", tenantId: "tenant-france" });
  assert.throws(() => auth.issueMcpCredential({ tenantId: "t", userId: "u", tokenId: "k", scopes: ["propose"] }));
  assert.throws(() => auth.issueMcpCredential({ tenantId: "t", userId: "u", tokenId: "", scopes: ["read"] }));
});

test("application sessions never carry MCP fields and unknown audiences are refused", () => {
  const secret = "signing-secret";
  const auth = createAuth({ enabled: true, tokenSecret: secret, tenantId: "tenant-france" });
  const forge = (claims) => {
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60, tid: "t", uid: "u", role: "owner", ...claims })).toString("base64url");
    return `${payload}.${crypto.createHmac("sha256", secret).update(payload).digest("base64url")}`;
  };

  // Sessions émises avant l'ajout de `aud` : toujours lues comme sessions de l'application.
  assert.equal(auth.readSessionToken(forge({})).userId, "u");
  assert.equal(auth.readSessionToken(forge({ aud: "fiches-app" })).userId, "u");
  assert.equal(auth.readSessionToken(forge({ aud: "cookops" })), null);
  assert.equal(auth.readSessionToken(forge({ aud: "fiches-app", via: "mcp", tkn: "k", scp: ["read"] })), null);
  assert.equal(auth.readSessionToken(forge({ scp: ["read"] })), null);
  assert.equal(auth.readSessionToken(forge({ tkn: "k" })), null);
  assert.equal(auth.readSessionToken(forge({ aud: "fiches-api", tkn: "k", scp: ["read"] })), null);
  assert.equal(auth.readSessionToken(forge({ aud: "fiches-api", via: "mcp", scp: ["read"] })), null);
  assert.equal(auth.readSessionToken(forge({ aud: "fiches-api", via: "mcp", tkn: "k", scp: ["admin", "read"] })), null);
  assert.equal(auth.readSessionToken(forge({ aud: "fiches-api", via: "mcp", tkn: "k", scp: ["read"] })).via, "mcp");
});

test("a personal token sent directly to the API is refused", () => {
  const auth = createAuth({ enabled: true, tokenSecret: "signing-secret", tenantId: "tenant-france" });
  assert.equal(auth.requestAuth(requestWith({ authorization: "Bearer frm_abcdefghijklmnopqrstuvwxyz" })), null);
});
