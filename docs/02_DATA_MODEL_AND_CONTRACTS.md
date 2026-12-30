# Data Model and Contracts

Last updated: 2026-12-26

## Goal
One place in a fiche for what the team must respect every time: steps to control and shelf life.
Readings, lots, dates and labels belong to CookOps.

Reference implementation:
- `src/types/fiche.ts` (types)
- `src/utils/foodSafety.ts` (rules, reference values, fingerprint; shared by the app and the API)
- `src/utils/foodSafetyText.ts`, `src/i18nFoodSafety.ts` (texts in fr, it, en)
- `src/utils/allergens.ts` (the 14 allergens)
- `server/ficheValidation.js` (validation route)
- `src/utils/exportV11.ts` (export)

## `foodSafety`
- `service`: `immediate`, `advance`, or empty when not answered.
- `controls[]`, one per `type`: `cooking`, `cooling`, `vacuum`, `reheating`, `hot_holding`, `freezing`,
  `thawing`, `raw_fish`. `tempC` is always a core temperature. `time` is minutes at the core for cooking,
  maximum hours otherwise. Low-temperature cooking also needs `bathTempC` and `thicknessMm`.
  `check` and `action` are stored only when the chef changes the proposed sentence.
- `storage[]`: `mode`, `tempMaxC`, `duration`, `unit`, `source`, `proof`, `reason`. This is the only place where a
  shelf life is written. It is ignored when `service` is `immediate`.
- Numbers are kept as typed; read them with `safetyNumber`.

Reference values come from the GBPH Restaurateur (November 2015), with the page in the code. They are proposals.
A less strict setting asks for a reason. The app does not certify compliance.

## `validation`
Written only by `POST /api/fiches/:id/validate` (owner or admin). A value sent by a client is ignored.
It stores who, when, and a fingerprint of ingredients (name, quantity, note, sub-recipe), steps, allergens and
`foodSafety`. If the fingerprint no longer matches, the fiche is to review again. Prices and suppliers do not count.
Known limit: a change inside a sub-recipe does not affect the dishes that use it.

## Allergens
`allergens` stays a list of texts. The app writes the French name of one of the 14 allergens. Older free texts are
recognised when possible; the others are shown as an error and block the validation. Nothing is rewritten silently.
The editor compares them with those of the sub-recipes, all levels (`src/utils/subRecipeAllergens.ts`): it warns, it
never adds one and never blocks the validation. A base that is not validated is listed as "to check".

## `revision` and proposals
`fiches.revision` is a column, not part of the stored data. It increases on every save and on every applied proposal,
not when prices or names are synchronised. The API returns it with the fiche; a save that sends an older one is refused.

`proposals` keeps the requested changes, a before/after view and a digest of the touched fields. Applying a proposal
rebuilds the fiche from its current data, so untouched fields, product links and prices are kept
(`server/ficheChanges.js`, `server/proposals.js`).

## Legacy fields
`haccpProfiles`, `storageProfiles` and `labelHints` stay in the database, unreviewed. They are no longer shown or
exported. Removing them is a separate step, with a backup and an explicit approval.

## Decision log
- 2026-02-26: `storageProfiles` canonical for shelf life (superseded).
- 2026-12-25: single `foodSafety` block; labels leave Fiches; old profiles are not migrated.
