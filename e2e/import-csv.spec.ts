import { expect, test } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

test("import CSV d'un tarif : fournisseur existant reconnu, nouveau fournisseur créé", async ({ page }) => {
  const account = await registerAccount("Import CSV");
  await setupCategories(account, [{ template: "restaurant" }]);
  const sysco = await api<{ id: string }>("/suppliers", { token: account.token, body: { name: "Sysco" } });
  await api(`/suppliers/${sysco.id}/products`, { token: account.token, body: { name: "Basilic botte", unitPrice: 0.85, unit: "pc", supplierCode: "B1" } });
  await openApp(page, account);
  await page.getByRole("button", { name: "Fournisseurs", exact: true }).click();

  const csv = [
    "Fournisseur;Produit;Code fournisseur;Prix origine;Unité origine;Prix unitaire;Unité",
    "SYSCO;basilic botte;;;;0,95;",
    "Primeur;Thym citronné;T1;;;12;kg",
  ].join("\n");
  await page.locator('input[type=file][accept=".csv,text/csv"]').setInputFiles({ name: "tarif.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(page.getByText("Import terminé : 2 produits (2 fournisseurs).")).toBeVisible();

  const suppliers = await api<Array<{ id: string; name: string }>>("/suppliers", { token: account.token });
  expect(suppliers.map((s) => s.name).filter((n) => !/exemple/i.test(n)).sort()).toEqual(["Primeur", "Sysco"]); // + fournisseur d'exemple
  const basil = (await api<Array<{ name: string; unitPrice: string | number; unit: string; supplierCode: string }>>(`/suppliers/${sysco.id}/products`, { token: account.token }))[0];
  expect([basil.name, Number(basil.unitPrice), basil.unit, basil.supplierCode]).toEqual(["Basilic botte", 0.95, "pc", "B1"]);
});
