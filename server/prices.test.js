import assert from "node:assert/strict";
import test from "node:test";

import { normalizeName as appNormalizeName } from "../src/utils/nameMatch.ts";
import {
  convertUnitPrice,
  isFlaggedChange,
  normalizeCode,
  normalizeName,
  priceChangePct,
  validateServiceUpdate,
} from "./prices.js";

test("convertUnitPrice converts within the same dimension", () => {
  assert.equal(convertUnitPrice(12, "kg", "kg"), 12);
  assert.equal(convertUnitPrice(12, "kg", "g"), 0.012);
  assert.equal(convertUnitPrice(0.012, "g", "kg"), 12);
  assert.equal(convertUnitPrice(5, "l", "cl"), 0.05);
  assert.equal(convertUnitPrice(0.5, "cl", "l"), 50);
});

test("convertUnitPrice refuses incompatible units without pack information", () => {
  assert.equal(convertUnitPrice(12, "kg", "l"), null);
  assert.equal(convertUnitPrice(3, "pc", "kg"), null);
  assert.equal(convertUnitPrice(3, "kg", "pc"), null);
});

test("convertUnitPrice uses pack content for piece prices", () => {
  // 5 L bag of cream at 20 EUR -> 4 EUR per litre
  assert.equal(convertUnitPrice(20, "pc", "l", { qty: 5, unit: "l" }), 4);
  // 455 ml bottle at 3.64 EUR -> 8 EUR per litre
  assert.equal(convertUnitPrice(3.64, "pc", "l", { qty: 455, unit: "ml" }), 8);
  // 8 EUR per litre -> price of a 455 ml bottle
  assert.equal(convertUnitPrice(8, "l", "pc", { qty: 455, unit: "ml" }), 3.64);
  assert.equal(convertUnitPrice(20, "pc", "kg", { qty: 5, unit: "l" }), null);
});

test("convertUnitPrice rejects invalid amounts and units", () => {
  assert.equal(convertUnitPrice(0, "kg", "kg"), null);
  assert.equal(convertUnitPrice(-1, "kg", "kg"), null);
  assert.equal(convertUnitPrice("abc", "kg", "kg"), null);
  assert.equal(convertUnitPrice(5, "box", "kg"), null);
});

test("priceChangePct and threshold flagging", () => {
  assert.equal(priceChangePct(10, 11.5), 15);
  assert.equal(priceChangePct(10, 8), -20);
  assert.equal(priceChangePct(null, 8), null);
  assert.equal(priceChangePct(0, 8), null);
  assert.equal(isFlaggedChange(15, 15), true);
  assert.equal(isFlaggedChange(-20, 15), true);
  assert.equal(isFlaggedChange(14.99, 15), false);
  assert.equal(isFlaggedChange(null, 15), false);
});

test("normalizeCode ignores case and spaces", () => {
  assert.equal(normalizeCode(" AB 12 "), "ab12");
});

test("validateServiceUpdate checks required fields", () => {
  assert.equal(validateServiceUpdate({}).error, "invalid_ref");
  assert.equal(validateServiceUpdate({ ref: "a", unit: "kg" }).error, "invalid_unit_price");
  assert.equal(validateServiceUpdate({ ref: "a", unit_price: 2, unit: "box" }).error, "invalid_unit");
  assert.equal(
    validateServiceUpdate({ ref: "a", unit_price: 2, unit: "kg", effective_date: "2026-13-40" }).error,
    "invalid_effective_date"
  );
  const ok = validateServiceUpdate({
    ref: "line-1",
    unit_price: "4.5",
    unit: "KG",
    effective_date: "2026-12-01",
    supplier_code: "B01",
  });
  assert.equal(ok.error, undefined);
  assert.equal(ok.value.unitPrice, 4.5);
  assert.equal(ok.value.unit, "kg");
  assert.equal(ok.value.supplierCode, "B01");
});

test("the server compares names with the application's normalizeName (one rule everywhere)", () => {
  for (const name of ["Crème 35%", "  Crème   liquide 35 % ", "Œufs plein air – plateau de 30", "Metro Cash & Carry", "A.E.M. SRL"]) {
    assert.equal(normalizeName(name), appNormalizeName(name), name);
  }
  assert.equal(normalizeName("Crème 35%"), normalizeName("crème 35 %"));
  assert.equal(normalizeName("Metro Cash & Carry"), normalizeName("metro cash carry"));
  // Valeurs absentes (lignes de base ou de CookOps) : chaîne vide, pas d'exception.
  assert.equal(normalizeName(null), "");
  assert.equal(normalizeName(undefined), "");
});
