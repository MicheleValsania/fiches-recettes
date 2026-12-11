import assert from "node:assert/strict";
import test from "node:test";

import { asyncRoute, isTransientDatabaseError, sendError } from "./http.js";

test("asyncRoute forwards rejected promises to Express error handling", async () => {
  const expected = new Error("database unavailable");
  let forwarded = null;
  const wrapped = asyncRoute(async () => {
    throw expected;
  });

  wrapped({}, {}, (error) => {
    forwarded = error;
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(forwarded, expected);
});


function fakeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    set(name, value) {
      this.headers[name] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test("sendError writes the single error shape, optional fields only when given", () => {
  const plain = sendError(fakeResponse(), 404, "not_found", "Fiche not found");
  assert.equal(plain.statusCode, 404);
  assert.deepEqual(plain.body, { ok: false, code: "not_found", message: "Fiche not found", retryable: false });

  const full = sendError(fakeResponse(), 429, "rate_limited", "Too many attempts.", {
    retryable: true,
    details: { scope: "exchange" },
    hint: "Wait before retrying.",
    retryAfterSeconds: 30,
  });
  assert.equal(full.headers["Retry-After"], "30");
  assert.deepEqual(full.body, {
    ok: false,
    code: "rate_limited",
    message: "Too many attempts.",
    retryable: true,
    details: { scope: "exchange" },
    hint: "Wait before retrying.",
    retry_after: 30,
  });
});

test("database connectivity errors are recognised as transient", () => {
  assert.equal(isTransientDatabaseError(Object.assign(new Error("x"), { code: "ECONNREFUSED" })), true);
  assert.equal(isTransientDatabaseError(Object.assign(new Error("x"), { code: "57P01" })), true);
  assert.equal(isTransientDatabaseError(new Error("Connection terminated unexpectedly")), true);
  assert.equal(isTransientDatabaseError(Object.assign(new Error("dup"), { code: "23505" })), false);
});
