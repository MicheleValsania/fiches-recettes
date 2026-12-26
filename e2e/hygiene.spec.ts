import { expect, test } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

test("hygiène et conservation : pizza en un geste, tajine complété, modification à revérifier", async ({ page }) => {
  const account = await registerAccount("Hygiène");
  await setupCategories(account, [{ template: "restaurant" }]);
  await openApp(page, account);
  const hygiene = page.getByTestId("food-safety");
  const press = (name: string | RegExp) => hygiene.getByRole("button", { name, exact: typeof name === "string" });
  const validate = press("Valider la fiche");
  const sheet = page.locator(".preview .sheet");

  // Pizza : servie tout de suite, rien à contrôler.
  await page.getByRole("button", { name: "Nouvelle fiche" }).click();
  await page.getByPlaceholder("Ex: Risotto aux champignons").fill("Pizza Margherita");
  await page.getByRole("button", { name: "Gluten", exact: true }).click();
  await expect(validate).toBeDisabled();
  await press(/Tout de suite/).click();
  await validate.click();
  await expect(hygiene).toContainText("Fiche validée");
  await expect(sheet).toContainText("Validée");

  // Une modification de la recette la remet à vérifier ; la revenir en arrière rend la validation.
  await page.getByRole("button", { name: "Lait", exact: true }).click();
  await expect(hygiene).toContainText("La recette a changé");
  await expect(sheet).toContainText("À vérifier de nouveau");
  await page.getByRole("button", { name: "Lait", exact: true }).click();
  await expect(hygiene).toContainText("Fiche validée");

  // Tajine : préparé à l'avance.
  await page.getByRole("button", { name: "Nouvelle fiche" }).click();
  await page.getByPlaceholder("Ex: Risotto aux champignons").fill("Tajine d'agneau");
  await press(/Préparé à l'avance/).click();
  await press("Cuisson").click();
  await press("Refroidissement").click();
  await hygiene.getByLabel("Conservation", { exact: true }).selectOption("VACUUM");
  await hygiene.getByLabel("Durée", { exact: true }).fill("8");
  await hygiene.getByLabel("D'où vient cette durée ?").selectOption("pending");
  await expect(hygiene).toContainText("la température à cœur de la cuisson");
  await expect(hygiene).toContainText("une durée validée (sous vide, au frais)");
  await expect(validate).toBeDisabled();

  await hygiene.getByLabel("Température à cœur (°C)").fill("90");
  await hygiene.getByLabel("Température max (°C)").fill("4");
  await expect(hygiene).toContainText("Plus chaud que le repère (3 °C)");
  await hygiene.getByLabel("Température max (°C)").fill("3");
  await hygiene.getByLabel("D'où vient cette durée ?").selectOption("lab");

  // Un contrôle complet se ferme sur une ligne.
  await hygiene.getByRole("group", { name: "Refroidissement" }).getByRole("button", { name: "Terminé" }).click();
  await expect(press(/Moins de 6 °C à cœur en 2 h/)).toBeVisible();
  await validate.click();
  await expect(hygiene).toContainText("Fiche validée");
  await expect(sheet).toContainText("3 °C maximum, 8 jours");

  // Relue depuis la bibliothèque : toujours validée, contrôles fermés.
  await page.getByRole("button", { name: "Bibliotheque fiches" }).click();
  await page.getByText("Tajine d'agneau").first().click();
  await expect(hygiene).toContainText("Fiche validée");
  await expect(press(/90 °C à cœur/)).toBeVisible();
});

test("une ancienne fiche garde ses données et signale l'allergène illisible", async ({ page }) => {
  const account = await registerAccount("Ancienne");
  await setupCategories(account, [{ template: "restaurant" }]);
  const old = {
    id: "supreme-2026", title: "Suprême", portions: 10, allergens: ["A verifier", "poisson", "Poisson"], equipment: [],
    ingredients: [{ name: "poulet", qty: "2 kg" }], steps: ["Cuire"], haccpProfiles: [{ process: "OTHER", notes: "ancien" }],
    storageProfiles: [{ id: "s1", mode: "FRESH_0_4", allowedTransformations: null }], labelHints: { labelType: "PREPARATION" },
    createdAt: "2026-02-23T13:00:00.000Z", updatedAt: "2026-02-23T13:00:00.000Z",
  };
  await api("/fiches", { token: account.token, body: old });
  await openApp(page, account);
  await page.getByRole("button", { name: "Bibliotheque fiches" }).click();
  await page.getByText("Suprême").first().click();
  await expect(page.locator(".preview .sheet")).not.toContainText("Suggestions");
  await expect(page.getByRole("button", { name: "Poissons", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Retirer A verifier" }).click();
  await page.getByRole("button", { name: "Bibliotheque fiches" }).click();
  await expect
    .poll(async () => (await api<{ allergens: string[] }>("/fiches/supreme-2026", { token: account.token })).allergens)
    .toEqual(["poisson", "Poisson"]);
  const stored = await api<typeof old>("/fiches/supreme-2026", { token: account.token });
  expect(stored.haccpProfiles).toEqual(old.haccpProfiles);
  expect(stored.storageProfiles).toEqual(old.storageProfiles);
  expect(stored.labelHints).toEqual(old.labelHints);
});
