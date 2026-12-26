import assert from "node:assert/strict";
import test from "node:test";

import { mcpAccessError } from "./mcpTokens.js";

test("an MCP credential reads only the listed resources", () => {
  const read = ["read"];
  for (const [method, path] of [
    ["GET", "/fiches"],
    ["GET", "/fiches/abc"],
    ["HEAD", "/fiches/abc"],
    ["GET", "/fiches/abc/costing"],
    ["POST", "/costing/preview"],
    ["GET", "/suppliers"],
    ["GET", "/suppliers/s1/products"],
    ["GET", "/suppliers/s1/products/p1/price-history"],
    ["GET", "/price-changes"],
    ["GET", "/categories"],
    ["GET", "/sites"],
    ["GET", "/products"],
    ["GET", "/products/p1/price-history"],
    ["POST", "/costing/impact"],
    ["POST", "/orders/build-list"],
  ]) {
    assert.equal(mcpAccessError(method, path, read), null, `${method} ${path}`);
  }
  for (const path of ["/members", "/audit", "/account/mcp-tokens", "/settings", "/onboarding", "/integration/catalog"]) {
    assert.equal(mcpAccessError("GET", path, read)?.code, "forbidden", path);
  }
});

test("the scope wins over the role: no direct write through MCP", () => {
  assert.equal(mcpAccessError("POST", "/fiches", ["read"]).code, "scope_missing");
  assert.equal(mcpAccessError("DELETE", "/fiches/abc", ["read"]).code, "scope_missing");
  assert.equal(mcpAccessError("POST", "/fiches", ["read", "propose"]).code, "forbidden");
  // Une IA ne valide jamais une fiche : c'est l'accord d'une personne.
  assert.equal(mcpAccessError("POST", "/fiches/f1/validate", ["read", "propose"]).code, "forbidden");
  assert.equal(mcpAccessError("POST", "/account/mcp-tokens", ["read", "propose"]).code, "forbidden");
  // Proposer et suivre ses propositions, avec le bon scope ; décider, jamais.
  assert.equal(mcpAccessError("POST", "/proposals", ["read", "propose"]), null);
  assert.equal(mcpAccessError("GET", "/proposals/p1", ["read", "propose"]), null);
  assert.equal(mcpAccessError("POST", "/proposals", ["read"]).code, "scope_missing");
  assert.equal(mcpAccessError("POST", "/proposals/p1/approve", ["read", "propose"]).code, "forbidden");
  assert.equal(mcpAccessError("POST", "/proposals/p1/reject", ["read", "propose"]).code, "forbidden");
  assert.equal(mcpAccessError("GET", "/fiches", []).code, "scope_missing");
});

test("deny by default: variants of an allowed path are refused, not normalised", () => {
  for (const [method, path] of [
    ["GET", "/fiches/"],
    ["GET", "/FICHES"],
    ["GET", "//fiches"],
    ["GET", "/fiches/abc/costing/"],
    ["GET", "/fiches/abc/other"],
    ["GET", "/suppliers/s1/products/p1"],
    ["PUT", "/fiches/abc"],
    ["PATCH", "/fiches/abc/archive"],
    ["OPTIONS", "/fiches"],
    ["GET", "/costing/preview"],
    ["POST", "/fiches/abc/costing"],
  ]) {
    assert.notEqual(mcpAccessError(method, path, ["read", "propose"]), null, `${method} ${path}`);
  }
});
