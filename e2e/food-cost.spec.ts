import { expect, test } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

test("fournisseur, produit, fiche reliée : le food cost apparaît, une unité incompatible est expliquée", async ({ page }) => {
  const account = await registerAccount("Food cost");
  await setupCategories(account, [{ template: "restaurant" }]);
  await openApp(page, account);

  // Fournisseur et produit par l'interface.
  await page.getByRole("button", { name: "Fournisseurs" }).click();
  await page.getByPlaceholder("Nouveau fournisseur").fill("Primeur E2E");
  await page.getByRole("button", { name: "Ajouter le fournisseur" }).click();
  await page.getByText("Primeur E2E").first().click();
  await page.getByPlaceholder("Nom du produit", { exact: true }).fill("Crème liquide 35 %");
  await page.getByPlaceholder("Prix unitaire").first().fill("4.90");
  await page.locator(".supplier-add select").last().selectOption("l");
  await page.getByRole("button", { name: "Ajouter le produit" }).click();
  await expect(page.locator("input[value='Crème liquide 35 %']")).toHaveCount(1);

  // Fiche reliée au produit.
  await page.getByRole("button", { name: "Nouvelle fiche" }).click();
  await page.getByPlaceholder("Ex. : Risotto aux champignons").fill("Crème test");
  await page.getByPlaceholder("Ingrédient, comme dans la recette").first().fill("Crème");
  await page.getByPlaceholder("Quantité (ex. 250 g)").first().fill("500 ml");
  await page.getByPlaceholder("Fournisseur", { exact: true }).first().fill("Primeur E2E");
  await page.getByPlaceholder("Fournisseur", { exact: true }).first().blur();
  await page.getByPlaceholder("Produit du fournisseur").first().fill("Crème liquide 35 %");
  await page.getByPlaceholder("Produit du fournisseur").first().blur();
  await expect(page.locator(".foodcost-value")).toContainText("0.61"); // 0,5 l × 4,90 €/l = 2,45 €, pour 4 portions par défaut

  // Poids au lieu de volume : pas de coût, et la raison sous la ligne.
  await page.getByPlaceholder("Quantité (ex. 250 g)").first().fill("0,5 kg");
  await expect(page.locator(".ingredient-warning")).toContainText("unités incompatibles");

  // Enregistrée en base avec le lien vers le produit.
  await page.getByRole("button", { name: "Enregistrer" }).click();
  // L'enregistrement est asynchrone : on interroge l'API jusqu'à voir le lien.
  await expect
    .poll(async () => {
      const fiches = await api<Array<{ id: string; title: string }>>("/fiches", { token: account.token });
      const fiche = fiches.find((f) => f.title === "Crème test");
      if (!fiche) return "absente";
      const saved = await api<Record<string, unknown>>(`/fiches/${fiche.id}`, { token: account.token });
      return JSON.stringify(saved).includes('"supplierProductId":"') ? "reliée" : JSON.stringify((saved as { ingredients?: unknown }).ingredients);
    })
    .toBe("reliée");
});
