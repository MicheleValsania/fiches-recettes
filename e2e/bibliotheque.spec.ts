import { expect, test } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

test("bibliothèque : chercher, trier, ouvrir une fiche et revenir sans perdre la recherche", async ({ page }) => {
  const account = await registerAccount("Bibliotheque");
  await setupCategories(account, [{ template: "restaurant" }]);
  const ids = ["55555555-5555-4555-8555-555555555551", "55555555-5555-4555-8555-555555555552", "55555555-5555-4555-8555-555555555553"];
  for (const [i, title] of ["Pesto rosso", "Pesto", "Bobun"].entries()) {
    await api("/fiches", { token: account.token, body: { id: ids[i], title, portions: 1, ingredients: [], steps: [] } });
  }
  await openApp(page, account);
  await page.getByRole("button", { name: "Bibliotheque fiches" }).click();

  const titles = page.locator(".library-index-row .library-title");
  await page.getByPlaceholder("Rechercher par titre...").fill("pesto");
  await page.locator(".library-actions select").selectOption("alphabetical");
  await expect(titles).toHaveText(["Pesto", "Pesto rosso"]);

  await titles.filter({ hasText: "Pesto rosso" }).click();
  await expect(page.getByPlaceholder("Ex: Risotto aux champignons")).toHaveValue("Pesto rosso");
  await page.getByRole("button", { name: "Bibliotheque fiches" }).click();
  await expect(page.getByPlaceholder("Rechercher par titre...")).toHaveValue("pesto");
  await expect(titles).toHaveText(["Pesto", "Pesto rosso"]);
});
