import { expect, test } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

test("l'écran Produits liste tous les produits et filtre par produit ou fournisseur", async ({ page }) => {
  const account = await registerAccount("Produits");
  await setupCategories(account, [{ template: "restaurant" }]);
  for (const [supplier, product, price] of [["Primeur", "Basilic botte", 0.85], ["Sysco", "Pignon de pin", 33.15]] as const) {
    const s = await api<{ id: string }>("/suppliers", { token: account.token, body: { name: supplier } });
    await api(`/suppliers/${s.id}/products`, { token: account.token, body: { name: product, unitPrice: price, unit: "kg" } });
  }
  await openApp(page, account);
  await page.getByRole("button", { name: "Produits", exact: true }).click();

  const rows = page.locator(".product-index-row:not(.product-index-row--header)");
  await expect(rows.filter({ hasText: "Basilic botte" })).toContainText("0.85 kg");
  await expect(rows.filter({ hasText: "Pignon de pin" })).toContainText("Sysco");

  const search = page.locator(".library-actions input");
  await search.fill("sysco");
  await expect(rows.filter({ hasText: "Pignon de pin" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "Basilic botte" })).toHaveCount(0);
  await search.fill("introuvable");
  await expect(page.locator(".library-empty")).toBeVisible();
});
