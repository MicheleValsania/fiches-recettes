import { devices, expect, test, type Page } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];
void _browser;

async function start(page: Page, title: string) {
  await page.locator(".onboarding-launcher").click();
  await page.getByRole("button", { name: "Parcours guidés" }).click();
  await page.getByRole("button", { name: title }).click();
}

for (const [device, use] of [["ordinateur", {}], ["téléphone", { ...phone }]] as const) {
  test.describe(device, () => {
    test.use(use);

    test(`parcours guidés sur ${device} : chaque étape montre un élément visible`, async ({ page }) => {
      const account = await registerAccount("Parcours");
      await setupCategories(account, [{ template: "restaurant" }]);
      await openApp(page, account);
      // Depuis un autre écran : le parcours ouvre celui dont il a besoin.
      await page.getByRole("button", { name: "Produits", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Produits" })).toBeVisible();

      const paths: Array<[string, number]> = [
        ["Compléter un coût partiel", 4],
        ["Mettre à jour un prix", 3],
        ["Réutiliser une base ou une sauce", 4],
        ["Compléter l'hygiène et valider", 5],
        ["Faire corriger une fiche par votre IA", 3],
      ];
      for (const [title, count] of paths) {
        await start(page, title);
        for (let step = 1; step <= count; step += 1) {
          await expect(page.locator(".tour-counter")).toHaveText(`${step} / ${count}`);
          await expect(page.locator(".tour-spotlight"), `${title}, étape ${step}`).toBeInViewport({ timeout: 6000 });
          // Le haut de l'élément montré n'est jamais caché par la carte.
          await expect
            .poll(async () => {
              const spot = await page.locator(".tour-spotlight").boundingBox();
              const card = await page.locator(".tour-card").boundingBox();
              // Le bouton à toucher doit rester libre, pas seulement le titre du bloc.
              if (title.startsWith("Faire corriger") && step === 1) {
                const button = await page.getByRole("button", { name: "Créer le jeton" }).boundingBox();
                const menu = await page.locator("header").first().boundingBox();
                const sticky = device === "ordinateur" && menu ? menu.y + menu.height : 0;
                return Boolean(spot && button && card && spot.y >= sticky && button.y + button.height < card.y);
              }
              return Boolean(spot && card && (spot.y + 20 < card.y || spot.x + 20 < card.x) && spot.y >= 0);
            }, { message: `${title}, étape ${step} : visible hors de la carte` })
            .toBe(true);
          if (process.env.SHOTS) {
            await page.waitForTimeout(700);
            await page.screenshot({ path: `${process.env.SHOTS}/${device}-${title.slice(0, 14)}-${step}.png` });
          }
          await page.locator(".tour-next").click();
        }
        await expect(page.locator(".tour-card")).toHaveCount(0);
      }
    });
  });
}

test("on fait l'étape pendant le parcours, et la checklist se coche", async ({ page }) => {
  const account = await registerAccount("Hygiène guidée");
  await setupCategories(account, [{ template: "restaurant" }]);
  await openApp(page, account);
  await page.getByPlaceholder("Ex. : Risotto aux champignons").fill("Tartare");
  await start(page, "Compléter l'hygiène et valider");
  await page.locator(".tour-next").click();
  await page.getByRole("button", { name: /^Tout de suite/ }).click();
  await page.locator(".tour-next").click();
  await expect(page.locator(".tour-spotlight")).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(page.locator(".tour-card")).toHaveCount(0);
  await expect
    .poll(async () => (await api<{ completedSteps: string[] }>("/onboarding", { token: account.token })).completedSteps)
    .toContain("hygiene");
});

test("une recherche sans résultat n'est pas une liste vide", async ({ page }) => {
  const account = await registerAccount("Listes vides");
  await setupCategories(account, [{ template: "restaurant" }]);
  await openApp(page, account);
  await page.getByRole("button", { name: "Fournisseurs", exact: true }).click();
  await page.getByPlaceholder("Nom du nouveau fournisseur").fill("Metro");
  await page.getByRole("button", { name: "Ajouter le fournisseur" }).click();
  await page.getByPlaceholder("Rechercher un fournisseur…").fill("zzz");
  await expect(page.getByText("Aucun résultat. Modifiez ou effacez la recherche.")).toBeVisible();
});
