import assert from "node:assert/strict";
import test from "node:test";

import { createSessionValidator, effectiveScopes } from "./sessionAccess.js";

const personalSession = {
  tenantId: "tenant-france",
  userId: "user-1",
  role: "owner",
  kind: "session",
};

test("personal sessions are validated against the exact tenant membership", async () => {
  const checked = [];
  const validate = createSessionValidator(async (identity) => {
    checked.push(identity);
    return identity.tenantId === "tenant-france" ? { active: true, role: "editor" } : null;
  });

  assert.deepEqual(await validate(personalSession), { ...personalSession, role: "editor" });
  assert.deepEqual(checked, [{ userId: "user-1", tenantId: "tenant-france" }]);
  assert.equal(await validate({ ...personalSession, tenantId: "tenant-italy" }), null);
});

test("disabled users and removed memberships revoke an existing session", async () => {
  const disabled = createSessionValidator(async () => ({ active: false, role: "owner" }));
  const removed = createSessionValidator(async () => null);

  assert.equal(await disabled(personalSession), null);
  assert.equal(await removed(personalSession), null);
});

test("legacy and service contexts do not require a personal membership", async () => {
  const validate = createSessionValidator(async () => {
    throw new Error("membership lookup should not run");
  });
  const legacy = { tenantId: "tenant-france", userId: null, role: "owner", kind: "session" };
  const service = { tenantId: "tenant-france", userId: null, role: "service", kind: "service" };

  assert.equal(await validate(legacy), legacy);
  assert.equal(await validate(service), service);
});


const mcpSession = {
  tenantId: "tenant-france",
  userId: "user-1",
  role: "owner",
  kind: "session",
  via: "mcp",
  mcpTokenId: "token-1",
  scopes: ["read", "propose"],
};

test("an MCP credential is valid only while its personal token is", async () => {
  const membership = async () => ({ active: true, role: "editor" });
  const active = createSessionValidator(membership, async () => ({ active: true, scopes: ["read", "propose"] }));
  const revoked = createSessionValidator(membership, async () => null);
  const noLookup = createSessionValidator(membership);

  assert.deepEqual(await active(mcpSession), { ...mcpSession, role: "editor" });
  assert.equal(await revoked(mcpSession), null);
  assert.equal(await noLookup(mcpSession), null);
  assert.equal(await active({ ...mcpSession, userId: null }), null);
});

test("a viewer's MCP credential keeps only the read scope", async () => {
  const validate = createSessionValidator(
    async () => ({ active: true, role: "viewer" }),
    async () => ({ active: true, scopes: ["read", "propose"] })
  );
  assert.deepEqual((await validate(mcpSession)).scopes, ["read"]);
  assert.deepEqual(effectiveScopes(["read", "propose", "admin"], "editor"), ["read", "propose"]);
});
