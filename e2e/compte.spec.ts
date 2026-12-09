import { expect, test } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

test("changer son mot de passe, puis se déconnecter", async ({ page }) => {
  const account = await registerAccount("Compte");
  await setupCategories(account, []);
  await openApp(page, account);

  await page.getByRole("button", { name: "Mot de passe" }).click();
  const fields = page.locator(".password-form input");
  await fields.nth(0).fill(account.password);
  await fields.nth(1).fill("une phrase bien plus longue");
  await fields.nth(2).fill("une phrase bien plus longue");
  await page.getByRole("button", { name: "Changer", exact: true }).click();
  await expect(page.getByText("Mot de passe changé")).toBeVisible();
  await page.getByRole("button", { name: "Fermer" }).click();

  await expect(api("/auth/login", { body: { email: account.email, password: account.password } })).rejects.toThrow(/401/);
  await api("/auth/login", { body: { email: account.email, password: "une phrase bien plus longue" } });

  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page.getByRole("button", { name: "Créer votre espace" }).first()).toBeVisible();
});

test("le guide et sa version texte sont publiés", async ({ page, request }) => {
  await page.goto("/guide/");
  await expect(page.getByRole("heading", { name: "Guide d'utilisation" })).toBeVisible();
  const text = await request.get("/guide/guide-fiches-recettes.md");
  expect(text.ok()).toBeTruthy();
  expect(await text.text()).toContain("## La règle des unités");
});
