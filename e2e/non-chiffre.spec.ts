import { expect, test } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

test("cocher « Non chiffré » sur l'eau rend le coût complet", async ({ page }) => {
  const account = await registerAccount("Non chiffre");
  await setupCategories(account, [{ template: "restaurant" }]);
  const supplier = await api<{ id: string }>("/suppliers", { token: account.token, body: { name: "Primeur" } });
  await api(`/suppliers/${supplier.id}/products`, {
    token: account.token,
    body: { name: "Huile d'olive", unitPrice: 10, unit: "l" },
  });
  await openApp(page, account);

  await page.getByRole("button", { name: "Nouvelle fiche" }).click();
  await page.getByPlaceholder("Ex: Risotto aux champignons").fill("Riz test");
  await page.getByPlaceholder("Ingredient (texte recette)").first().fill("Huile");
  await page.getByPlaceholder("Quantite").first().fill("100 ml");
  await page.getByPlaceholder("Fournisseur", { exact: true }).first().fill("Primeur");
  await page.getByPlaceholder("Fournisseur", { exact: true }).first().blur();
  await page.getByPlaceholder("Produit fournisseur").first().fill("Huile d'olive");
  await page.getByPlaceholder("Produit fournisseur").first().blur();

  await page.getByRole("button", { name: "+ Ajouter ingredient" }).click();
  await page.getByPlaceholder("Ingredient (texte recette)").nth(1).fill("Eau");
  await page.getByPlaceholder("Quantite").nth(1).fill("1 l");
  await expect(page.getByText("Coût partiel · 1/2 ingrédients")).toBeVisible();

  await page.getByLabel("Non chiffré").nth(1).check();
  await expect(page.getByText(/Coût partiel/)).toHaveCount(0);
  await expect(page.locator(".foodcost-value")).toContainText("0.25"); // 0,1 l × 10 €/l, 4 portions
});
