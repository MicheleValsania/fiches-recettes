import { expect, test } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

test("renommer une catégorie dans Paramètres met à jour ses fiches", async ({ page }) => {
  const account = await registerAccount("Paramètres");
  await setupCategories(account, [{ template: "restaurant" }]);
  const categories = await api<Array<{ id: string; displayName: string }>>("/categories", { token: account.token });
  const entree = categories.find((c) => c.displayName === "Entrée")!;
  const id = crypto.randomUUID();
  await api("/fiches", {
    token: account.token,
    body: {
      id, title: "Velouté", portions: 4, category: "Entrée", categoryId: entree.id,
      ingredients: [], steps: [], allergens: [], equipment: [],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    },
  });
  await openApp(page, account);

  await page.getByRole("button", { name: "Paramètres" }).click();
  const field = page.locator(".settings-categories input[value='Entrée']");
  await field.fill("Entrées froides");
  await field.blur();
  await expect(page.locator(".settings-message")).toContainText("1 fiche");

  const fiche = await api<{ category: string }>(`/fiches/${id}`, { token: account.token });
  expect(fiche.category).toBe("Entrées froides");
});

test("« Paramètres » apparaît même si la première lecture des réglages échoue", async ({ page }) => {
  const account = await registerAccount("Réseau instable");
  await setupCategories(account, [{ template: "restaurant" }]);
  let blocked = true;
  await page.route("**/api/settings", (route) => (blocked ? route.abort() : route.continue()));
  await openApp(page, account);
  const settings = page.getByRole("button", { name: "Paramètres", exact: true });
  await expect(settings).toHaveCount(0);
  blocked = false;
  await expect(settings).toBeVisible({ timeout: 15_000 });
});
