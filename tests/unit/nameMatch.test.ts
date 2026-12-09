import assert from "node:assert/strict";
import test from "node:test";

import { findMatch, looksSimilar, normalizeName, sameName, supplierKey } from "../../src/utils/nameMatch.ts";

test("supplier keys ignore case, accents, punctuation and legal forms", () => {
  assert.equal(supplierKey("AEM srl"), "aem");
  assert.equal(supplierKey("A.E.M. SRL"), "aem");
  assert.equal(supplierKey("Boucherie Dupré SARL"), "boucherie dupre");
  assert.equal(supplierKey("Metro"), "metro");
  assert.equal(normalizeName("  Crème   35 % "), "creme 35");
});

test("the same supplier written differently is recognised without asking", () => {
  assert.ok(sameName("AEM", "AEM srl", "supplier"));
  assert.ok(sameName("a.e.m.", "AEM S.R.L.", "supplier"));
  assert.ok(sameName("metro", "METRO", "supplier"));
  assert.ok(!sameName("AEM", "AEG", "supplier"));
  // Pour un produit, la forme juridique n'a pas de sens : « sa » reste un mot.
  assert.ok(!sameName("Farine T55", "Farine T65", "product"));
});

test("close names are flagged, different ones are not", () => {
  assert.ok(looksSimilar("Metro", "Metro Cash & Carry", "supplier"));
  assert.ok(looksSimilar("ATS Viandes", "ats", "supplier") === false); // « ats » trop court pour un mot commun
  assert.ok(looksSimilar("Boucherie Dupré", "Dupré", "supplier"));
  assert.ok(looksSimilar("Crème liquide 35 %", "Crème liquide 35 % – bidon 5 L", "product"));
  assert.ok(!looksSimilar("Pomona", "Metro", "supplier"));
  assert.ok(!looksSimilar("Sel", "Sel fin", "product")); // mots trop courts
});

test("findMatch prefers an identical name over a similar one", () => {
  const items = [{ name: "Metro Cash & Carry" }, { name: "AEM srl" }];
  assert.deepEqual(findMatch("aem", items, "supplier"), { item: items[1], exact: true });
  assert.deepEqual(findMatch("Metro", items, "supplier"), { item: items[0], exact: false });
  assert.equal(findMatch("Pomona", items, "supplier"), null);
});
