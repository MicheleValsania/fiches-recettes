import { expect, test } from "@playwright/test";

import { formatCurrency } from "../src/utils/costing.ts";
import { api, openApp, registerAccount, setupCategories } from "./helpers";

// Specifica MCP v1.3, 4.1 : le coût donné par l'API est celui que l'aperçu de l'application affiche.
type Costing = { food_cost: { known_total_ht: number | null; known_per_portion_ht: number | null } };

test("parité : le food cost de l'API est celui affiché par l'aperçu", async ({ page }) => {
  const account = await registerAccount("Parite");
  await setupCategories(account, [{ template: "restaurant" }]);
  const supplier = await api<{ id: string }>("/suppliers", { token: account.token, body: { name: "Primeur Parité" } });
  const products = `/suppliers/${supplier.id}/products`;
  await api(products, { token: account.token, body: { name: "Citron jaune", unitPrice: 3.2, unit: "kg" } });
  await api(products, { token: account.token, body: { name: "Sucre", unitPrice: 1.45, unit: "kg" } });

  const syrup = "c0571a9e-0001-4000-8000-000000000001";
  const tart = "c0571a9e-0001-4000-8000-000000000002";
  const base = { steps: [], allergens: [], equipment: [] };
  await api("/fiches", {
    token: account.token,
    body: {
      ...base,
      id: syrup,
      title: "Sirop citron",
      portions: 1,
      batchYieldQty: 0.8,
      batchYieldUnit: "l",
      ingredients: [
        { name: "Sucre", qty: "400 g", supplier: "Primeur Parité" },
        { name: "Citron jaune", qty: "250 g", supplier: "primeur parite", yieldPct: 45 },
        { name: "Eau", qty: "500 ml", notCosted: true },
      ],
    },
  });
  await api("/fiches", {
    token: account.token,
    body: {
      ...base,
      id: tart,
      title: "Granité citron",
      portions: 7,
      ingredients: [
        { name: "Sirop citron", qty: "350 ml", subFicheId: syrup },
        { name: "Citron jaune", qty: "1 kg", supplier: "Primeur Parité" },
        { name: "Menthe", qty: "1 botte" },
      ],
    },
  });

  const fiches = await api<Array<{ id: string; title: string }>>("/fiches", { token: account.token });
  const example = fiches.find((fiche) => fiche.title === "Crème mascarpone (exemple)")!;

  await openApp(page, account);
  for (const fiche of [example, { id: syrup, title: "Sirop citron" }, { id: tart, title: "Granité citron" }]) {
    await page.getByRole("button", { name: "Bibliotheque fiches" }).click();
    await page.locator(".library-index-row .library-title", { hasText: fiche.title }).first().click();
    await expect(page.getByPlaceholder("Ex: Risotto aux champignons")).toHaveValue(fiche.title);

    const costing = await api<Costing>(`/fiches/${fiche.id}/costing`, { token: account.token });
    const perPortion = costing.food_cost.known_per_portion_ht;
    const total = costing.food_cost.known_total_ht;
    expect(total, `${fiche.title} : coût attendu`).not.toBeNull();
    await expect(page.locator(".preview .foodcost-value"), fiche.title).toHaveText(perPortion == null ? "–" : formatCurrency(perPortion));
    if (total != null) await expect(page.locator(".preview .foodcost-sub").first(), fiche.title).toContainText(formatCurrency(total));
  }
});

test("une sous-recette chiffrée en partie rend le coût incomplet, dans l'aperçu comme dans l'API", async ({ page }) => {
  const account = await registerAccount("SousPartielle");
  await setupCategories(account, [{ template: "restaurant" }]);
  const supplier = await api<{ id: string }>("/suppliers", { token: account.token, body: { name: "Épicerie Partielle" } });
  await api(`/suppliers/${supplier.id}/products`, { token: account.token, body: { name: "Sucre", unitPrice: 2, unit: "kg" } });
  const syrup = "c0571a9e-0002-4000-8000-000000000001";
  const granita = "c0571a9e-0002-4000-8000-000000000002";
  const base = { steps: [], allergens: [], equipment: [] };
  await api("/fiches", {
    token: account.token,
    body: {
      ...base,
      id: syrup,
      title: "Sirop vanille",
      portions: 1,
      batchYieldQty: 1,
      batchYieldUnit: "l",
      ingredients: [
        { name: "Sucre", qty: "500 g", supplier: "Épicerie Partielle" },
        { name: "Vanille", qty: "1 pc" },
      ],
    },
  });
  await api("/fiches", {
    token: account.token,
    body: { ...base, id: granita, title: "Granité vanille", portions: 4, ingredients: [{ name: "Sirop vanille", qty: "200 ml", subFicheId: syrup }] },
  });

  const costing = await api<{ food_cost: { complete: boolean; incomplete: unknown[] } }>(`/fiches/${granita}/costing`, { token: account.token });
  expect(costing.food_cost.complete).toBe(false);
  expect(costing.food_cost.incomplete).toEqual([{ name: "Sirop vanille", reason: "sub_recipe", missing: ["Vanille"] }]);

  await openApp(page, account);
  await page.getByRole("button", { name: "Bibliotheque fiches" }).click();
  await page.locator(".library-index-row .library-title", { hasText: "Granité vanille" }).first().click();
  const partial = page.locator(".preview .foodcost-incomplete");
  await expect(partial.locator("summary")).toHaveText("Coût partiel · 0/1 ingrédients");
  await partial.locator("summary").click();
  await expect(partial).toContainText("Sirop vanille : sous-recette chiffrée en partie, prix manquants : Vanille");
  // Le coût affiché reste celui de l'API : 200 ml × 1 €/l = 0,20 € pour 4 portions.
  await expect(page.locator(".preview .foodcost-value")).toHaveText(formatCurrency(0.05));
});
