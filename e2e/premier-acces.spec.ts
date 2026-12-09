import { expect, test } from "@playwright/test";

import { INVITE_CODE } from "../playwright.config";

test("inscription par le portail, puis choix des catégories au premier accès", async ({ page }) => {
  const email = `portail-${Date.now()}@e2e.test`;
  await page.goto("/");
  await page.getByRole("button", { name: "Créer votre espace" }).first().click();
  await page.getByLabel("Nom et prénom").fill("Chef Portail");
  await page.getByLabel("Nom de l'organisation").fill("Pizzeria Portail");
  await page.getByLabel("E-mail professionnel").fill(email);
  await page.getByLabel("Mot de passe", { exact: false }).first().fill("mot-de-passe-portail");
  await page.getByLabel("Code d'invitation").fill(INVITE_CODE);
  await page.getByRole("button", { name: "Créer l'organisation" }).click();

  const modal = page.getByRole("dialog", { name: "Organiser vos fiches" });
  await expect(modal).toBeVisible();
  await modal.locator("select").selectOption("pizzeria");
  await modal.getByRole("button", { name: "Créer mes catégories" }).click();
  await expect(modal).toBeHidden();

  // La visite guidée démarre après le choix ; on la ferme.
  await page.keyboard.press("Escape");
  const category = page.locator("label", { hasText: "Categorie" }).locator("select");
  await expect(category.locator("optgroup[label='Pizzeria'] option", { hasText: "Pizza rouge" })).toHaveCount(1);
});
