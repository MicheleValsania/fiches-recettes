import { expect, test } from "@playwright/test";

import { APP_URL } from "../playwright.config";
import { openApp, registerAccount, setupCategories } from "./helpers";

test("inviter un rédacteur : lien unique, création du compte, puis gestion depuis Paramètres", async ({ page, browser }) => {
  const owner = await registerAccount("Membres");
  await setupCategories(owner, [{ template: "restaurant" }]);
  await openApp(page, owner);
  await page.getByRole("button", { name: "Paramètres" }).click();

  const panel = page.locator(".members-panel");
  await panel.getByLabel("Adresse e-mail").fill("commis@membres.test");
  await panel.locator(".members-invite select").selectOption("editor");
  await panel.getByRole("button", { name: "Créer le lien d'invitation" }).click();
  const link = await panel.locator(".members-link input").inputValue();
  expect(link).toContain("/?invite=");
  await expect(panel.getByText("Invitations en attente")).toBeVisible();

  // La personne invitée ouvre le lien dans son propre navigateur.
  const guest = await browser.newContext({ locale: "fr-FR" });
  const guestPage = await guest.newPage();
  await guestPage.addInitScript(() => localStorage.setItem("fiches-recettes:lang", "fr"));
  await guestPage.goto(link.replace(/^https?:\/\/[^/]+/, APP_URL));
  await expect(guestPage.getByRole("heading", { name: "Vous êtes invité" })).toBeVisible();
  await expect(guestPage.getByText("en tant que rédacteur")).toBeVisible();
  await guestPage.getByLabel("Nom et prénom").fill("Léo Commis");
  await guestPage.getByLabel("Mot de passe").fill("mot-de-passe-du-commis");
  await guestPage.getByRole("button", { name: "Créer mon compte" }).click();
  await expect(guestPage.getByRole("button", { name: "Bibliotheque fiches" })).toBeVisible();
  expect(guestPage.url()).not.toContain("invite=");

  // Le lien ne sert qu'une fois.
  const again = await guest.newPage();
  await again.goto(link.replace(/^https?:\/\/[^/]+/, APP_URL));
  await expect(again.getByText(/déjà servi/)).toBeVisible();
  await guest.close();

  // Le propriétaire voit le nouveau membre et peut le passer en lecture seule.
  await page.reload();
  await page.getByRole("button", { name: "Paramètres" }).click();
  const row = page.locator(".members-row", { hasText: "commis@membres.test" });
  await expect(row).toContainText("Léo Commis");
  await row.getByRole("combobox").selectOption("viewer");
  await expect(row.getByRole("combobox")).toHaveValue("viewer");
  await expect(page.getByText("Invitations en attente")).toHaveCount(0);

  // Le journal des opérations garde la trace, du plus récent au plus ancien.
  await page.reload();
  await page.getByRole("button", { name: "Paramètres" }).click();
  const journal = page.locator(".audit-panel .audit-what");
  await expect(journal.nth(0)).toHaveText("Rôle de commis@membres.test : rédacteur → lecture seule");
  await expect(journal.nth(1)).toHaveText("commis@membres.test a rejoint l'établissement (rédacteur)");
  await expect(journal.nth(2)).toHaveText("Invitation créée pour commis@membres.test (rédacteur)");
});
