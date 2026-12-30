import { devices, expect, test, type Page } from "@playwright/test";

import { openApp, registerAccount, setupCategories } from "./helpers";

// Téléphone Android courant (412 px de large) : rien ne doit dépasser à droite de l'écran,
// sauf à l'intérieur d'un bloc qui défile (tableau de l'aperçu).
const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];
void _browser;
test.use({ ...phone, viewport: { width: 412, height: 915 } });

async function overflowing(page: Page) {
  return page.evaluate(() => {
    const width = window.innerWidth;
    const scrollsInside = (el: Element) => {
      for (let parent = el.parentElement; parent; parent = parent.parentElement) {
        const overflow = getComputedStyle(parent).overflowX;
        if ((overflow === "auto" || overflow === "scroll") && parent.getBoundingClientRect().right <= width + 1) return true;
      }
      return false;
    };
    const items = Array.from(document.querySelectorAll("body *")).filter((el) => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.right > width + 1 && !el.closest(".onboarding-launcher") && !scrollsInside(el);
    });
    return {
      page: document.documentElement.scrollWidth - width,
      items: items.slice(0, 5).map((el) => `${el.tagName.toLowerCase()}.${el.className}`),
    };
  });
}

test("sur téléphone, éditeur, aperçu et pages tiennent dans la largeur de l'écran", async ({ page }) => {
  const account = await registerAccount("Téléphone");
  await setupCategories(account, [{ template: "restaurant" }]);
  await openApp(page, account);

  await page.getByRole("button", { name: "Nouvelle fiche" }).click();
  await page.getByPlaceholder("Ex. : Risotto aux champignons").fill("Poke Bowl Riz, Gravlax & Pamplemousse");
  await page.getByPlaceholder("Ingrédient, comme dans la recette").first().fill("riz de camargue pilaff");
  await page.getByPlaceholder("Quantité (ex. 250 g)").first().fill("120 g");
  // Hygiène et conservation, tout ouvert : la partie la plus longue de la fiche.
  const hygiene = page.getByTestId("food-safety");
  await hygiene.getByRole("button", { name: /Préparé à l'avance/ }).click();
  for (const name of ["Cuisson", "Refroidissement", "Mise sous vide", "Réchauffage", "Poisson cru ou mariné"]) {
    await hygiene.getByRole("button", { name, exact: true }).click();
  }
  expect(await overflowing(page)).toEqual({ page: 0, items: [] });

  // L'en-tête ne reste plus collé en haut de l'écran.
  await page.locator(".preview .sheet").scrollIntoViewIfNeeded();
  await expect(page.locator(".topbar")).not.toBeInViewport();

  for (const name of ["Bibliothèque", "Fournisseurs", "Produits", "Paramètres"]) {
    await page.getByRole("button", { name, exact: true }).first().click();
    expect(await overflowing(page), name).toEqual({ page: 0, items: [] });
  }
});
