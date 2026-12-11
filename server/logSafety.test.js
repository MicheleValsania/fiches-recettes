import assert from "node:assert/strict";
import test from "node:test";

import { isBodyParserError, redactSecrets, safeErrorSummary } from "./logSafety.js";

const TOKEN = "frm_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcd";

test("a body-parser error is summarised without the request body or its excerpt", () => {
  let parseError;
  try {
    JSON.parse(`{"token":"${TOKEN}"`);
  } catch (error) {
    parseError = error;
  }
  Object.assign(parseError, { type: "entity.parse.failed", status: 400, body: `{"token":"${TOKEN}"` });
  assert.equal(isBodyParserError(parseError), true);
  const summary = JSON.stringify(safeErrorSummary(parseError));
  assert.ok(!summary.includes(TOKEN.slice(4)), summary);
  assert.deepEqual(safeErrorSummary(parseError), { type: "entity.parse.failed", status: 400 });
});

test("other errors keep name, code and message, never detail, with tokens redacted", () => {
  const pgError = Object.assign(new Error(`failed for Bearer ${TOKEN}`), {
    code: "23505",
    detail: `Key (email)=(chef@example.test) already exists.`,
  });
  const summary = safeErrorSummary(pgError);
  assert.equal(summary.code, "23505");
  assert.equal(summary.detail, undefined);
  assert.ok(!JSON.stringify(summary).includes(TOKEN.slice(4)));
  assert.equal(redactSecrets(`x ${TOKEN} y`), "x frm_[redacted] y");
});
