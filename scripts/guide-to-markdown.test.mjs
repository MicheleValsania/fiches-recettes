import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { GUIDE_URL, guideToMarkdown } from "./guide-to-markdown.mjs";

const html = fs.readFileSync(new URL("../public/guide/index.html", import.meta.url), "utf8");
const markdown = guideToMarkdown(html);

test("every section of the guide is in the text version", () => {
  const sections = [...html.matchAll(/<h2 id="[^"]+">([^<]+)<\/h2>/g)].map((m) => m[1].replace(/&#39;/g, "'"));
  assert.ok(sections.length >= 9);
  for (const title of sections) assert.ok(markdown.includes(`## ${title}`), title);
  assert.ok(markdown.startsWith("# Guide d'utilisation\n"));
});

test("tables, lists and code survive as markdown", () => {
  assert.ok(markdown.includes("| Quantité dans la fiche | Prix unitaire du produit | Résultat |"));
  assert.ok(markdown.includes("| 0,2 kg | 4,90 €/l | pas de coût : unités incompatibles |"));
  assert.ok(markdown.includes("1. **Le fournisseur**"));
  assert.ok(markdown.includes("```\nFournisseur;Produit;Code fournisseur;"));
});

test("links are absolute, page furniture is left out", () => {
  assert.ok(markdown.includes(`(${GUIDE_URL}#unites)`));
  assert.ok(!markdown.includes("Sommaire"));
  assert.ok(!markdown.includes("Retour à Fiches-Recettes"));
  assert.ok(!/<[a-z]/.test(markdown));
});
