import assert from "node:assert/strict";
import test from "node:test";

import { PAGE, layoutSheet, type DrawItem, type Inline, type Measure, type Page, type SheetBlock } from "../../src/utils/sheetLayout.ts";

// Mesure simple et stable : chaque caractère fait la moitié de la taille du texte.
const measure: Measure = (text, _font, size) => text.length * size * 0.5 * (25.4 / 72);
const plain = (text: string): Inline[] => [{ text }];
const texts = (page: Page) => page.filter((item): item is Extract<DrawItem, { kind: "text" }> => item.kind === "text");
const words = (pages: Page[]) => pages.flatMap(texts).map((item) => item.text);

function assertInside(pages: Page[]) {
  pages.forEach((page, index) => {
    for (const item of texts(page)) {
      assert.ok(item.y >= PAGE.margin && item.y <= PAGE.height - PAGE.margin, `page ${index + 1}, « ${item.text} » : y ${item.y}`);
      const right = item.x + measure(item.text, item.font, item.size);
      assert.ok(item.x >= PAGE.margin - 0.01 && right <= PAGE.width - PAGE.margin + 0.01, `page ${index + 1}, « ${item.text} » : ${item.x} → ${right}`);
    }
  });
}

const steps = Array.from({ length: 40 }, (_, i) => `Étape${i} ${"retirer l'excès de gras puis réserver au froid ".repeat(1 + (i % 5))}`);
const fiche: SheetBlock[] = [
  { type: "header", title: "Suprême de Poulet – Base Sous-Vide 68°C, longue version pour deux lignes", meta: plain("Base"), dates: ["Créé: 23/02/2026 13:00:00"] },
  { type: "cost", label: "Food cost par portion", value: "€ 0.17", totals: [plain("Total")], metrics: [["Food cost", "28 %"], ["Prix HT", "€ 9"]], partial: [plain("Coût partiel")] },
  { type: "rule" },
  { type: "heading", level: 2, inline: plain("Ingrédients") },
  {
    type: "table",
    head: ["Ingrédient", "Quantité", "Notes"],
    rows: Array.from({ length: 45 }, (_, i) => [plain(`produit${i} extra vierge`), plain("100 ml"), plain(i % 7 ? "" : "note assez longue ".repeat(6))]),
  },
  { type: "rule" },
  { type: "heading", level: 2, inline: plain("Procédure") },
  { type: "list", ordered: true, items: steps.map(plain) },
  { type: "columns", columns: [[{ type: "list", ordered: false, items: [plain("Thermoplongeur")] }], [{ type: "text", inline: plain("Lait") }]] },
];

test("nothing is lost and nothing leaves the margins, over several pages", () => {
  const pages = layoutSheet(fiche, measure);
  assert.ok(pages.length > 2);
  assertInside(pages);
  const written = words(pages);
  const expected = [...steps.join(" ").split(/\s+/).filter(Boolean), ...Array.from({ length: 45 }, (_, i) => `produit${i}`), "Thermoplongeur", "Lait"];
  const count = (list: string[], word: string) => list.filter((item) => item === word).length;
  for (const word of new Set(expected)) assert.ok(count(written, word) >= count(expected, word), word);
});

test("the table header comes back on each page, and a heading is never alone at the bottom", () => {
  const pages = layoutSheet(fiche, measure);
  const tablePages = pages.filter((page) => texts(page).some((item) => item.text.startsWith("produit")));
  assert.ok(tablePages.length > 1);
  for (const page of tablePages) assert.equal(texts(page).filter((item) => item.text === "Ingrédient").length, 1);
  for (let filler = 1; filler < 70; filler += 1) {
    const result = layoutSheet(
      [{ type: "text", inline: plain(Array.from({ length: filler }, () => "ligne").join("\n")) }, { type: "heading", level: 2, inline: plain("Titre") }, { type: "list", ordered: false, items: [plain("suite")] }],
      measure
    );
    const page = result.find((items) => texts(items).some((item) => item.text === "Titre"));
    assert.ok(page && texts(page).some((item) => item.text === "suite"), `${filler} lignes`);
  }
});

test("a word wider than its column is cut, not printed over the next one", () => {
  const pages = layoutSheet([{ type: "text", inline: plain("x".repeat(400)) }], measure);
  assertInside(pages);
  assert.equal(words(pages).join("").length, 400);
});
