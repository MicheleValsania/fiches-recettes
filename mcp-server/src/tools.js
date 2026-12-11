import { z } from "zod";

// Une seule normalisation des noms pour l'application, l'API, les scripts et ce serveur
// (Spécification MCP v1.3, §4.2) : même fichier, importé tel quel (Node ≥ 22.18).
import { normalizeName } from "../../src/utils/nameMatch.ts";

// Outils v0, lecture seule (Spécification MCP v1.3, §6.1). Aucun calcul ici : chaque outil lit
// l'API Express avec la credential de la personne, filtre ou met en forme, et rend le résultat.
// get_cost_impact et build_order_list viendront avec leurs routes Express (PR suivante).

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const SUPPLIER_CONCURRENCY = 4;

const id = (label) => z.string().trim().min(1).max(100).describe(label);
const query = z.string().trim().max(120).optional().describe("Texte à chercher (accents, casse et ponctuation ignorés).");
const limit = z.number().int().min(1).max(MAX_LIMIT).optional().describe(`Nombre maximal de résultats (défaut ${DEFAULT_LIMIT}).`);

function ok(data) {
  return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
}

function fail(error) {
  const { status: _status, ...payload } = error;
  return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload, isError: true };
}

const matches = (needle) => {
  const normalized = needle ? normalizeName(needle) : "";
  return (text) => !normalized || normalizeName(String(text ?? "")).includes(normalized);
};

function page(items, max) {
  const size = max ?? DEFAULT_LIMIT;
  return { items: items.slice(0, size), total: items.length, truncated: items.length > size };
}

async function mapLimited(items, worker, concurrency) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, run));
  return results;
}

const productView = (product, supplierName) => ({
  id: product.id,
  name: product.name,
  supplier_id: product.supplierId,
  supplier_name: supplierName,
  code: product.supplierCode ?? null,
  unit_price_ht: product.unitPrice == null ? null : Number(product.unitPrice),
  unit: product.unit ?? null,
  source_price_ht: product.sourcePrice == null ? null : Number(product.sourcePrice),
  source_unit: product.sourceUnit ?? null,
  updated_at: product.updatedAt ?? null,
});

/** Enregistre les outils sur un serveur MCP lié à une personne (`api` porte sa credential). */
export function registerReadTools(server, api) {
  server.registerTool(
    "list_fiches",
    {
      title: "Lister les fiches techniques",
      description:
        "Liste les fiches techniques de l'établissement (id, titre, catégorie, date de mise à jour). Par défaut sans les fiches archivées. Utiliser get_fiche pour le détail et le food cost.",
      inputSchema: {
        query,
        category: z.string().trim().max(80).optional().describe("Catégorie exacte (accents et casse ignorés)."),
        archived: z.enum(["exclude", "only", "include"]).optional().describe("exclude (défaut), only ou include."),
        limit,
      },
      annotations: READ_ONLY,
    },
    async ({ query: text, category, archived = "exclude", limit: max }) => {
      const result = await api.get(`/fiches?archived=${archived}`);
      if (!result.ok) return fail(result);
      const byTitle = matches(text);
      const wantedCategory = category ? normalizeName(category) : "";
      const fiches = result.data
        .filter((fiche) => byTitle(fiche.title))
        .filter((fiche) => !wantedCategory || normalizeName(String(fiche.category ?? "")) === wantedCategory)
        .map((fiche) => ({
          id: fiche.id,
          title: fiche.title,
          category: fiche.category ?? null,
          updated_at: fiche.updatedAt,
          archived: Boolean(fiche.archivedAt),
        }));
      const { items, total, truncated } = page(fiches, max);
      return ok({ fiches: items, total, truncated });
    }
  );

  server.registerTool(
    "get_fiche",
    {
      title: "Lire une fiche technique et son food cost",
      description:
        "Fiche complète (ingrédients, procédé, portions, prix de vente) et food cost calculé par Fiches. Si food_cost.complete est false, food_cost_pct est null : utiliser minimum_food_cost_pct comme borne inférieure et lire incomplete[] (données manquantes) ; not_costed[] liste les lignes volontairement à 0 (eau, sel), qui ne sont pas des manques.",
      inputSchema: { fiche_id: id("Identifiant de la fiche (list_fiches).") },
      annotations: READ_ONLY,
    },
    async ({ fiche_id }) => {
      const path = `/fiches/${encodeURIComponent(fiche_id)}`;
      const [fiche, costing] = await Promise.all([api.get(path), api.get(`${path}/costing`)]);
      if (!fiche.ok) return fail(fiche);
      if (!costing.ok) return fail(costing);
      const { ok: _ok, ...contract } = costing.data;
      return ok({ fiche: fiche.data, costing: contract });
    }
  );

  server.registerTool(
    "list_suppliers",
    {
      title: "Lister les fournisseurs",
      description: "Fournisseurs de l'établissement (id, nom).",
      inputSchema: { query, limit },
      annotations: READ_ONLY,
    },
    async ({ query: text, limit: max }) => {
      const result = await api.get("/suppliers");
      if (!result.ok) return fail(result);
      const byName = matches(text);
      const suppliers = result.data.filter((supplier) => byName(supplier.name)).map((supplier) => ({ id: supplier.id, name: supplier.name }));
      const { items, total, truncated } = page(suppliers, max);
      return ok({ suppliers: items, total, truncated });
    }
  );

  server.registerTool(
    "list_products",
    {
      title: "Lister les produits et leurs prix",
      description:
        "Produits des fournisseurs avec code, prix HT opérationnel et unité (et prix d'origine). Filtrer par fournisseur (supplier_id) et/ou par nom (query). Un fournisseur inconnu donne une liste vide.",
      inputSchema: { supplier_id: id("Identifiant du fournisseur (list_suppliers).").optional(), query, limit },
      annotations: READ_ONLY,
    },
    async ({ supplier_id, query: text, limit: max }) => {
      const suppliersResult = await api.get("/suppliers");
      if (!suppliersResult.ok) return fail(suppliersResult);
      const names = new Map(suppliersResult.data.map((supplier) => [supplier.id, supplier.name]));
      const supplierIds = supplier_id ? [supplier_id] : suppliersResult.data.map((supplier) => supplier.id);

      const lists = await mapLimited(
        supplierIds,
        (supplierId) => api.get(`/suppliers/${encodeURIComponent(supplierId)}/products`),
        SUPPLIER_CONCURRENCY
      );
      const failed = lists.find((result) => !result.ok);
      if (failed) return fail(failed);

      const byName = matches(text);
      const products = lists
        .flatMap((result) => result.data)
        .filter((product) => byName(product.name))
        .map((product) => productView(product, names.get(product.supplierId) ?? null))
        .sort((left, right) => left.name.localeCompare(right.name, "fr"));
      const { items, total, truncated } = page(products, max);
      return ok({ products: items, total, truncated });
    }
  );

  server.registerTool(
    "get_price_history",
    {
      title: "Historique des prix d'un produit",
      description:
        "Variations de prix d'un produit (100 dernières) : date, ancien et nouveau prix, variation %, source (manual, csv, cookops). supplier_id et product_id viennent de list_products. Un produit inconnu donne une liste vide.",
      inputSchema: {
        supplier_id: id("Identifiant du fournisseur du produit (list_products)."),
        product_id: id("Identifiant du produit (list_products)."),
      },
      annotations: READ_ONLY,
    },
    async ({ supplier_id, product_id }) => {
      const result = await api.get(
        `/suppliers/${encodeURIComponent(supplier_id)}/products/${encodeURIComponent(product_id)}/price-history`
      );
      if (!result.ok) return fail(result);
      const history = result.data.map((row) => ({
        date: row.effectiveDate ?? row.createdAt,
        previous_unit_price_ht: row.previousUnitPrice == null ? null : Number(row.previousUnitPrice),
        previous_unit: row.previousUnit ?? null,
        unit_price_ht: row.unitPrice == null ? null : Number(row.unitPrice),
        unit: row.unit ?? null,
        change_pct: row.changePct == null ? null : Number(row.changePct),
        source: row.source,
        document_ref: row.documentRef ?? null,
      }));
      return ok({ history, total: history.length });
    }
  );
}
