import { z } from "zod";

// Commun aux outils de lecture (tools.js) et de proposition (proposalTools.js).

export const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const id = (label) => z.string().trim().min(1).max(100).describe(label);

export function ok(data) {
  return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
}

export function fail(error) {
  const { status: _status, ...payload } = error;
  return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload, isError: true };
}
