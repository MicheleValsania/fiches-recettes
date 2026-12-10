import crypto from "node:crypto";

import { auditFor } from "./audit.js";
import { CATEGORY_TEMPLATES, SHARED_SITE_NAME, localizeTemplates } from "./categoryTemplates.js";
import { withTransaction } from "./transaction.js";

// Points de vente (« sites ») et catégories de fiches, propres à chaque établissement.
// Une fiche garde l'id de sa catégorie (data.categoryId) et son nom (data.category) :
// le nom est recopié dans les fiches à chaque renommage, pour l'aperçu, les PDF et les exports.

export const MANAGER_ROLES = new Set(["owner", "admin"]);
const LANGS = new Set(["fr", "it", "en"]);
const MAX_NAME = 80;
const MAX_SITES = 20;

// Noms d'origine du camping (sans accents, groupes en italien) corrigés une fois pour toutes.
const LEGACY_SITE_NAMES = { commun: ["Commun", 0], ristorante: ["Restaurant", 1], snack_bar: ["Snack-bar", 2] };
const LEGACY_RENAMES = [
  ["Entree", "Entrée"],
  ["Pates & Risotto", "Pâtes & risotto"],
  ["Vegetarien", "Végétarien"],
  ["Petit dejeuner", "Petit-déjeuner"],
];

export async function ensureCategorySchema(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS sites (
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (tenant_id, id)
    );
    ALTER TABLE tenants ADD COLUMN IF NOT EXISTS categories_setup_at TIMESTAMPTZ;
  `);
  await createSitesForCategories(client);

  // 1. Relier chaque fiche à sa catégorie par l'id, tant que les noms sont encore ceux d'avant.
  await client.query(`
    UPDATE fiches AS f
    SET data = jsonb_set(f.data, '{categoryId}', to_jsonb(c.id))
    FROM categories AS c
    WHERE c.tenant_id = f.tenant_id
      AND NULLIF(f.data->>'categoryId', '') IS NULL
      AND NULLIF(trim(f.data->>'category'), '') IS NOT NULL
      AND (lower(trim(f.data->>'category')) = lower(c.display_name) OR trim(f.data->>'category') = c.id)
  `);
  // 2. Corriger les noms hérités, 3. puis recopier le nom à jour dans les fiches reliées.
  for (const [before, after] of LEGACY_RENAMES) {
    await client.query("UPDATE categories SET display_name = $2 WHERE display_name = $1", [before, after]);
  }
  await client.query(`
    UPDATE fiches AS f
    SET data = jsonb_set(f.data, '{category}', to_jsonb(c.display_name))
    FROM categories AS c
    WHERE c.tenant_id = f.tenant_id
      AND f.data->>'categoryId' = c.id
      AND f.data->>'category' IS DISTINCT FROM c.display_name
  `);
  // Un établissement qui a déjà des catégories n'a pas à choisir de modèle.
  await client.query(`
    UPDATE tenants SET categories_setup_at = now()
    WHERE categories_setup_at IS NULL
      AND EXISTS (SELECT 1 FROM categories AS c WHERE c.tenant_id = tenants.id)
  `);
}

/** Un point de vente pour chaque groupe déjà utilisé par des catégories (camping, réinitialisation). */
export async function createSitesForCategories(client, onlyTenantId = null) {
  const { rows } = await client.query(
    `SELECT DISTINCT c.tenant_id, c.point_vente
     FROM categories AS c
     WHERE ($1::text IS NULL OR c.tenant_id = $1)
       AND NOT EXISTS (SELECT 1 FROM sites AS s WHERE s.tenant_id = c.tenant_id AND s.id = c.point_vente)`,
    [onlyTenantId]
  );
  for (const row of rows) {
    const [name, order] = LEGACY_SITE_NAMES[row.point_vente] ?? [row.point_vente, 9];
    await client.query(
      "INSERT INTO sites (tenant_id, id, name, sort_order) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
      [row.tenant_id, row.point_vente, name, order]
    );
  }
}

function cleanName(value) {
  const name = String(value ?? "").trim().replace(/\s+/g, " ");
  return name && name.length <= MAX_NAME ? name : null;
}

/**
 * Ce que crée le choix du premier accès. Un seul point de vente : bases et carte ensemble.
 * Plusieurs : un point « Commun » avec les bases de tous les modèles, puis la carte de chacun.
 */
export function buildSetupPlan({ lang, sites }) {
  const language = LANGS.has(lang) ? lang : "fr";
  const templates = new Map(localizeTemplates(language).map((template) => [template.id, template]));
  if (!Array.isArray(sites) || sites.length > MAX_SITES) throw new Error("invalid_sites");
  const chosen = sites.map((site) => {
    const template = templates.get(site?.template);
    if (!template) throw new Error("invalid_template");
    const name = site?.name == null || site.name === "" ? template.name : cleanName(site.name);
    if (!name) throw new Error("invalid_name");
    return { name, template };
  });
  const names = chosen.map((site) => site.name.toLowerCase());
  if (new Set(names).size !== names.length) throw new Error("duplicate_site");

  if (chosen.length <= 1) {
    return chosen.map(({ name, template }) => ({ name, categories: [...template.bases, ...template.carte] }));
  }
  const shared = [];
  for (const { template } of chosen) {
    for (const base of template.bases) {
      if (!shared.some((item) => item.toLowerCase() === base.toLowerCase())) shared.push(base);
    }
  }
  const sharedName = SHARED_SITE_NAME[language];
  return [
    ...(shared.length && !names.includes(sharedName.toLowerCase()) ? [{ name: sharedName, categories: shared }] : []),
    ...chosen.map(({ name, template }) => ({ name, categories: template.carte })),
  ];
}

export function registerCategoryRoutes({ route, pool, tenantId }) {
  const canManage = (req) => MANAGER_ROLES.has(req.auth?.role);
  const refuse = (res) => res.status(403).json({ ok: false, error: "manager_only" });

  route("get", "/api/category-templates", async (req, res) => {
    const lang = LANGS.has(req.query.lang) ? req.query.lang : "fr";
    res.json(localizeTemplates(lang));
  });

  route("get", "/api/settings", async (req, res) => {
    const { rows } = await pool.query(
      `SELECT name, categories_setup_at IS NOT NULL AS "categoriesSetupDone" FROM tenants WHERE id = $1`,
      [tenantId(req)]
    );
    res.json({ ...(rows[0] ?? { name: "", categoriesSetupDone: true }), canManage: canManage(req) });
  });

  route("patch", "/api/settings", async (req, res) => {
    if (!canManage(req)) return refuse(res);
    const name = cleanName(req.body?.name);
    if (!name) return res.status(400).json({ ok: false, error: "invalid_name" });
    await withTransaction(pool, async (client) => {
      const { rows } = await client.query("SELECT name FROM tenants WHERE id = $1 FOR UPDATE", [tenantId(req)]);
      await client.query("UPDATE tenants SET name = $2, updated_at = now() WHERE id = $1", [tenantId(req), name]);
      if (rows[0] && rows[0].name !== name) {
        await auditFor(req, tenantId(req))(client, "settings.renamed", { type: "tenant", id: tenantId(req), label: name }, {
          from: rows[0].name,
          to: name,
        });
      }
    });
    res.json({ ok: true, name });
  });

  route("post", "/api/categories/setup", async (req, res) => {
    if (!canManage(req)) return refuse(res);
    let plan;
    try {
      plan = buildSetupPlan({ lang: req.body?.lang, sites: req.body?.sites });
    } catch (error) {
      return res.status(400).json({ ok: false, error: error.message });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const tenant = tenantId(req);
      const marked = await client.query(
        "UPDATE tenants SET categories_setup_at = now() WHERE id = $1 AND categories_setup_at IS NULL",
        [tenant]
      );
      if (!marked.rowCount) {
        await client.query("ROLLBACK");
        return res.status(409).json({ ok: false, error: "already_configured" });
      }
      const { rows } = await client.query(
        "SELECT COALESCE(MAX(sort_order), -1) AS max FROM sites WHERE tenant_id = $1",
        [tenant]
      );
      let siteOrder = Number(rows[0].max) + 1;
      for (const site of plan) {
        const siteId = crypto.randomUUID();
        await client.query("INSERT INTO sites (tenant_id, id, name, sort_order) VALUES ($1, $2, $3, $4)", [
          tenant,
          siteId,
          site.name,
          siteOrder++,
        ]);
        let order = 0;
        for (const category of site.categories) {
          await client.query(
            `INSERT INTO categories (tenant_id, id, display_name, point_vente, sort_order)
             VALUES ($1, $2, $3, $4, $5)`,
            [tenant, crypto.randomUUID(), category, siteId, order++]
          );
        }
      }
      await client.query("COMMIT");
      res.status(201).json({ ok: true, sites: plan.length });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  });

  route("get", "/api/sites", async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, name, sort_order AS "sortOrder" FROM sites WHERE tenant_id = $1 ORDER BY sort_order, name`,
      [tenantId(req)]
    );
    res.json(rows);
  });

  route("post", "/api/sites", async (req, res) => {
    if (!canManage(req)) return refuse(res);
    const name = cleanName(req.body?.name);
    if (!name) return res.status(400).json({ ok: false, error: "invalid_name" });
    const tenant = tenantId(req);
    const duplicate = await pool.query("SELECT 1 FROM sites WHERE tenant_id = $1 AND lower(name) = lower($2)", [
      tenant,
      name,
    ]);
    if (duplicate.rowCount) return res.status(409).json({ ok: false, error: "duplicate_name" });
    const id = crypto.randomUUID();
    const { rows } = await pool.query(
      `INSERT INTO sites (tenant_id, id, name, sort_order)
       VALUES ($1, $2, $3, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM sites WHERE tenant_id = $1))
       RETURNING id, name, sort_order AS "sortOrder"`,
      [tenant, id, name]
    );
    res.status(201).json(rows[0]);
  });

  route("patch", "/api/sites/:id", async (req, res) => {
    if (!canManage(req)) return refuse(res);
    const tenant = tenantId(req);
    const name = req.body?.name === undefined ? undefined : cleanName(req.body.name);
    if (name === null) return res.status(400).json({ ok: false, error: "invalid_name" });
    const sortOrder = req.body?.sortOrder === undefined ? undefined : Number(req.body.sortOrder);
    if (sortOrder !== undefined && !Number.isInteger(sortOrder)) {
      return res.status(400).json({ ok: false, error: "invalid_order" });
    }
    if (name) {
      const duplicate = await pool.query(
        "SELECT 1 FROM sites WHERE tenant_id = $1 AND lower(name) = lower($2) AND id <> $3",
        [tenant, name, req.params.id]
      );
      if (duplicate.rowCount) return res.status(409).json({ ok: false, error: "duplicate_name" });
    }
    const { rows } = await pool.query(
      `UPDATE sites SET name = COALESCE($3, name), sort_order = COALESCE($4, sort_order)
       WHERE tenant_id = $1 AND id = $2
       RETURNING id, name, sort_order AS "sortOrder"`,
      [tenant, req.params.id, name ?? null, sortOrder ?? null]
    );
    if (!rows[0]) return res.status(404).json({ ok: false, error: "not_found" });
    res.json(rows[0]);
  });

  route("delete", "/api/sites/:id", async (req, res) => {
    if (!canManage(req)) return refuse(res);
    const tenant = tenantId(req);
    const used = await pool.query(
      "SELECT count(*)::int AS n FROM categories WHERE tenant_id = $1 AND point_vente = $2",
      [tenant, req.params.id]
    );
    if (used.rows[0].n > 0) {
      return res.status(409).json({ ok: false, error: "site_not_empty", count: used.rows[0].n });
    }
    const deleted = await withTransaction(pool, async (client) => {
      const { rows } = await client.query("DELETE FROM sites WHERE tenant_id = $1 AND id = $2 RETURNING name", [tenant, req.params.id]);
      if (rows[0]) await auditFor(req, tenant)(client, "site.deleted", { type: "site", id: req.params.id, label: rows[0].name });
      return rows[0];
    });
    if (!deleted) return res.status(404).json({ ok: false, error: "not_found" });
    res.json({ ok: true });
  });

  route("post", "/api/categories", async (req, res) => {
    if (!canManage(req)) return refuse(res);
    const tenant = tenantId(req);
    const name = cleanName(req.body?.name);
    const siteId = String(req.body?.siteId ?? "");
    if (!name) return res.status(400).json({ ok: false, error: "invalid_name" });
    const site = await pool.query("SELECT 1 FROM sites WHERE tenant_id = $1 AND id = $2", [tenant, siteId]);
    if (!site.rowCount) return res.status(400).json({ ok: false, error: "invalid_site" });
    const duplicate = await pool.query(
      "SELECT 1 FROM categories WHERE tenant_id = $1 AND point_vente = $2 AND lower(display_name) = lower($3)",
      [tenant, siteId, name]
    );
    if (duplicate.rowCount) return res.status(409).json({ ok: false, error: "duplicate_name" });
    const { rows } = await pool.query(
      `INSERT INTO categories (tenant_id, id, display_name, point_vente, sort_order)
       VALUES ($1, $2, $3, $4,
         (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM categories WHERE tenant_id = $1 AND point_vente = $4))
       RETURNING id, display_name AS "displayName", point_vente AS "pointVente", sort_order AS "sortOrder"`,
      [tenant, crypto.randomUUID(), name, siteId]
    );
    res.status(201).json(rows[0]);
  });

  route("patch", "/api/categories/:id", async (req, res) => {
    if (!canManage(req)) return refuse(res);
    const tenant = tenantId(req);
    const name = req.body?.name === undefined ? undefined : cleanName(req.body.name);
    if (name === null) return res.status(400).json({ ok: false, error: "invalid_name" });
    const siteId = req.body?.siteId === undefined ? undefined : String(req.body.siteId);
    const sortOrder = req.body?.sortOrder === undefined ? undefined : Number(req.body.sortOrder);
    if (sortOrder !== undefined && !Number.isInteger(sortOrder)) {
      return res.status(400).json({ ok: false, error: "invalid_order" });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const current = (
        await client.query("SELECT point_vente, display_name FROM categories WHERE tenant_id = $1 AND id = $2", [
          tenant,
          req.params.id,
        ])
      ).rows[0];
      if (!current) {
        await client.query("ROLLBACK");
        return res.status(404).json({ ok: false, error: "not_found" });
      }
      const targetSite = siteId ?? current.point_vente;
      if (siteId) {
        const site = await client.query("SELECT 1 FROM sites WHERE tenant_id = $1 AND id = $2", [tenant, siteId]);
        if (!site.rowCount) {
          await client.query("ROLLBACK");
          return res.status(400).json({ ok: false, error: "invalid_site" });
        }
      }
      const duplicate = await client.query(
        `SELECT 1 FROM categories
         WHERE tenant_id = $1 AND point_vente = $2 AND lower(display_name) = lower($3) AND id <> $4`,
        [tenant, targetSite, name ?? current.display_name, req.params.id]
      );
      if (duplicate.rowCount) {
        await client.query("ROLLBACK");
        return res.status(409).json({ ok: false, error: "duplicate_name" });
      }
      const { rows } = await client.query(
        `UPDATE categories
         SET display_name = COALESCE($3, display_name), point_vente = COALESCE($4, point_vente),
             sort_order = COALESCE($5, sort_order)
         WHERE tenant_id = $1 AND id = $2
         RETURNING id, display_name AS "displayName", point_vente AS "pointVente", sort_order AS "sortOrder"`,
        [tenant, req.params.id, name ?? null, siteId ?? null, sortOrder ?? null]
      );
      let fichesUpdated = 0;
      if (name && name !== current.display_name) {
        const updated = await client.query(
          `UPDATE fiches SET data = jsonb_set(data, '{category}', to_jsonb($3::text))
           WHERE tenant_id = $1 AND data->>'categoryId' = $2`,
          [tenant, req.params.id, name]
        );
        fichesUpdated = updated.rowCount;
        await auditFor(req, tenant)(client, "category.renamed", { type: "category", id: req.params.id, label: name }, {
          from: current.display_name,
          to: name,
          fichesUpdated,
        });
      }
      await client.query("COMMIT");
      res.json({ ...rows[0], fichesUpdated });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  });

  route("delete", "/api/categories/:id", async (req, res) => {
    if (!canManage(req)) return refuse(res);
    const tenant = tenantId(req);
    // moveTo absent : refus si des fiches l'utilisent ; « none » : fiches sans catégorie ; sinon un id.
    const moveTo = req.query.moveTo === undefined ? undefined : String(req.query.moveTo);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const exists = await client.query("SELECT display_name FROM categories WHERE tenant_id = $1 AND id = $2", [
        tenant,
        req.params.id,
      ]);
      if (!exists.rowCount) {
        await client.query("ROLLBACK");
        return res.status(404).json({ ok: false, error: "not_found" });
      }
      const used = (
        await client.query("SELECT count(*)::int AS n FROM fiches WHERE tenant_id = $1 AND data->>'categoryId' = $2", [
          tenant,
          req.params.id,
        ])
      ).rows[0].n;
      if (used > 0) {
        if (moveTo === undefined) {
          await client.query("ROLLBACK");
          return res.status(409).json({ ok: false, error: "category_in_use", count: used });
        }
        if (moveTo === "none") {
          await client.query(
            `UPDATE fiches SET data = jsonb_set(data - 'categoryId', '{category}', '""'::jsonb)
             WHERE tenant_id = $1 AND data->>'categoryId' = $2`,
            [tenant, req.params.id]
          );
        } else {
          const target = (
            await client.query("SELECT id, display_name FROM categories WHERE tenant_id = $1 AND id = $2", [
              tenant,
              moveTo,
            ])
          ).rows[0];
          if (!target || target.id === req.params.id) {
            await client.query("ROLLBACK");
            return res.status(400).json({ ok: false, error: "invalid_target" });
          }
          await client.query(
            `UPDATE fiches
             SET data = jsonb_set(jsonb_set(data, '{categoryId}', to_jsonb($3::text)), '{category}', to_jsonb($4::text))
             WHERE tenant_id = $1 AND data->>'categoryId' = $2`,
            [tenant, req.params.id, target.id, target.display_name]
          );
        }
      }
      await client.query("DELETE FROM categories WHERE tenant_id = $1 AND id = $2", [tenant, req.params.id]);
      await auditFor(req, tenant)(client, "category.deleted", { type: "category", id: req.params.id, label: exists.rows[0].display_name }, {
        fichesMoved: used,
        movedTo: used > 0 ? moveTo : null,
      });
      await client.query("COMMIT");
      res.json({ ok: true, fichesMoved: used });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  });
}

export { CATEGORY_TEMPLATES };
