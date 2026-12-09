import assert from "node:assert/strict";
import test from "node:test";

import { importSupplierCsvItems, mergeCsvRows, readFileText } from "../../src/utils/supplierCsvImport.ts";

type S = { id: string; name: string };
type P = { id: string; name: string; supplierCode: string | null; sourcePrice: number | null; sourceUnit: string | null; unitPrice: number | null; unit: string | null };

function fakeApi(suppliers: S[], products: Record<string, P[]>, answers: boolean[] = []) {
  const calls = { suppliersCreated: [] as string[], saved: [] as Array<[string, string, string | null, number | null, string | null]>, questions: [] as string[] };
  let nextId = 1;
  return {
    calls,
    deps: {
      listSuppliers: async () => suppliers,
      listSupplierProducts: async (id: string) => products[id] ?? [],
      upsertSupplier: async (name: string) => {
        calls.suppliersCreated.push(name);
        const s = { id: `new-${nextId++}`, name };
        suppliers.push(s);
        return s;
      },
      upsertSupplierProduct: async (supplierId: string, name: string, code: string | null, _sp: number | null, _su: string | null, price: number | null, unit: string | null) => {
        calls.saved.push([supplierId, name, code, price, unit]);
        return { id: `${supplierId}:${name}`, name, supplierCode: code, sourcePrice: null, sourceUnit: null, unitPrice: price, unit };
      },
      confirm: (message: string) => {
        calls.questions.push(message);
        return answers.shift() ?? false;
      },
    },
  };
}

test("rows for the same product are merged, later values winning", () => {
  const merged = mergeCsvRows([
    { supplier: "Sysco", product: "Basilic", unitPrice: 1, unit: "pc" },
    { supplier: "SYSCO", product: "basilic", supplierCode: "B1", unitPrice: 2 },
    { supplier: "Sysco", product: "Thym", unitPrice: 3, unit: "kg" },
  ]);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged[0], { supplier: "Sysco", product: "Basilic", supplierCode: "B1", sourcePrice: undefined, sourceUnit: undefined, unitPrice: 2, unit: "pc" });
});

test("existing supplier and product names are reused; missing values keep the catalog ones", async () => {
  const { deps, calls } = fakeApi(
    [{ id: "s1", name: "Sysco" }],
    { s1: [{ id: "p1", name: "Basilic botte", supplierCode: "B1", sourcePrice: null, sourceUnit: null, unitPrice: 0.85, unit: "pc" }] }
  );
  const result = await importSupplierCsvItems(
    [
      { supplier: "sysco", product: "BASILIC BOTTE", unitPrice: 0.95 },
      { supplier: "Primeur", product: "Thym", unitPrice: 12, unit: "kg" },
    ],
    deps,
    "fr"
  );
  assert.deepEqual(result, { imported: 2, suppliers: 2, notes: "" });
  assert.deepEqual(calls.suppliersCreated, ["Primeur"]);
  assert.deepEqual(calls.saved, [
    ["s1", "Basilic botte", "B1", 0.95, "pc"],
    ["new-1", "Thym", null, 12, "kg"],
  ]);
  assert.equal(calls.questions.length, 0);
});

test("a similar supplier name is asked once, and the answer is followed", async () => {
  const { deps, calls } = fakeApi([{ id: "s1", name: "AEM srl" }], {}, [true, false]);
  await importSupplierCsvItems(
    [
      { supplier: "AEM", product: "Burrata", unitPrice: 2, unit: "pc" },
      { supplier: "AEM", product: "Speck", unitPrice: 10, unit: "kg" },
    ],
    deps,
    "fr"
  );
  assert.equal(calls.questions.length, 2); // ressemblant ? puis « pour tous » ?
  assert.deepEqual(calls.suppliersCreated, []);
  assert.deepEqual(calls.saved.map(([s]) => s), ["s1", "s1"]);
});

test("Windows-1252 files from Excel are decoded", async () => {
  const latin1 = new Blob([new Uint8Array([0x63, 0x72, 0xe8, 0x6d, 0x65])]); // « crème » en Windows-1252
  assert.equal(await readFileText(latin1), "crème");
  assert.equal(await readFileText(new Blob(["crème"])), "crème");
});
