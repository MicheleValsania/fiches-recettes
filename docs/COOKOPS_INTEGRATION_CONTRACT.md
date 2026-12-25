# CookOps Integration Contract

Last updated: 2026-12-10

## Scope
This document defines how `cookops` and `fiches-recettes` should exchange data with stable IDs and predictable behavior.

## Roles
- `fiches-recettes`: owner of the supplier/product catalog (names, supplier codes, operational prices), of the
  fiches and of the theoretical food cost.
- `cookops`: invoices and delivery notes, receiving controls, reconciliations. It sends the **real purchase price**
  of validated invoice lines and the supplier codes it has confirmed; it reads fiches (JSON v1.1) to compute
  purchase quantities.

## Core integration principle
Fiches ids (`supplierId`, `supplierProductId`) are stable and are the link keys. CookOps links its own products
to Fiches products once (suggested by name, confirmed by a person), then uses the supplier code or
`fiches_product_id`. Prices are never matched by product name.

## Authentication and API reference
- CookOps calls Fiches with `X-Service-Token: <FICHES_SERVICE_TOKEN>` (same value as CookOps' `FICHES_API_SERVICE_TOKEN`).
  It always works in the tenant `DEFAULT_TENANT_ID`; it never chooses a tenant.
- User sessions cannot call the `/api/integration/*` endpoints (403).
- Full endpoint list, roles and the food-cost response contract: [`API.md`](API.md) (Italian).
- Every service write (prices, product codes) is recorded in the operations log (`audit_log`, author `service`).

## Canonical fiche structure
Entity: `FicheTechnique`
- `id`, `title`, `category`, `portions`
- `ingredients[]`: `name`, `displayName`, `qty`, `note`, `supplier`, `supplierId`, `supplierProductId`, `unitPrice`, `unitPriceUnit`
- `allergens[]`
- `foodSafety`: `service`, `controls[]`, `storage[]` (hygiene and storage rules)
- `validation`: `validatedAt`, `validatedBy`, `fingerprint` (written by the API only)
- `haccpProfiles[]`, `storageProfiles[]`, `labelHints`: legacy, unreviewed; do not read them
- `createdAt`, `updatedAt`

## Supplier/product model
Entity: `Supplier`
- `id`, `name`

Entity: `SupplierProduct`
- `id`, `supplierId`, `name`
- `supplierCode` (supplier reference code)
- `sourcePrice`, `sourceUnit` (source/origin price)
- `unitPrice`, `unit` (operational price used for food cost)

## Food-cost resolution logic (actual behavior)
Price matching order for each ingredient:
1. `ingredient.supplierProductId` exact match
2. fallback `ingredient.supplierId + normalized(ingredient.name)`
3. fallback `normalized(ingredient.supplier) + normalized(ingredient.name)`

Names are compared with `normalizeName` from `src/utils/nameMatch.ts` (lower case, no accents, no punctuation,
single spaces): « Crème 35% » = « Crème 35 % ». The API, the app and `npm run fiches:relier` use the same function
(since December 2026, PR #40). The computed cost is also available from the API: `GET /api/fiches/:id/costing`.

## Sync flow (current)
1. CookOps reads the catalog: `GET /api/integration/catalog`.
2. A person confirms the links in CookOps; CookOps writes the missing supplier codes:
   `POST /api/integration/supplier-product-codes` (never overwrites an existing code).
3. For every validated invoice, CookOps pushes the prices: `POST /api/integration/supplier-prices`.
   Fiches converts units, keeps the history and flags large variations.
4. Fiches computes the food cost from its catalog (app and `GET /api/fiches/:id/costing`).
5. CookOps reads the fiches, automatically through this API with the service token (`GET /api/fiches`, active
   fiches only) or from a JSON v1.1 export file, stores snapshots, expands sub-recipes and computes purchase
   quantities.

## JSON v1.1 export (recommended machine contract)
Envelope fields:
- `export_version`
- `exported_at`
- `source_app`
- `fiches[]`
- `warnings[]`

Important fiche-level fields in export:
- `fiche_id`, `title`, `updated_at`, `category`
- `ingredients[].supplier_id`
- `ingredients[].supplier_product_id`
- `ingredients[].unit_price_value`
- `ingredients[].unit_price_unit`
- `storage_profiles`: built from `foodSafety.storage` only
- `food_safety`: controls and the origin of each shelf life (`pending` = not validated yet)
- `review_status`: `to_review`, `changed` or `validated`; use a shelf life only when `validated`
- `haccp_profiles` is always empty and `label_hints` always null (labels are managed in CookOps)

## Data quality rules
- Use UTC ISO timestamps.
- Avoid changing semantic meaning of existing IDs.
- Prefer explicit ID mapping over text-based matching.
- Keep `unitPrice/unit` operationally consistent for each product.
- Validate non-empty `id` on fiche and product entities.

## Known gaps
- No API versioning (`/api/v1`) and no pagination on lists.
- Error bodies are not yet uniform (`{ error }` on older routes, `{ ok, code, message }` on newer ones).
- No endpoint for aggregated purchase quantities from fiches × portions yet (planned as MCP `build_order_list`).
- After merging two duplicate products in Fiches, CookOps links to the removed product must be redone in CookOps.

## Minimal payload examples
Create/update supplier:
```json
{ "name": "AEM" }
```

Create/update supplier product:
```json
{
  "name": "Cabillaud pane",
  "supplierCode": "AEM-POI-001",
  "sourcePrice": 12.5,
  "sourceUnit": "kg",
  "unitPrice": 15.2,
  "unit": "kg"
}
```

Ingredient reference inside fiche:
```json
{
  "name": "Cabillaud pane",
  "qty": "130 g",
  "supplier": "AEM",
  "supplierId": "b7673b4e-7f37-46b5-bf8e-1d7a287afbe2",
  "supplierProductId": "PRODUCT_UUID"
}
```

## Purchase prices from CookOps invoices (since December 2026)

CookOps pushes the real purchase price of every validated invoice line. Fiches stays
the owner of the product catalog and of the theoretical food cost.

`POST /api/integration/supplier-prices` — `X-Service-Token` only (403 for user sessions).

```json
{
  "updates": [
    {
      "ref": "cookops:invoice-line:<uuid>",
      "fiches_product_id": "<optional Fiches product id>",
      "fiches_supplier_id": "<optional Fiches supplier id>",
      "supplier_name": "METRO",
      "supplier_code": "B01",
      "unit_price": "11.80",
      "unit": "kg",
      "pack_qty": "5",
      "pack_unit": "l",
      "effective_date": "2026-12-03",
      "document_ref": "FAC-001"
    }
  ]
}
```

Rules:
- Product resolution: `fiches_product_id`, otherwise supplier (id or `normalizeName`) + `source_code`
  (case and spaces ignored). Never by product name. Several matches → `ambiguous`.
- The price is converted to the product unit (kg/g, l/cl/ml; pc ↔ measure through `pack_qty`/`pack_unit`).
  Incompatible units → `unit_mismatch`, the product is not touched.
- `ref` is idempotent (`duplicate`); an update older than the last applied invoice is `stale`.
- Every change is stored in `supplier_product_price_history` (sources `manual`, `csv`, `cookops`).
  CookOps changes with |variation| ≥ `PRICE_CHANGE_ALERT_PCT` (default 15) are flagged.
- Result statuses: `updated`, `unchanged`, `not_found`, `ambiguous`, `unit_mismatch`, `stale`,
  `duplicate`, `invalid`. Maximum 500 updates per call, applied in one transaction.

User endpoints: `GET /api/price-changes?pending=true|false`, `POST /api/price-changes/:id/acknowledge`,
`GET /api/suppliers/:id/products/:productId/price-history`.

## Sub-recipes, yield and selling price (export v1.1, additive fields)

Fiche fields (in the editor and in `data`):
- `batchYieldQty` + `batchYieldUnit`: total quantity produced (e.g. 5 l of stock). Without it, a sub-recipe
  is costed per portion (`pc`).
- `sellingPriceTtc` + `vatRatePct` (default 10): menu price per portion. Food cost %, margin and multiplier
  are computed on the price excluding VAT.

Ingredient fields:
- `subFicheId`: the ingredient is another fiche; its unit cost is that fiche's total cost divided by its
  batch yield (or portions). Cycles and more than 5 nested levels are reported, never looped.
- `yieldPct`: usable yield after trimming; the line quantity is net, cost and purchase quantity use
  `qty / (yieldPct / 100)`.
- `notCosted`: left out of the cost on purpose (water, salt, a few herbs). The line costs 0 and does not
  make the fiche cost incomplete. It is still a real ingredient: purchase quantities are unaffected.
  Exported as `ingredients[].not_costed` (boolean, additive).

Export v1.1 adds `ingredients[].sub_fiche_id`, `ingredients[].yield_pct`, `batch_yield {value, unit}` and
`selling_price {ttc, vat_rate_pct}` (null when not set). Sub-recipe lines carry no catalog price.
CookOps expands sub-recipes by `sub_fiche_id` first (title match only as fallback), scales them by batch
yield when units are compatible (otherwise by portions) and applies `yield_pct` to purchase quantities.

## Product code reconciliation (service endpoints)

Fiches products were historically created without supplier codes. CookOps links its invoice products to
Fiches products once (suggested by name, confirmed by a person) and writes the supplier code back, so the
code becomes the link key.

- `GET /api/integration/catalog` (service token): suppliers of the service tenant with their products
  (`id`, `name`, `supplier_code`, `unit_price`, `unit`).
- `POST /api/integration/supplier-product-codes` (service token), `{ "updates": [{ "fiches_product_id", "supplier_code" }] }`:
  writes the code only on products without one. Statuses: `updated`, `unchanged` (same code),
  `already_coded` (another code exists, never overwritten), `conflict` (code used by another product of the
  same supplier), `not_found`, `invalid`.

In the supplier price list, products without code are highlighted with a counter.
