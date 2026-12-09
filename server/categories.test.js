import assert from "node:assert/strict";
import test from "node:test";

import { buildSetupPlan } from "./categories.js";

test("one site gets its template's bases and menu together", () => {
  const plan = buildSetupPlan({ lang: "fr", sites: [{ template: "pizzeria" }] });
  assert.equal(plan.length, 1);
  assert.equal(plan[0].name, "Pizzeria");
  assert.ok(plan[0].categories.includes("Pâte à pizza"));
  assert.ok(plan[0].categories.includes("Pizza rouge"));
});

test("several sites share one group of bases, without duplicates", () => {
  const plan = buildSetupPlan({
    lang: "fr",
    sites: [
      { template: "restaurant", name: "Restaurant" },
      { template: "snack", name: "Snack-bar" },
    ],
  });
  assert.deepEqual(
    plan.map((site) => site.name),
    ["Commun", "Restaurant", "Snack-bar"]
  );
  const shared = plan[0].categories;
  assert.equal(shared.filter((name) => name === "Sauce").length, 1);
  assert.ok(!plan[1].categories.includes("Sauce"));
  assert.ok(plan[2].categories.includes("Burger"));
});

test("names follow the chosen language; custom creates an empty site", () => {
  const plan = buildSetupPlan({ lang: "it", sites: [{ template: "restaurant" }, { template: "custom", name: "Bar" }] });
  assert.equal(plan[0].name, "Comune");
  assert.ok(plan[1].categories.includes("Antipasto"));
  assert.deepEqual(plan[2], { name: "Bar", categories: [] });
});

test("invalid choices are refused", () => {
  assert.throws(() => buildSetupPlan({ lang: "fr", sites: [{ template: "nope" }] }), /invalid_template/);
  assert.throws(
    () => buildSetupPlan({ lang: "fr", sites: [{ template: "snack", name: "A" }, { template: "bar", name: "a" }] }),
    /duplicate_site/
  );
  assert.throws(() => buildSetupPlan({ lang: "fr", sites: [{ template: "bar", name: " " }] }), /invalid_name/);
  assert.deepEqual(buildSetupPlan({ lang: "fr", sites: [] }), []);
});
