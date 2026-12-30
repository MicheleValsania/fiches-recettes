import { expect, test } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

test("une fiche modifiée est enregistrée en changeant d'écran, et une sous-recette garde son coût", async ({ page }) => {
  const account = await registerAccount("Enregistrement auto");
  await setupCategories(account, [{ template: "restaurant" }]);
  const supplier = await api<{ id: string }>("/suppliers", { token: account.token, body: { name: "ats" } });
  const oil = await api<{ id: string }>(`/suppliers/${supplier.id}/products`, { token: account.token, body: { name: "Huile d'olive", unitPrice: 10, unit: "l" } });
  // Sous-recette : 1 l d'huile pour 1 kg de sauce → 10 €/kg.
  await api("/fiches", {
    token: account.token,
    body: {
      id: "66666666-6666-4666-8666-666666666661", title: "Sauce base", portions: 1, batchYieldQty: 1, batchYieldUnit: "kg", steps: [],
      ingredients: [{ name: "Huile d'olive", qty: "1 l", supplier: "ats", supplierId: supplier.id, supplierProductId: oil.id }],
    },
  });
  await openApp(page, account);

  await page.getByRole("button", { name: "Nouvelle fiche" }).click();
  await page.getByPlaceholder("Ex. : Risotto aux champignons").fill("Plat auto");
  await page.getByPlaceholder("Ingrédient, comme dans la recette").first().fill("x");
  await page.getByRole("button", { name: "Utiliser une sous-recette" }).first().click();
  await page.locator(".grid-ingredients-subrecipe select").first().selectOption({ label: "Sauce base" });
  await page.getByPlaceholder("Quantité (ex. 250 g)").first().fill("200 g");
  await expect(page.locator(".foodcost-value")).toContainText("0.50"); // 0,2 kg × 10 €/kg ÷ 4 portions

  // Changer d'écran enregistre la fiche.
  await page.getByRole("button", { name: "Fournisseurs", exact: true }).click();
  await expect
    .poll(async () => (await api<Array<{ title: string }>>("/fiches", { token: account.token })).some((f) => f.title === "Plat auto"))
    .toBe(true);

  // Rouverte depuis la bibliothèque, elle a toujours son coût.
  await page.getByRole("button", { name: "Bibliothèque" }).click();
  await page.locator(".library-index-row .library-title", { hasText: "Plat auto" }).click();
  await expect(page.locator(".foodcost-value")).toContainText("0.50");
});
