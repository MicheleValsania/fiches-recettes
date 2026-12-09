# CookOps Integration Contract

Last updated: 2026-02-26

## Scope
This document defines how `cookops` and `fiches-recettes` should exchange data with stable IDs and predictable behavior.

## Roles
- `cookops`: master for inventory, supplier catalogs, invoice/BL extraction, receiving controls, reconciliations.
- `fiches-recettes`: authoring and execution layer for recipes/fiches and food-cost computation.

## Core integration principle
Use stable product identity from `cookops` into fiche ingredients:
- `supplierId`
- `supplierProductId`

When these IDs are present, food-cost lookup in `fiches-recettes` is deterministic.

## Current backend API surface (`fiches-recettes`)
- `GET /api/health`
- `GET /api/fiches` (active fiches only; `?archived=only` for archived ones, `?archived=include` for all, each with `archivedAt`)
- `GET /api/fiches/:id` (archived fiches included: sub-recipes keep resolving)
- `PATCH /api/fiches/:id/archive` (`{ "archived": true|false }`; returns `archivedAt` and `usedBy`, the active fiches using it as a sub-recipe)
- `POST /api/fiches` (upsert by `id`)
- `DELETE /api/fiches/:id`
- `GET /api/categories`
- `GET /api/suppliers`
- `POST /api/suppliers`
- `PUT /api/suppliers/:id`
- `DELETE /api/suppliers/:id`
- `GET /api/suppliers/:id/products`
- `POST /api/suppliers/:id/products`
- `PUT /api/suppliers/:id/products/:productId`
- `PUT /api/suppliers/:id/products/:productId/name`
- `DELETE /api/suppliers/:id/products/:productId`

## Canonical fiche structure
Entity: `FicheTechnique`
- `id`, `title`, `category`, `portions`
- `ingredients[]`: `name`, `displayName`, `qty`, `note`, `supplier`, `supplierId`, `supplierProductId`, `unitPrice`, `unitPriceUnit`
- `allergens[]`
- `haccpProfiles[]`
- `storageProfiles[]`
- `labelHints`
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

Normalization removes case/diacritics and normalizes spaces/symbols.

## Integration requirements for CookOps
1. Keep supplier IDs and supplier-product IDs stable over time.
2. Push supplier catalog updates to `fiches-recettes` via supplier/product endpoints.
3. Ensure each fiche ingredient sent from `cookops` includes:
   - `supplierId`
   - `supplierProductId`
   - canonical product `name`
4. Keep `unitPrice/unit` updated in supplier products (operational cost baseline).
5. Use fiche upsert (`POST /api/fiches`) for final recipe payload persistence.

## Recommended sync flow
1. `cookops` creates/updates supplier and supplier_products in `fiches-recettes`.
2. `cookops` sends fiche payloads with mapped ingredient references.
3. `fiches-recettes` computes food-cost from synchronized catalog values.
4. `fiches-recettes` exports JSON v1.1 for downstream analytics/ingest validation.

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
- `haccp_profiles`
- `storage_profiles`
- `label_hints`

## Data quality rules
- Use UTC ISO timestamps.
- Avoid changing semantic meaning of existing IDs.
- Prefer explicit ID mapping over text-based matching.
- Keep `unitPrice/unit` operationally consistent for each product.
- Validate non-empty `id` on fiche and product entities.

## Known gaps (current app)
- No auth/versioning on API.
- No pagination.
- No dedicated endpoint for aggregated demand by service window.
- Limited server-side schema validation.

## Next integration milestones
1. Add API versioning (`/api/v1/...`) and token auth.
2. Add bulk upsert endpoints for suppliers/products/fiches.
3. Add endpoint to compute required quantities from selected fiches:
   - input: fiches + quantities
   - output: aggregated supplier-product requirements
4. Add provenance metadata (`source_system`, `source_event_id`, `synced_at`).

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
- Product resolution: `fiches_product_id`, otherwise supplier (id or normalized name) + `source_code`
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
