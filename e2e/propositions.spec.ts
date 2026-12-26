import { expect, test } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

const fiche = (id: string, title: string) => ({
  id,
  title,
  portions: 10,
  allergens: ["Lait"],
  equipment: [],
  ingredients: [{ name: "suprême", qty: "2 kg" }, { name: "beurre", qty: "200 g" }],
  steps: ["Cuire à 63 °C, 20 min", "Refroidir"],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

test("propositions : comparer, approuver et valider, refuser ; rien ne change avant le clic", async ({ page }) => {
  const account = await registerAccount("Propositions");
  const { token } = account;
  await setupCategories(account, [{ template: "restaurant" }]);
  for (const [id, title] of [["p-1", "Suprême de volaille"], ["p-2", "Tajine"]]) {
    await api("/fiches", { token, body: { ...fiche(`${account.tenantId}-${id}`, title) } });
  }
  const propose = (id: string, changes: unknown, reason: string) =>
    api("/proposals", { token, body: { fiche_id: `${account.tenantId}-${id}`, changes, reason } });
  await propose(
    "p-1",
    {
      steps: ["Cuire à 68 °C à cœur, 30 min", "Refroidir"],
      foodSafety: { service: "immediate", controls: [{ type: "cooking", tempC: "68", time: "30" }], storage: [] },
    },
    "63 °C pendant 20 min ne suffit pas."
  );
  await propose("p-2", { notes: "À supprimer <b>vite</b>" }, "Note ajoutée.");

  // La fiche est ouverte dans l'éditeur ; le menu annonce les propositions.
  await openApp(page, account);
  await page.getByRole("button", { name: "Bibliotheque fiches" }).click();
  await page.getByText("Suprême de volaille").first().click();
  await expect(page.locator(".preview .sheet")).toContainText("Cuire à 63 °C, 20 min");
  await page.getByRole("button", { name: "Propositions (2)" }).click();

  const card = page.getByRole("article", { name: "Suprême de volaille" });
  await expect(card).toContainText("63 °C pendant 20 min ne suffit pas.");
  await expect(card.locator(".proposal-line--removed")).toHaveText("Retiré : Cuire à 63 °C, 20 min");
  await expect(card.locator(".proposal-line--added").first()).toHaveText("Ajouté : Cuire à 68 °C à cœur, 30 min");
  await expect(card).toContainText("relisez chaque ligne");
  await expect(card).toContainText("confirme aussi :Allergènes : Lait");
  await card.getByRole("button", { name: "Approuver et valider" }).click();
  await expect(page.getByRole("status")).toContainText("fiche validée");

  const other = page.getByRole("article", { name: "Tajine" });
  await expect(other).toContainText("À supprimer <b>vite</b>");
  await expect(other).toContainText("quand le plat est servi");
  await expect(other.getByRole("button", { name: "Approuver et valider" })).toHaveCount(0);
  await other.getByRole("button", { name: "Refuser" }).click();
  await expect(page.getByText("Aucune proposition en attente.")).toBeVisible();

  // L'éditeur a relu la fiche : il ne remet pas l'ancienne version.
  await page.getByRole("button", { name: "Bibliotheque fiches" }).click();
  await page.getByText("Suprême de volaille").first().click();
  await expect(page.locator(".preview .sheet")).toContainText("Cuire à 68 °C à cœur, 30 min");
  await expect(page.getByTestId("food-safety")).toContainText("Fiche validée");
  expect((await api<{ notes?: string }>(`/fiches/${account.tenantId}-p-2`, { token })).notes ?? "").toBe("");
});

test("fiche modifiée ailleurs : la personne choisit quelle version garder", async ({ page }) => {
  const account = await registerAccount("Conflit");
  const { token } = account;
  await setupCategories(account, [{ template: "restaurant" }]);
  const data = fiche(`${account.tenantId}-c`, "Risotto");
  await api("/fiches", { token, body: data });
  await openApp(page, account);
  await page.getByRole("button", { name: "Bibliotheque fiches" }).click();
  await page.getByText("Risotto").first().click();
  const title = page.getByPlaceholder("Ex: Risotto aux champignons");
  const read = () => api<{ title: string }>(`/fiches/${data.id}`, { token });

  // Annuler : la version enregistrée revient à l'écran.
  await expect(title).toHaveValue("Risotto");
  await api("/fiches", { token, body: { ...data, title: "Risotto autre écran" } });
  await title.fill("Risotto à moi");
  page.once("dialog", (dialog) => void dialog.dismiss());
  await page.getByRole("button", { name: "Bibliotheque fiches" }).click();
  await expect(page.getByText("Risotto autre écran").first()).toBeVisible();
  expect((await read()).title).toBe("Risotto autre écran");

  // OK : ma version remplace l'autre, puis les enregistrements suivants passent sans question.
  await page.getByText("Risotto autre écran").first().click();
  await expect(title).toHaveValue("Risotto autre écran");
  await api("/fiches", { token, body: { ...data, title: "Encore un autre" } });
  await title.fill("Risotto à moi");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Bibliotheque fiches" }).click();
  // Le titre est déjà dans l'aperçu : on attend que l'éditeur soit fermé, donc l'enregistrement fini.
  await expect(title).toHaveCount(0);
  await expect(page.getByText("Risotto à moi").first()).toBeVisible();
  expect((await read()).title).toBe("Risotto à moi");
});
