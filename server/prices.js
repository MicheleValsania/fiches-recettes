import crypto from "node:crypto";

// Une seule normalisation des noms pour l'application, l'API et les scripts (Specifica MCP v1.3, 4.2) :
// minuscules, sans accents ni ponctuation. « Crème 35% » = « Crème 35 % ».
import { normalizeName as normalizeSharedName } from "../src/utils/nameMatch.ts";

/** normalizeName de l'application, tolérant une valeur absente (lignes venues de la base ou de CookOps). */
export const normalizeName = (value) => normalizeSharedName(String(value ?? ""));

export const PRICE_SOURCES = ["manual", "csv", "cookops"];
export const MAX_SERVICE_PRICE_UPDATES = 500;

const UNIT_ALIASES = {
  kg: "kg",
  g: "g",
  gr: "g",
  l: "l",
  lt: "l",
  ml: "ml",
  cl: "cl",
  pc: "pc",
  pcs: "pc",
  pz: "pc",
  piece: "pc",
  pieces: "pc",
  unit: "pc",
  unite: "pc",
};

// Size of each unit expressed in its dimension's base unit (g or ml).
const UNIT_SIZES = {
  kg: { dimension: "mass", size: 1000 },
  g: { dimension: "mass", size: 1 },
  l: { dimension: "volume", size: 1000 },
  cl: { dimension: "volume", size: 10 },
  ml: { dimension: "volume", size: 1 },
};

export function normalizeUnit(value) {
  const key = String(value ?? "").trim().toLowerCase();
  return UNIT_ALIASES[key] || null;
}

export function normalizeCode(value) {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, "");
}

function toPositiveNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function roundPrice(value) {
  return Math.round(value * 10000) / 10000;
}

/**
 * Price per `fromUnit` -> price per `toUnit`, between units of the same dimension.
 * Returns null when the units are not comparable.
 */
function convertBetweenMeasures(price, fromUnit, toUnit) {
  if (fromUnit === toUnit) return price;
  const from = UNIT_SIZES[fromUnit];
  const to = UNIT_SIZES[toUnit];
  if (!from || !to || from.dimension !== to.dimension) return null;
  return (price * to.size) / from.size;
}

/**
 * Convert a purchase price to the unit used by a Fiches product.
 * `pack` describes the content of one piece ({ qty, unit }) and allows pc <-> kg/l conversions.
 */
export function convertUnitPrice(price, fromUnit, toUnit, pack = null) {
  const amount = toPositiveNumber(price);
  const from = normalizeUnit(fromUnit);
  const to = normalizeUnit(toUnit);
  if (amount == null || !from || !to) return null;

  const direct = from === to ? amount : convertBetweenMeasures(amount, from, to);
  if (direct != null) return roundPrice(direct);

  const packQty = toPositiveNumber(pack?.qty);
  const packUnit = normalizeUnit(pack?.unit);
  if (packQty == null || !packUnit || packUnit === "pc") return null;

  if (from === "pc") {
    // price per piece -> price per pack unit -> price per target unit
    const converted = convertBetweenMeasures(amount / packQty, packUnit, to);
    return converted == null ? null : roundPrice(converted);
  }
  if (to === "pc") {
    // price per measure -> price per pack unit -> price per piece
    const perPackUnit = convertBetweenMeasures(amount, from, packUnit);
    return perPackUnit == null ? null : roundPrice(perPackUnit * packQty);
  }
  return null;
}

export function priceChangePct(previous, next) {
  const before = Number(previous);
  const after = Number(next);
  if (!Number.isFinite(before) || before <= 0 || !Number.isFinite(after)) return null;
  return Math.round(((after - before) / before) * 10000) / 100;
}

export function isFlaggedChange(changePct, thresholdPct) {
  if (changePct == null) return false;
  return Math.abs(changePct) >= thresholdPct;
}

function isIsoDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? "")) && !Number.isNaN(Date.parse(value));
}

export function validateServiceUpdate(raw) {
  const update = raw && typeof raw === "object" ? raw : {};
  const ref = String(update.ref ?? "").trim();
  if (!ref || ref.length > 200) return { error: "invalid_ref" };
  const unitPrice = toPositiveNumber(update.unit_price);
  if (unitPrice == null) return { ref, error: "invalid_unit_price" };
  const unit = normalizeUnit(update.unit);
  if (!unit) return { ref, error: "invalid_unit" };
  const effectiveDate = update.effective_date ? String(update.effective_date) : null;
  if (effectiveDate && !isIsoDate(effectiveDate)) return { ref, error: "invalid_effective_date" };

  const optionalText = (value) => {
    const text = String(value ?? "").trim();
    return text || null;
  };

  return {
    value: {
      ref,
      unitPrice,
      unit,
      effectiveDate,
      productId: optionalText(update.fiches_product_id),
      supplierId: optionalText(update.fiches_supplier_id),
      supplierName: optionalText(update.supplier_name),
      supplierCode: optionalText(update.supplier_code),
      pack: { qty: update.pack_qty ?? null, unit: update.pack_unit ?? null },
      documentRef: optionalText(update.document_ref),
    },
  };
}

export async function ensurePriceHistorySchema(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS supplier_product_price_history (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      supplier_product_id TEXT NOT NULL REFERENCES supplier_products(id) ON DELETE CASCADE,
      previous_unit_price NUMERIC,
      previous_unit TEXT,
      unit_price NUMERIC,
      unit TEXT,
      change_pct NUMERIC,
      source TEXT NOT NULL CHECK (source IN ('manual', 'csv', 'cookops')),
      source_ref TEXT,
      source_unit_price NUMERIC,
      source_unit TEXT,
      document_ref TEXT,
      effective_date DATE,
      flagged BOOLEAN NOT NULL DEFAULT false,
      acknowledged_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE INDEX IF NOT EXISTS price_history_product_idx
      ON supplier_product_price_history (tenant_id, supplier_product_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS price_history_flagged_idx
      ON supplier_product_price_history (tenant_id, created_at DESC)
      WHERE flagged AND acknowledged_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS price_history_source_ref_key
      ON supplier_product_price_history (tenant_id, source, source_ref)
      WHERE source_ref IS NOT NULL;
  `);
}

async function insertHistory(client, row) {
  await client.query(
    `INSERT INTO supplier_product_price_history (
       id, tenant_id, supplier_product_id, previous_unit_price, previous_unit, unit_price, unit,
       change_pct, source, source_ref, source_unit_price, source_unit, document_ref, effective_date, flagged
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      crypto.randomUUID(),
      row.tenantId,
      row.productId,
      row.previousUnitPrice,
      row.previousUnit,
      row.unitPrice,
      row.unit,
      row.changePct,
      row.source,
      row.sourceRef ?? null,
      row.sourceUnitPrice ?? null,
      row.sourceUnit ?? null,
      row.documentRef ?? null,
      row.effectiveDate ?? null,
      Boolean(row.flagged),
    ]
  );
}

/**
 * Record a manual or CSV price change. Does nothing when price and unit are unchanged.
 */
export async function recordPriceChange(client, { tenantId, productId, previous, next, source }) {
  const safeSource = PRICE_SOURCES.includes(source) && source !== "cookops" ? source : "manual";
  const previousPrice = previous?.unitPrice == null ? null : Number(previous.unitPrice);
  const nextPrice = next?.unitPrice == null || next.unitPrice === "" ? null : Number(next.unitPrice);
  const previousUnit = previous?.unit ?? null;
  const nextUnit = next?.unit ?? null;
  if (previousPrice === nextPrice && previousUnit === nextUnit) return false;
  if (nextPrice == null && previousPrice == null) return false;

  await insertHistory(client, {
    tenantId,
    productId,
    previousUnitPrice: previousPrice,
    previousUnit,
    unitPrice: nextPrice,
    unit: nextUnit,
    changePct: previousUnit === nextUnit ? priceChangePct(previousPrice, nextPrice) : null,
    source: safeSource,
    flagged: false,
  });
  return true;
}

async function resolveProduct(client, tenantId, update) {
  if (update.productId) {
    const { rows } = await client.query(
      "SELECT id, unit_price, unit FROM supplier_products WHERE id = $1 AND tenant_id = $2",
      [update.productId, tenantId]
    );
    if (rows[0]) return { product: rows[0] };
  }

  const code = normalizeCode(update.supplierCode);
  if (!code) return { status: "not_found" };

  let supplierIds = [];
  if (update.supplierId) {
    const { rows } = await client.query(
      "SELECT id FROM suppliers WHERE id = $1 AND tenant_id = $2",
      [update.supplierId, tenantId]
    );
    supplierIds = rows.map((row) => row.id);
  }
  if (supplierIds.length === 0 && update.supplierName) {
    const { rows } = await client.query("SELECT id, name FROM suppliers WHERE tenant_id = $1", [tenantId]);
    const wanted = normalizeName(update.supplierName);
    supplierIds = rows.filter((row) => normalizeName(row.name) === wanted).map((row) => row.id);
  }
  if (supplierIds.length === 0) return { status: "not_found" };

  const { rows: candidates } = await client.query(
    `SELECT id, unit_price, unit, source_code
     FROM supplier_products
     WHERE tenant_id = $1 AND supplier_id = ANY($2) AND source_code IS NOT NULL`,
    [tenantId, supplierIds]
  );
  const matches = candidates.filter((row) => normalizeCode(row.source_code) === code);
  if (matches.length === 1) return { product: matches[0] };
  return { status: matches.length > 1 ? "ambiguous" : "not_found" };
}

/**
 * Apply purchase prices pushed by CookOps (validated invoices) to the tenant's products.
 */
export async function applyServicePriceUpdates(client, { tenantId, updates, thresholdPct }) {
  const results = [];
  for (const raw of updates) {
    const parsed = validateServiceUpdate(raw);
    if (parsed.error) {
      results.push({ ref: parsed.ref ?? null, status: "invalid", reason: parsed.error });
      continue;
    }
    const update = parsed.value;

    const { rows: duplicates } = await client.query(
      `SELECT 1 FROM supplier_product_price_history
       WHERE tenant_id = $1 AND source = 'cookops' AND source_ref = $2`,
      [tenantId, update.ref]
    );
    if (duplicates[0]) {
      results.push({ ref: update.ref, status: "duplicate" });
      continue;
    }

    const resolved = await resolveProduct(client, tenantId, update);
    if (!resolved.product) {
      results.push({ ref: update.ref, status: resolved.status });
      continue;
    }
    const product = resolved.product;
    // Lock the product row so concurrent pushes apply in order.
    await client.query("SELECT 1 FROM supplier_products WHERE id = $1 FOR UPDATE", [product.id]);

    if (update.effectiveDate) {
      const { rows: newer } = await client.query(
        `SELECT 1 FROM supplier_product_price_history
         WHERE tenant_id = $1 AND supplier_product_id = $2 AND source = 'cookops'
           AND effective_date > $3::date
         LIMIT 1`,
        [tenantId, product.id, update.effectiveDate]
      );
      if (newer[0]) {
        results.push({ ref: update.ref, status: "stale", product_id: product.id });
        continue;
      }
    }

    const targetUnit = normalizeUnit(product.unit) || update.unit;
    const converted = convertUnitPrice(update.unitPrice, update.unit, targetUnit, update.pack);
    if (converted == null) {
      results.push({
        ref: update.ref,
        status: "unit_mismatch",
        product_id: product.id,
        product_unit: product.unit,
        unit: update.unit,
      });
      continue;
    }

    const previousPrice = product.unit_price == null ? null : Number(product.unit_price);
    const changePct = priceChangePct(previousPrice, converted);
    const flagged = isFlaggedChange(changePct, thresholdPct);

    if (previousPrice === converted && normalizeUnit(product.unit) === targetUnit) {
      results.push({ ref: update.ref, status: "unchanged", product_id: product.id, unit_price: converted });
      continue;
    }

    await client.query(
      `UPDATE supplier_products
       SET unit_price = $1, unit = $2, updated_at = now()
       WHERE id = $3 AND tenant_id = $4`,
      [converted, targetUnit, product.id, tenantId]
    );
    await insertHistory(client, {
      tenantId,
      productId: product.id,
      previousUnitPrice: previousPrice,
      previousUnit: product.unit ?? null,
      unitPrice: converted,
      unit: targetUnit,
      changePct,
      source: "cookops",
      sourceRef: update.ref,
      sourceUnitPrice: update.unitPrice,
      sourceUnit: update.unit,
      documentRef: update.documentRef,
      effectiveDate: update.effectiveDate,
      flagged,
    });
    results.push({
      ref: update.ref,
      status: "updated",
      product_id: product.id,
      previous_unit_price: previousPrice,
      unit_price: converted,
      unit: targetUnit,
      change_pct: changePct,
      flagged,
    });
  }

  const summary = {};
  for (const result of results) summary[result.status] = (summary[result.status] || 0) + 1;
  return { results, summary };
}
