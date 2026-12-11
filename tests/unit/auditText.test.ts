import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

import { auditCopies, describeAuditEntry, type AuditEntry } from "../../src/utils/auditText.ts";

const entry = (action: string, extra: Partial<AuditEntry> = {}): AuditEntry => ({
  id: "1",
  occurredAt: "2026-12-10T10:00:00.000Z",
  actorKind: "user",
  actorLabel: "Michele",
  action,
  targetType: null,
  targetId: null,
  targetLabel: null,
  details: {},
  ...extra,
});

test("every action written by the server has a label in fr, it and en", () => {
  const files = readdirSync("server").filter((file) => file.endsWith(".js") && !file.includes(".test."));
  const actions = new Set<string>();
  for (const file of files) {
    const text = readFileSync(`server/${file}`, "utf8");
    // audit(req)(client, "x.y"…), auditFor(…)(client, "x.y"…), action: "x.y"
    for (const match of text.matchAll(/(?:\(client, |action: )"([a-z_]+\.[a-z_]+)"/g)) actions.add(match[1]);
    for (const match of text.matchAll(/\? "([a-z_]+\.[a-z_]+)" : "([a-z_]+\.[a-z_]+)"/g)) {
      actions.add(match[1]);
      actions.add(match[2]);
    }
  }
  assert.ok(actions.size >= 20, `only ${actions.size} actions found`);
  for (const lang of ["fr", "it", "en"] as const) {
    const missing = [...actions].filter((action) => !auditCopies[lang].actions[action]);
    assert.deepEqual(missing, [], lang);
  }
});

test("audit lines read as sentences", () => {
  const fr = auditCopies.fr;
  assert.equal(
    describeAuditEntry(entry("member.role_changed", { targetLabel: "lea@bistrot.fr", details: { from: "editor", to: "viewer" } }), fr),
    "Rôle de lea@bistrot.fr : rédacteur → lecture seule"
  );
  assert.equal(
    describeAuditEntry(
      entry("price.changed", {
        targetLabel: "Beurre",
        details: { supplier: "Metro", from: 9, fromUnit: "kg", to: 9.6, toUnit: "kg", source: "csv" },
      }),
      fr
    ),
    "Prix de Beurre (Metro) : € 9.00 / kg → € 9.60 / kg (import CSV)"
  );
  assert.equal(
    describeAuditEntry(entry("price.synced", { actorKind: "service", details: { received: 12, updated: 10 } }), auditCopies.it),
    "Prezzi ricevuti da CookOps: 10 aggiornati su 12"
  );
  // Code inconnu (serveur plus récent que l'interface) : affiché tel quel.
  assert.equal(describeAuditEntry(entry("autre.chose"), fr), "autre.chose");
});

test("AI connection lines name the access granted", () => {
  const created = entry("mcp_token.created", { targetLabel: "Claude cuisine", details: { scopes: ["read", "propose"] } });
  assert.equal(describeAuditEntry(created, auditCopies.fr), "Connexion IA créée : Claude cuisine (lecture + propositions)");
  assert.equal(
    describeAuditEntry({ ...created, details: { scopes: ["read"] } }, auditCopies.it),
    "Connessione IA creata: Claude cuisine (lettura)"
  );
});
