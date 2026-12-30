import { expect, test } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

test("fiche fournisseur : ajouter un produit, corriger son prix, chercher", async ({ page }) => {
  const account = await registerAccount("Fiche fournisseur");
  await setupCategories(account, [{ template: "restaurant" }]);
  const supplier = await api<{ id: string }>("/suppliers", { token: account.token, body: { name: "Primeur" } });
  await api(`/suppliers/${supplier.id}/products`, { token: account.token, body: { name: "Thym citronné", unitPrice: 12, unit: "kg" } });
  await openApp(page, account);
  await page.getByRole("button", { name: "Fournisseurs", exact: true }).click();
  await page.locator(".library-card--row").getByText("Primeur").click();

  const form = page.locator(".supplier-add");
  await form.getByPlaceholder("Code fournisseur").fill("BAS-01");
  await form.getByPlaceholder("Nom du produit").fill("Basilic botte");
  await form.getByPlaceholder("Prix unitaire").fill("0.85");
  await form.locator("select").nth(1).selectOption("pc");
  await form.getByRole("button", { name: "Ajouter le produit" }).click();
  await expect(form.getByPlaceholder("Nom du produit")).toHaveValue("");

  const basil = page.locator(".supplier-product", { has: page.locator('input[value="Basilic botte"]') });
  await expect(basil.locator('input[placeholder="Code fournisseur"]')).toHaveValue("BAS-01");
  await basil.getByPlaceholder("Prix", { exact: true }).fill("0.95");
  await basil.getByPlaceholder("Prix", { exact: true }).blur();
  await expect(page.getByText("Prix mis à jour dans le tarif.")).toBeVisible();
  await expect
    .poll(async () => {
      const products = await api<Array<{ name: string; unitPrice: number | string }>>(`/suppliers/${supplier.id}/products`, { token: account.token });
      return Number(products.find((p) => p.name === "Basilic botte")?.unitPrice);
    })
    .toBe(0.95);

  await page.getByPlaceholder("Rechercher un produit…").fill("thym");
  await expect(page.locator(".supplier-product")).toHaveCount(1);
  await expect(page.locator(".missing-codes-hint")).toBeVisible(); // le thym n'a pas de code
});
