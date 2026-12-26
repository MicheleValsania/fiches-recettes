import { z } from "zod";

// Une seule normalisation des noms pour l'application, l'API, les scripts et ce serveur
// (Spécification MCP v1.3, §4.2) : même fichier, importé tel quel (Node ≥ 22.18).
import { normalizeName } from "../../src/utils/nameMatch.ts";
import { READ_ONLY, fail, id, ok } from "./toolHelpers.js";

// Outils v0, lecture seule (Spécification MCP v1.3, §6.1). Aucun calcul ici : chaque outil lit
// l'API Express avec la credential de la personne, filtre ou met en forme, et rend le résultat.
// get_cost_impact et build_order_list : calculs faits par Express (server/planning.js), jamais ici.

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

const query = z.string().trim().max(120).optional().describe("Texte à chercher (accents, casse et ponctuation ignorés).");
const limit = z.number().int().min(1).max(MAX_LIMIT).optional().describe(`Nombre maximal de résultats (défaut ${DEFAULT_LIMIT}).`);

const matches = (needle) => {
  const normalized = needle ? normalizeName(needle) : "";
  return (text) => !normalized || normalizeName(String(text ?? "")).includes(normalized);
};

function page(items, max) {
  const size = max ?? DEFAULT_LIMIT;
  return { items: items.slice(0, size), total: items.length, truncated: items.length > size };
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
        "Fiche complète (ingrédients, procédé, portions, prix de vente, hygiène) et food cost calculé par Fiches. review.status dit si une personne a validé la fiche (validated, changed : modifiée depuis, to_review) et review.issues ce qui manque pour la valider. Si food_cost.complete est false, food_cost_pct est null : utiliser minimum_food_cost_pct comme borne inférieure et lire incomplete[] (données manquantes) ; not_costed[] liste les lignes volontairement à 0 (eau, sel), qui ne sont pas des manques.",
      inputSchema: { fiche_id: id("Identifiant de la fiche (list_fiches).") },
      annotations: READ_ONLY,
    },
    async ({ fiche_id }) => {
      const path = `/fiches/${encodeURIComponent(fiche_id)}`;
      const [fiche, costing, review] = await Promise.all([api.get(path), api.get(`${path}/costing`), api.get(`${path}/review`)]);
      if (!fiche.ok) return fail(fiche);
      if (!costing.ok) return fail(costing);
      if (!review.ok) return fail(review);
      const { ok: _ok, ...contract } = costing.data;
      // Anciens blocs, jamais relus : une IA pourrait les prendre pour des durées et des températures validées.
      const { haccpProfiles: _haccp, storageProfiles: _storage, labelHints: _labels, ...data } = fiche.data;
      return ok({ fiche: data, costing: contract, review: { status: review.data.review_status, issues: review.data.issues } });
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
      const params = new URLSearchParams();
      if (supplier_id) params.set("supplier_id", supplier_id);
      if (text) params.set("query", text);
      const result = await api.get(`/products${params.size ? `?${params}` : ""}`);
      if (!result.ok) return fail(result);
      const products = result.data.map((product) => productView(product, product.supplierName ?? null));
      const { items, total, truncated } = page(products, max);
      return ok({ products: items, total, truncated });
    }
  );

  server.registerTool(
    "get_price_history",
    {
      title: "Historique des prix d'un produit",
      description:
        "Variations de prix d'un produit (100 dernières) : date, ancien et nouveau prix, variation %, source (manual, csv, cookops). product_id vient de list_products.",
      inputSchema: { product_id: id("Identifiant du produit (list_products).") },
      annotations: READ_ONLY,
    },
    async ({ product_id }) => {
      const result = await api.get(`/products/${encodeURIComponent(product_id)}/price-history`);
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

  server.registerTool(
    "get_cost_impact",
    {
      title: "Impact d'un nouveau prix sur les fiches",
      description:
        "Simule un nouveau prix HT pour un produit et rend les fiches touchées (directement ou via une sous-recette), avec le coût par portion et le food cost % avant → après. Rien n'est modifié. Les fiches au coût incomplet n'ont qu'une borne inférieure (food_cost_pct null).",
      inputSchema: {
        product_id: id("Identifiant du produit (list_products)."),
        new_unit_price: z.number().min(0).max(1_000_000).describe("Nouveau prix HT par unité."),
        unit: z.enum(["kg", "g", "l", "cl", "ml", "pc"]).optional().describe("Unité du nouveau prix (défaut : unité actuelle du produit)."),
      },
      annotations: READ_ONLY,
    },
    async ({ product_id, new_unit_price, unit }) => {
      const result = await api.post("/costing/impact", { product_id, new_unit_price, ...(unit ? { unit } : {}) });
      if (!result.ok) return fail(result);
      const { ok: _ok, ...impact } = result.data;
      return ok(impact);
    }
  );

  server.registerTool(
    "build_order_list",
    {
      title: "Liste d'achat pour un plan de production",
      description:
        "À partir de lignes de production (fiche × portions), rend les quantités à acheter par produit (qty_net, et qty_gross avec le rendement), groupées par fournisseur, sous-recettes développées. Les lignes non résolues sont dans unresolved avec leur raison ; les lignes « non chiffrées » (eau, sel) restent à acheter si elles sont reliées. Quantités dans l'unité du produit, sans arrondi aux colis. Rien n'est modifié.",
      inputSchema: {
        lines: z
          .array(
            z.object({
              fiche_id: id("Identifiant de la fiche (list_fiches)."),
              portions: z.number().positive().max(100_000).describe("Portions à produire."),
            })
          )
          .min(1)
          .max(100)
          .describe("Plan de production."),
        expand_sub_recipes: z
          .boolean()
          .optional()
          .describe("true (défaut) : développer les sous-recettes en produits ; false : les lister dans preparations."),
      },
      annotations: READ_ONLY,
    },
    async ({ lines, expand_sub_recipes }) => {
      const result = await api.post("/orders/build-list", { lines, ...(expand_sub_recipes === undefined ? {} : { expand_sub_recipes }) });
      if (!result.ok) return fail(result);
      const { ok: _ok, ...list } = result.data;
      return ok(list);
    }
  );
}
