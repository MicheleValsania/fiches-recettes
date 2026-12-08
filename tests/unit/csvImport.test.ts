import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { detectDelimiter, parseSupplierCsv } from "../../src/utils/csvImport.ts";

test("detects the French Excel separator", () => {
  assert.equal(detectDelimiter("Fournisseur;Produit;Prix\nMetro;Crème;4,90"), ";");
  assert.equal(detectDelimiter("Supplier,Product,Price\nMetro,Cream,4.90"), ",");
  assert.equal(detectDelimiter('"Fournisseur, ville";Produit\n'), ";");
});

test("reads a semicolon file with decimal commas", () => {
  const items = parseSupplierCsv(
    "Fournisseur;Produit;Code fournisseur;Prix origine;Unité origine;Prix unitaire;Unité\n" +
      "Metro;Crème 5 L;123;24,50;pc;4,90;l\n"
  );
  assert.deepEqual(items, [
    {
      supplier: "Metro",
      product: "Crème 5 L",
      supplierCode: "123",
      sourcePrice: 24.5,
      sourceUnit: "pc",
      unitPrice: 4.9,
      unit: "l",
    },
  ]);
});

test("the downloadable template imports every row", () => {
  const text = fs.readFileSync("public/modeles/modele-tarif-fournisseur.csv", "utf8");
  const items = parseSupplierCsv(text);
  assert.equal(items.length, 4);
  assert.deepEqual(
    items.map((item) => [item.unitPrice, item.unit]),
    [
      [4.9, "l"],
      [6.4, "kg"],
      [0.33, "pc"],
      [3.8, "kg"],
    ]
  );
  assert.equal(items[0].sourcePrice, 24.5);
  assert.equal(items[3].supplierCode, undefined);
});
