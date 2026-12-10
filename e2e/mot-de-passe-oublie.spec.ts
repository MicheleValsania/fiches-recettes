import crypto from "node:crypto";

import { expect, test } from "@playwright/test";
import pg from "pg";

import { APP_URL } from "../playwright.config";
import { registerAccount } from "./helpers";

// Le jeton envoyé par e-mail n'est pas lisible depuis le navigateur : le test en dépose un
// directement en base (empreinte SHA-256, comme le serveur), puis suit le parcours à l'écran.
async function plantResetToken(email: string) {
  const token = crypto.randomBytes(32).toString("base64url");
  const client = new pg.Client();
  await client.connect();
  try {
    await client.query(
      `INSERT INTO password_resets (id, user_id, token_hash, expires_at)
       SELECT $1, id, $2, now() + interval '1 hour' FROM app_users WHERE lower(email) = $3`,
      [crypto.randomUUID(), crypto.createHash("sha256").update(token).digest("hex"), email]
    );
  } finally {
    await client.end();
  }
  return token;
}

test("mot de passe oublié : demande du lien, puis nouveau mot de passe et connexion", async ({ page }) => {
  const account = await registerAccount("Oubli");
  await page.addInitScript(() => localStorage.setItem("fiches-recettes:lang", "fr"));

  await page.goto("/");
  await page.getByRole("button", { name: "Se connecter" }).first().click();
  await page.getByRole("button", { name: "Mot de passe oublié ?" }).click();
  await page.getByLabel("E-mail professionnel").fill(account.email);
  await page.getByRole("button", { name: "M'envoyer le lien" }).click();
  await expect(page.getByText("Si un compte existe avec cette adresse")).toBeVisible();

  const token = await plantResetToken(account.email);
  await page.goto(`${APP_URL}/?reset=${token}`);
  await expect(page.getByRole("heading", { name: "Nouveau mot de passe" })).toBeVisible();
  await page.getByLabel("Nouveau mot de passe").fill("nouveau-mot-de-passe-e2e");
  await page.getByRole("button", { name: "Enregistrer le mot de passe" }).click();
  await expect(page.getByText("Mot de passe modifié.")).toBeVisible();
  expect(page.url()).not.toContain("reset=");

  await page.getByLabel("E-mail professionnel").fill(account.email);
  await page.getByLabel("Mot de passe").fill("nouveau-mot-de-passe-e2e");
  await page.getByRole("button", { name: "Entrer dans votre espace" }).click();
  await expect(page.getByRole("button", { name: "Bibliotheque fiches" })).toBeVisible();

  // Le lien ne sert qu'une fois.
  await page.goto(`${APP_URL}/?reset=${token}`);
  await page.getByLabel("Nouveau mot de passe").fill("encore-un-autre-mdp");
  await page.getByRole("button", { name: "Enregistrer le mot de passe" }).click();
  await expect(page.getByText("Ce lien n'est pas valide ou a expiré")).toBeVisible();
});
