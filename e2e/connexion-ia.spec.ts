import { expect, test } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

test("connecter une IA : jeton montré une fois, inutilisable directement, révocable", async ({ page }) => {
  const owner = await registerAccount("Connexion IA");
  await setupCategories(owner, [{ template: "restaurant" }]);
  await openApp(page, owner);
  await page.getByRole("button", { name: "Paramètres" }).click();

  const panel = page.locator(".mcp-tokens-panel");
  await expect(panel.getByText("Aucun jeton actif.")).toBeVisible();
  await panel.getByLabel("Nom").fill("Claude cuisine");
  await panel.getByRole("button", { name: "Créer le jeton" }).click();
  const token = await panel.locator(".members-link input").inputValue();
  expect(token).toMatch(/^frm_/);

  const row = panel.locator(".members-row", { hasText: "Claude cuisine" });
  await expect(row).toContainText("Lecture");
  await expect(row).toContainText("jamais utilisé");
  await expect(row).toContainText(`${token.slice(0, 10)}…`);

  // Présenté directement à l'API, le jeton personnel est refusé.
  await expect(api("/fiches", { token })).rejects.toThrow(/→ 401/);

  // Après rechargement, le jeton n'est plus affiché ; seul son début reste visible.
  await page.reload();
  await page.getByRole("button", { name: "Paramètres" }).click();
  await expect(panel.locator(".members-link")).toHaveCount(0);
  page.once("dialog", (dialog) => void dialog.accept());
  await panel.locator(".members-row", { hasText: "Claude cuisine" }).getByRole("button", { name: "Révoquer" }).click();
  await expect(panel.getByText("Aucun jeton actif.")).toBeVisible();

  const journal = page.locator(".audit-panel .audit-what");
  await page.reload();
  await page.getByRole("button", { name: "Paramètres" }).click();
  await expect(journal.nth(0)).toHaveText("Connexion IA révoquée : Claude cuisine");
  await expect(journal.nth(1)).toHaveText("Connexion IA créée : Claude cuisine (lecture)");
});
