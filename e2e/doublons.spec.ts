import { expect, test } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

test("fusionner un fournisseur en double depuis la liste", async ({ page }) => {
  const account = await registerAccount("Doublons");
  await setupCategories(account, []);
  const kept = await api<{ id: string }>("/suppliers", { token: account.token, body: { name: "AEM srl" } });
  const duplicate = await api<{ id: string }>("/suppliers", { token: account.token, body: { name: "AEM" } });
  await api(`/suppliers/${duplicate.id}/products`, { token: account.token, body: { name: "Beurre doux", unitPrice: 9.5, unit: "kg" } });
  await openApp(page, account);

  await page.getByRole("button", { name: "Fournisseurs" }).click();
  const row = page.locator(".library-card").filter({ hasText: /^AEM/ }).filter({ hasNotText: "srl" });
  await row.getByRole("button", { name: "Fusionner…" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("select")).toHaveValue(kept.id); // le nom proche est proposé
  await dialog.getByRole("button", { name: "Fusionner", exact: true }).click();
  await expect(page.getByText("« AEM » fusionné")).toBeVisible();

  const products = await api<Array<{ name: string }>>(`/suppliers/${kept.id}/products`, { token: account.token });
  expect(products.map((p) => p.name)).toContain("Beurre doux");
});
