import assert from "node:assert/strict";
import test from "node:test";

import type { FicheTechnique, FoodSafety } from "../../src/types/fiche.ts";
import { allergenLabels, toggleAllergen, unknownAllergens } from "../../src/utils/allergens.ts";
import { buildExportEnvelopeV11 } from "../../src/utils/exportV11.ts";
import {
  analysisAdvised,
  foodSafetyIssues,
  newControl,
  newStorageRule,
  normalizeFoodSafety,
  reviewState,
  safetyFingerprint,
} from "../../src/utils/foodSafety.ts";
import { controlSummary, issueTexts } from "../../src/utils/foodSafetyText.ts";

const fiche = (foodSafety?: FoodSafety, extra: Partial<FicheTechnique> = {}): FicheTechnique => ({
  id: "0f1d3f0e-8c1b-4a55-9d55-0c5a4a1f0a11",
  title: "Tajine",
  portions: 10,
  allergens: ["Sulfites"],
  equipment: [],
  ingredients: [{ name: "agneau", qty: "2 kg" }],
  steps: ["Cuire"],
  foodSafety,
  createdAt: "2026-12-26T10:00:00.000Z",
  updatedAt: "2026-12-26T10:00:00.000Z",
  ...extra,
});
const codes = (f: FicheTechnique) => foodSafetyIssues(f).map((issue) => issue.code);

test("a dish served straight away needs nothing else", () => {
  assert.deepEqual(codes(fiche({ service: "immediate", controls: [], storage: [] })), []);
  assert.deepEqual(codes(fiche()), ["service"]);
});

test("a dish made in advance needs a duration and its origin", () => {
  assert.deepEqual(codes(fiche({ service: "advance", controls: [], storage: [] })), ["storage"]);
  assert.deepEqual(codes(fiche({ service: "advance", controls: [], storage: [newStorageRule()] })), ["storage_duration", "storage_source"]);
  const rule = { ...newStorageRule("VACUUM"), duration: "8", source: "pending" as const };
  assert.deepEqual(codes(fiche({ service: "advance", controls: [], storage: [rule] })), ["storage_pending"]);
  assert.deepEqual(codes(fiche({ service: "advance", controls: [], storage: [{ ...rule, source: "lab" }] })), []);
  assert.deepEqual(codes(fiche({ service: "advance", controls: [], storage: [{ ...rule, source: "lab", duration: "0" }] })), ["storage_duration"]);
});

test("cooking asks for the core temperature; low-temperature cooking also for bath and thickness", () => {
  const cooking = (patch: object) => codes(fiche({ service: "immediate", controls: [{ type: "cooking", ...patch }], storage: [] }));
  assert.deepEqual(cooking({}), ["cooking_temp"]);
  assert.deepEqual(cooking({ tempC: "environ 65" }), ["cooking_temp"]);
  assert.deepEqual(cooking({ tempC: "65,5" }), []);
  assert.deepEqual(cooking({ tempC: "65", lowTemp: true, bathTempC: "68" }), ["thickness"]);
});

test("a setting less strict than the reference asks for a reason", () => {
  const check = (control: object) =>
    codes(fiche({ service: "immediate", controls: [control as FoodSafety["controls"][number]], storage: [] }));
  assert.deepEqual(check(newControl("cooling")), []);
  assert.deepEqual(check({ ...newControl("cooling"), tempC: "10" }), ["control_reason"]);
  assert.deepEqual(check({ ...newControl("cooling"), tempC: "10", reason: "Grosse pièce" }), []);
  assert.deepEqual(check({ ...newControl("reheating"), tempC: "60" }), ["control_reason"]);
  const warm = { ...newStorageRule(), tempMaxC: "4", duration: "2", source: "guide" as const };
  assert.deepEqual(codes(fiche({ service: "advance", controls: [], storage: [warm] })), ["storage_reason"]);
});

test("raw fish needs its protection against parasites", () => {
  assert.deepEqual(codes(fiche({ service: "immediate", controls: [{ type: "raw_fish" }], storage: [] })), ["fish_proof"]);
});

test("more than three days on experience alone: advice, not a block", () => {
  const rule = { ...newStorageRule("VACUUM"), duration: "8", source: "experience" as const };
  assert.equal(analysisAdvised(rule), true);
  assert.equal(analysisAdvised({ ...rule, duration: "72", unit: "hours" }), false);
  assert.equal(analysisAdvised({ ...rule, source: "lab" }), false);
  assert.deepEqual(codes(fiche({ service: "advance", controls: [], storage: [rule] })), []);
});

test("changing the recipe or a control undoes the validation, a price or a supplier does not", () => {
  const safety: FoodSafety = { service: "immediate", controls: [newControl("cooling")], storage: [] };
  const base = fiche(safety);
  const validated = { ...base, validation: { validatedAt: base.createdAt, validatedBy: "Chef", fingerprint: safetyFingerprint(base) } };
  assert.equal(reviewState(base), "to_review");
  assert.equal(reviewState(validated), "validated");
  const priced = [{ name: "agneau", qty: "2 kg", unitPrice: 17, supplier: "Lerda", supplierProductId: "p1" }];
  assert.equal(reviewState({ ...validated, ingredients: priced }), "validated");
  const renamed: FicheTechnique = { ...validated, title: "Autre", notes: "x" };
  assert.equal(reviewState(renamed), "validated");
  assert.equal(reviewState({ ...validated, ingredients: [{ name: "agneau", qty: "3 kg" }] }), "changed");
  assert.equal(reviewState({ ...validated, steps: ["Cuire plus"] }), "changed");
  assert.equal(reviewState({ ...validated, allergens: [] }), "changed");
  assert.equal(reviewState({ ...validated, foodSafety: { ...safety, controls: [] } }), "changed");
});

test("unknown fields and types are dropped on import, the fingerprint stays the same", () => {
  assert.equal(normalizeFoodSafety("x"), undefined);
  const safety = normalizeFoodSafety({
    service: "nimporte",
    controls: [{ type: "cooking", tempC: 65, evil: 1 }, { type: "cooking" }, { type: "autre" }, null],
    storage: [{ mode: "FRESH", source: "ia", duration: "x".repeat(900) }, { mode: "?" }],
  });
  assert.deepEqual(safety?.service, "");
  assert.deepEqual(safety?.controls, [{ type: "cooking", tempC: "65" }]);
  assert.equal(safety?.storage.length, 1);
  assert.equal(safety?.storage[0].source, "");
  assert.equal(safety?.storage[0].duration.length, 300);
  const stored: FoodSafety = { service: "immediate", controls: [newControl("cooling")], storage: [] };
  assert.equal(safetyFingerprint(fiche(stored)), safetyFingerprint(fiche(JSON.parse(JSON.stringify(normalizeFoodSafety(stored))))));
});

test("old allergen texts are recognised, never rewritten silently", () => {
  assert.deepEqual(unknownAllergens(["poisson", "Poisson", "Solfiti", "Œufs", "A verifier", ""]), ["A verifier"]);
  assert.deepEqual(allergenLabels(["poisson", "Poisson", "Solfiti"], "fr"), ["Poissons", "Sulfites"]);
  assert.deepEqual(toggleAllergen(["poisson", "Poisson", "soja"], "fish"), ["soja"]);
  assert.deepEqual(toggleAllergen(["soja"], "milk"), ["soja", "Lait"]);
  assert.deepEqual(codes(fiche({ service: "immediate", controls: [], storage: [] }, { allergens: ["A verifier"] })), ["allergens"]);
});

test("sentences are readable in the three languages", () => {
  assert.equal(controlSummary(newControl("cooling"), "fr"), "Moins de 6 °C à cœur en 2 h.");
  assert.equal(controlSummary({ type: "cooking", tempC: "65", time: "10" }, "it"), "65 °C al cuore per 10 min.");
  const safety: FoodSafety = { service: "advance", controls: [], storage: [{ ...newStorageRule("VACUUM"), duration: "8", source: "pending" }] };
  assert.deepEqual(issueTexts(foodSafetyIssues(fiche(safety)), safety, "fr"), ["une durée validée (sous vide, au frais)"]);
});

test("the v1.1 export carries the new block and none of the old ones", () => {
  const safety: FoodSafety = {
    service: "advance",
    controls: [{ type: "cooking", tempC: "90" }],
    storage: [{ ...newStorageRule("VACUUM"), duration: "8", source: "lab", proof: "Labo 12/02" }],
  };
  const old = { haccpProfiles: [{}], storageProfiles: [{ id: "old" }], labelHints: { allergenManualText: "A verifier" } } as unknown as Partial<FicheTechnique>;
  const [exported] = buildExportEnvelopeV11([fiche(safety, old)], "fr").fiches;
  assert.equal(exported.label_hints, null);
  assert.deepEqual(exported.haccp_profiles, []);
  assert.deepEqual(exported.storage_profiles.map((p) => [p.id, p.mode, p.shelf_life.value, p.temp_range_c.max]), [["storage_1", "VACUUM", 8, 3]]);
  assert.equal(exported.food_safety?.controls[0].core_temp_c, 90);
  assert.equal(exported.food_safety?.shelf_life_sources[0].proof, "Labo 12/02");
  assert.equal(exported.review_status, "to_review");
});
