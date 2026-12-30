import { expect, test } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

test("une fiche importée en JSON est reliée au catalogue de ce compte", async ({ page }) => {
  const account = await registerAccount("Import JSON");
  await setupCategories(account, [{ template: "restaurant" }]);
  const supplier = await api<{ id: string }>("/suppliers", { token: account.token, body: { name: "Primeur" } });
  const product = await api<{ id: string }>(`/suppliers/${supplier.id}/products`, {
    token: account.token,
    body: { name: "Crème liquide 35 %", unitPrice: 4.9, unit: "l" },
  });
  await openApp(page, account);

  // Fiche venue d'un autre compte : ses ids ne valent rien ici, seuls les noms comptent.
  const exported = {
    id: "autre-compte",
    title: "Fiche importée",
    portions: 1,
    steps: [],
    ingredients: [
      { name: "crème liquide 35 %", qty: "100 ml", supplier: "PRIMEUR", supplierId: "x", supplierProductId: "y" },
      { name: "Sel", qty: "2 g" },
    ],
  };
  await page.locator("input[type=file][accept='application/json']").setInputFiles({
    name: "fiche.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(exported)),
  });
  await expect(page.getByPlaceholder("Ex. : Risotto aux champignons")).toHaveValue("Fiche importée");
  await expect(page.locator(".foodcost-value")).toContainText("0.49"); // 0,1 l × 4,90 €/l

  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect
    .poll(async () => {
      const fiches = await api<Array<{ id: string; title: string }>>("/fiches", { token: account.token });
      const fiche = fiches.find((f) => f.title === "Fiche importée");
      if (!fiche) return null;
      const saved = await api<{ ingredients: Array<{ supplierProductId?: string }> }>(`/fiches/${fiche.id}`, { token: account.token });
      return saved.ingredients.map((i) => i.supplierProductId ?? null);
    })
    .toEqual([product.id, null]);
});
