import { expect, test } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

test("fournisseurs : ajouter, chercher, ouvrir puis revenir sans perdre la recherche", async ({ page }) => {
  const account = await registerAccount("Fournisseurs");
  await setupCategories(account, [{ template: "restaurant" }]);
  await api("/suppliers", { token: account.token, body: { name: "Sysco" } });
  await openApp(page, account);
  await page.getByRole("button", { name: "Fournisseurs", exact: true }).click();

  await page.getByPlaceholder("Nouveau fournisseur...").fill("Tropézienne");
  await page.getByRole("button", { name: "Ajouter fournisseur" }).click();
  const cards = page.locator(".library-card--row");
  await expect(cards.filter({ hasText: "Tropézienne" })).toHaveCount(1);
  await expect(page.getByPlaceholder("Nouveau fournisseur...")).toHaveValue("");

  await page.getByPlaceholder("Rechercher fournisseur...").fill("trop");
  await expect(cards).toHaveCount(1);
  await cards.getByText("Tropézienne").click();
  await page.getByRole("button", { name: "Retour aux fournisseurs" }).click();
  await expect(page.getByPlaceholder("Rechercher fournisseur...")).toHaveValue("trop");
  await expect(cards).toHaveCount(1);
});
