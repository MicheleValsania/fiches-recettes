import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { guidedPaths } from "../../src/utils/guidedPaths.ts";

const LANGS = ["fr", "it", "en"] as const;

// Le nom d'un bouton peut changer ; le parcours qui le cite doit suivre.
const sources = ["src/i18n.ts", "src/i18nFoodSafety.ts", "src/components/McpTokensPanel.tsx", "src/components/ProposalsPage.tsx"]
  .map((path) => readFileSync(path, "utf8"))
  .join("\n");
const EXAMPLES = /^\d/; // « 500 g » : une quantité, pas un bouton

test("every button named by a guided path exists in the interface", () => {
  for (const lang of LANGS) {
    for (const path of guidedPaths(lang, true)) {
      for (const step of path.steps) {
        const quoted = [...step.text.matchAll(/«\s*([^»]+?)\s*»|“([^”]+)”/g)].map((match) => match[1] ?? match[2]);
        for (const name of quoted.filter((text) => !EXAMPLES.test(text))) {
          assert.ok(sources.includes(`"${name}`), `${lang}, ${path.id}: « ${name} »`);
        }
      }
    }
  }
});

test("the same paths and steps in every language; the AI path is for managers", () => {
  const shape = (lang: (typeof LANGS)[number]) => guidedPaths(lang, true).map((path) => [path.id, path.steps.map((step) => step.targets)]);
  assert.deepEqual(shape("it"), shape("fr"));
  assert.deepEqual(shape("en"), shape("fr"));
  for (const path of guidedPaths("fr", true)) for (const step of path.steps) assert.ok(step.title && step.text, path.id);
  assert.ok(!guidedPaths("fr", false).some((path) => path.id === "ai"));
});
