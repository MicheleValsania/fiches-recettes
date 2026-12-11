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
  assert.equal(mcpAccessError("POST", "/account/mcp-tokens", ["read", "propose"]).code, "forbidden");
  assert.equal(mcpAccessError("GET", "/fiches", []).code, "scope_missing");
});
