import assert from "node:assert/strict";
import test from "node:test";

import { readConfig } from "../src/config.js";
import { createFichesApi } from "../src/fichesApi.js";

const TOKEN = `frm_${"a".repeat(43)}`;
const SECRET = "s".repeat(40);

function fakeFiches({ fichesStatus = 200 } = {}) {
  const calls = [];
  let now = Date.parse("2026-12-11T12:00:00Z");
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, headers: init.headers ?? {}, body: init.body });
    const json = (status, payload) => new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
    if (url.endsWith("/mcp/exchange")) {
      return json(200, {
        ok: true,
        access_token: `credential-${calls.length}`,
        expires_at: new Date(now + 300_000).toISOString(),
        scopes: ["read"],
        role: "owner",
      });
    }
    if (fichesStatus !== 200) return json(fichesStatus, { ok: false, code: "unauthorized", message: "x", retryable: false });
    return json(200, []);
  };
  return { calls, fetchImpl, advance: (ms) => (now += ms), now: () => now };
}

test("the personal token goes only to /mcp/exchange; other routes get the internal credential", async () => {
  const fake = fakeFiches();
  const api = createFichesApi({ apiUrl: "https://api.test/api", serverSecret: SECRET, fetchImpl: fake.fetchImpl, now: fake.now });
  const client = api.forToken(TOKEN);
  await client.get("/fiches");
  await client.get("/suppliers");

  const exchanges = fake.calls.filter((entry) => entry.url.endsWith("/mcp/exchange"));
  assert.equal(exchanges.length, 1, "credential en cache");
  assert.equal(exchanges[0].headers["X-MCP-Server-Secret"], SECRET);
  assert.ok(exchanges[0].body.includes(TOKEN));
  for (const entry of fake.calls.filter((item) => !item.url.endsWith("/mcp/exchange"))) {
    assert.equal(entry.headers.Authorization, "Bearer credential-1");
    assert.ok(!JSON.stringify(entry).includes(TOKEN), "pas de transmission du jeton");
    assert.equal(entry.headers["X-MCP-Server-Secret"], undefined, "le secret ne part que vers l'échange");
  }

  // 30 s avant l'expiration, nouvel échange.
  fake.advance(280_000);
  await client.get("/fiches");
  assert.equal(fake.calls.filter((entry) => entry.url.endsWith("/mcp/exchange")).length, 2);
});

test("a 401 from the API drops the cached credential; an unreachable API is retryable", async () => {
  const fake = fakeFiches({ fichesStatus: 401 });
  const api = createFichesApi({ apiUrl: "https://api.test/api", serverSecret: SECRET, fetchImpl: fake.fetchImpl, now: fake.now });
  assert.equal(api.cacheSize(), 0);
  const result = await api.forToken(TOKEN).get("/fiches");
  assert.equal(result.code, "unauthorized");
  assert.equal(api.cacheSize(), 0);

  const down = createFichesApi({
    apiUrl: "https://api.test/api",
    serverSecret: SECRET,
    fetchImpl: async () => {
      throw new Error("ECONNREFUSED");
    },
  });
  const unreachable = await down.credentialFor(TOKEN);
  assert.equal(unreachable.code, "upstream_unavailable");
  assert.equal(unreachable.retryable, true);
});

test("configuration is refused without API URL or a long secret, and http only on localhost", () => {
  assert.equal(readConfig({}).problems.length, 2);
  assert.equal(readConfig({ FICHES_API_URL: "http://fiches.example/api", MCP_SERVER_SECRET: SECRET }).problems.length, 1);
  assert.deepEqual(readConfig({ FICHES_API_URL: "http://127.0.0.1:3001/api/", MCP_SERVER_SECRET: SECRET }).problems, []);
  assert.equal(readConfig({ FICHES_API_URL: "https://x/api/", MCP_SERVER_SECRET: SECRET }).config.apiUrl, "https://x/api");
});
