import { expect, test } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

test("un allergène de la sous-recette absent du plat est signalé, puis ajouté par la personne", async ({ page }) => {
  const account = await registerAccount("Allergènes");
  await setupCategories(account, [{ template: "restaurant" }]);
  const stock = "a11e4000-0001-4000-8000-000000000001";
  const dish = "a11e4000-0001-4000-8000-000000000002";
  const base = { portions: 4, steps: [], equipment: [] };
  const save = (body: object) => api("/fiches", { token: account.token, body });
  await save({ ...base, id: stock, title: "Fond brun", allergens: ["Gluten", "Céleri"], ingredients: [{ name: "Os", qty: "1 kg" }] });
  await save({
    ...base,
    id: dish,
    title: "Joue de bœuf",
    allergens: ["Céleri"],
    foodSafety: { service: "immediate", controls: [], storage: [] },
    ingredients: [{ name: "Fond brun", qty: "1 pc", subFicheId: stock }],
  });

  await openApp(page, account);
  await page.getByRole("button", { name: "Bibliothèque" }).click();
  await page.locator(".library-index-row .library-title", { hasText: "Joue de bœuf" }).click();
  const form = page.locator("[data-tour='fiche-editor']");
  await expect(form.getByText("Gluten : dans Fond brun")).toBeVisible();
  await expect(form.getByText("Céleri : dans Fond brun")).toHaveCount(0);
  await expect(form.getByText("Fond brun : fiche pas encore validée")).toBeVisible();

  // Rappel près de la validation, sans la bloquer.
  const hygiene = page.getByTestId("food-safety");
  await expect(hygiene).toContainText("Allergènes de sous-recettes absents de cette fiche : Gluten.");
  await expect(hygiene.getByRole("button", { name: "Valider la fiche", exact: true })).toBeEnabled();
  if (process.env.SHOTS) {
    await form.getByText("Gluten : dans Fond brun").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.SHOTS}/allergenes.png` });
    await page.setViewportSize({ width: 412, height: 800 });
    await form.getByText("Gluten : dans Fond brun").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.SHOTS}/allergenes-tel.png` });
  }

  await form.getByRole("button", { name: "Ajouter Gluten" }).click();
  await expect(form.getByRole("button", { name: "Gluten", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(form.getByText("Gluten : dans Fond brun")).toHaveCount(0);
  await expect(hygiene).not.toContainText("Allergènes de sous-recettes absents");
});
