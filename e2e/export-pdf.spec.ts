import { readFile } from "node:fs/promises";

import { devices, expect, test } from "@playwright/test";

import { api, openApp, registerAccount, setupCategories } from "./helpers";

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];
void _browser;

const fiche = (id: string) => ({
  id,
  title: "Suprême de Poulet – Base Sous-Vide 68°C",
  category: "Base",
  portions: 10,
  sellingPriceTtc: 9,
  allergens: ["Lait"],
  equipment: ["Thermoplongeur", "Machine sous vide", "Sonde à cœur"],
  ingredients: [
    { name: "suprême poulet", qty: "2 kg", note: "avec peau", supplier: "Sysco", unitPrice: 8, unitPriceUnit: "kg" },
    { name: "huile d'olive extra vierge", qty: "100 ml", note: "10 ml par pièce", yieldPct: 95 },
    { name: "eau", qty: "1 l", notCosted: true },
  ],
  steps: Array.from({ length: 24 }, (_, i) => `Étape ${i + 1} : parer les suprêmes (retirer excès de gras, cartilages, nerfs visibles). Cuire à cœur ≥ 68 °C 🍗.`),
  notes: "Première ligne\nDeuxième ligne → réserver",
  foodSafety: { service: "advance", controls: [{ type: "cooking", tempC: "68", time: "30" }, { type: "cooling", tempC: "6", time: "2" }], storage: [{ mode: "VACUUM", tempMaxC: "3", duration: "5", unit: "days", source: "pending" }] },
  createdAt: "2026-02-23T13:00:00.000Z",
  updatedAt: "2026-12-26T07:33:12.000Z",
});

for (const [device, use] of [["ordinateur", {}], ["téléphone", { ...phone }]] as const) {
  test.describe(device, () => {
    test.use(use);
    test(`export PDF sur ${device} : vrai texte, pages A4, et le clic a une réponse visible`, async ({ page }) => {
      const account = await registerAccount("Export PDF");
      await setupCategories(account, [{ template: "restaurant" }]);
      await api("/fiches", { token: account.token, body: fiche(`${account.tenantId}-pdf`) });
      await openApp(page, account);
      await page.getByRole("button", { name: "Bibliotheque fiches" }).click();
      await page.getByText("Suprême de Poulet").first().click();
      // Texte grossi, comme sur les téléphones réglés ainsi : le PDF ne doit pas en dépendre.
      await page.addStyleTag({ content: ".preview * { font-size: 60px !important; }" });

      const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Exporter PDF" }).click()]);
      expect(download.suggestedFilename()).toBe("Suprême de Poulet – Base Sous-Vide 68°C.pdf");
      const notice = page.getByRole("status").filter({ hasText: "Téléchargé" });
      await expect(notice).toBeInViewport();
      if (process.env.KEEP_PDF) await page.screenshot({ path: `${process.env.KEEP_PDF}/shot-${device}.png` });
      const path = await download.path();
      if (process.env.KEEP_PDF) await download.saveAs(`${process.env.KEEP_PDF}/${device}.pdf`);
      const pdf = (await readFile(path)).toString("latin1");
      expect(pdf.match(/\/MediaBox \[0 0 595\.\d+ 841\.\d+\]/g)).toHaveLength(2);
      expect(pdf).not.toContain("/Subtype /Image");
      expect(pdf.match(/\/ToUnicode/g)?.length).toBeGreaterThanOrEqual(4);
      expect(pdf.length).toBeLessThan(400_000);

      // Toute la bibliothèque passe par le même PDF.
      await page.getByRole("button", { name: "Bibliotheque fiches" }).click();
      const [zip] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Exporter toutes (PDF ZIP)" }).click()]);
      expect((await readFile(await zip.path())).toString("latin1").match(/%PDF-/g)?.length).toBeGreaterThanOrEqual(1);
      await expect(page.getByRole("status")).toContainText("PDF exportés");
    });
  });
}

test("chaque clic se voit : écran actif, message après l'enregistrement, message d'erreur qui reste", async ({ page }) => {
  const account = await registerAccount("Boutons");
  await setupCategories(account, [{ template: "restaurant" }]);
  await openApp(page, account);
  const nav = (name: string) => page.getByRole("button", { name, exact: true });

  await nav("Fournisseurs").click();
  await expect(nav("Fournisseurs")).toHaveAttribute("aria-current", "page");
  await expect(nav("Fournisseurs")).toHaveCSS("background-color", "rgb(17, 24, 39)");
  await expect(nav("Produits")).toHaveCSS("background-color", "rgb(255, 255, 255)");

  await nav("Nouvelle fiche").click();
  await page.getByPlaceholder("Ex: Risotto aux champignons").fill("Test");
  await page.locator('[data-tour="save-fiche"]').click();
  const notice = page.getByRole("status").filter({ hasText: "Fiche enregistrée." });
  await expect(notice).toBeInViewport();
  await expect(notice).toHaveCount(0, { timeout: 8000 });

  await page.route("**/api/fiches", (route) => route.abort());
  await page.locator('[data-tour="save-fiche"]').click();
  await expect(page.locator(".notice--error")).toBeInViewport();
  await page.waitForTimeout(6000);
  await page.locator(".notice--error").getByRole("button", { name: "Fermer le message" }).click();
  await expect(page.locator(".notice")).toHaveCount(0);
});
