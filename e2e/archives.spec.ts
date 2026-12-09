import { expect, test } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

test("archiver une fiche, la retrouver dans les archives, la restaurer", async ({ page }) => {
  const account = await registerAccount("Archives");
  await setupCategories(account, [{ template: "restaurant" }]);
  await api("/fiches", {
    token: account.token,
    body: { id: "44444444-4444-4444-8444-444444444444", title: "Bobun", portions: 1, ingredients: [], steps: [] },
  });
  await openApp(page, account);
  await page.getByRole("button", { name: "Bibliotheque fiches" }).click();

  const row = page.locator(".library-index-row", { hasText: "Bobun" });
  await row.getByRole("button", { name: "Archiver" }).click();
  await expect(page.getByText("« Bobun » archivée.")).toBeVisible();
  await expect(page.locator(".library-index-row", { hasText: "Bobun" })).toHaveCount(0);

  await page.getByRole("button", { name: "Archives" }).click();
  await expect(page.getByRole("heading", { name: "Fiches archivées" })).toBeVisible();
  await page.locator(".library-index-row", { hasText: "Bobun" }).getByRole("button", { name: "Restaurer" }).click();
  await expect(page.getByText("Aucune fiche archivée.")).toBeVisible();

  await page.getByRole("button", { name: "Fiches actives" }).click();
  await expect(page.locator(".library-index-row", { hasText: "Bobun" })).toHaveCount(1);
});
