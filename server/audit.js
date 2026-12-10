// Registre des opérations sensibles (qui a fait quoi, quand), par établissement.
//
// - Une ligne par opération : membres, mots de passe, suppressions, archivages, fusions, renommages
//   qui réécrivent les fiches, prix (modification manuelle ou CSV, synchronisation CookOps), paramètres.
//   Les créations et modifications ordinaires de fiches n'y figurent pas.
// - Écrit dans la même transaction que l'opération : pas d'opération sans trace, ni l'inverse.
// - En ajout seul : aucune route ne modifie ni ne supprime une ligne. Seule la purge automatique
//   retire les lignes de plus de AUDIT_RETENTION_DAYS jours (données personnelles : noms, e-mails).
// - Le nom de l'auteur et de la cible sont copiés au moment de l'opération : la ligne reste lisible
//   après la suppression d'un membre, d'un fournisseur ou d'une fiche.
// - Les détails de prix restent dans supplier_product_price_history ; ici, qui et quoi.

export const AUDIT_RETENTION_DAYS = 365;
const PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

export async function ensureAuditSchema(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS audit_log (
      id BIGSERIAL PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      actor_kind TEXT NOT NULL CHECK (actor_kind IN ('user', 'service', 'script', 'development')),
      actor_user_id TEXT,
      actor_label TEXT,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      target_label TEXT,
      details JSONB NOT NULL DEFAULT '{}'::jsonb
    );
    CREATE INDEX IF NOT EXISTS audit_log_tenant_idx ON audit_log (tenant_id, id DESC);
  `);
}

/** Auteur d'une requête API. */
export function actorFromRequest(req) {
  const auth = req.auth ?? {};
  if (auth.kind === "service") return { kind: "service" };
  if (auth.userId) return { kind: "user", userId: auth.userId };
  return { kind: "development" };
}

/**
 * Ajoute une ligne. `db` est le client de la transaction en cours (ou le pool pour un script).
 * action : code stable, par ex. "member.removed" (libellés dans src/components/AuditPanel.tsx).
 */
export async function recordAudit(db, { tenantId, actor, action, target = null, details = {} }) {
  const userId = actor?.kind === "user" ? actor.userId : null;
  await db.query(
    `INSERT INTO audit_log (tenant_id, actor_kind, actor_user_id, actor_label, action, target_type, target_id, target_label, details)
     VALUES ($1, $2, $3,
             COALESCE($4, (SELECT COALESCE(NULLIF(display_name, ''), email) FROM app_users WHERE id = $3)),
             $5, $6, $7, $8, $9)`,
    [
      tenantId,
      actor?.kind ?? "development",
      userId,
      actor?.label ?? null,
      action,
      target?.type ?? null,
      target?.id ?? null,
      target?.label ?? null,
      JSON.stringify(details ?? {}),
    ]
  );
}

/** Raccourci pour les routes : auteur tiré de la requête, établissement de la session. */
export function auditFor(req, tenantId) {
  return (db, action, target = null, details = {}) =>
    recordAudit(db, { tenantId, actor: actorFromRequest(req), action, target, details });
}

export async function purgeOldAudit(db) {
  const { rowCount } = await db.query("DELETE FROM audit_log WHERE occurred_at < now() - make_interval(days => $1)", [
    AUDIT_RETENTION_DAYS,
  ]);
  return rowCount;
}

/** Lecture du registre : propriétaire et administrateurs, du plus récent au plus ancien. */
export function registerAuditRoutes({ route, pool, tenantId, managerRoles }) {
  route("get", "/api/audit", async (req, res) => {
    if (!managerRoles.has(req.auth?.role)) return res.status(403).json({ ok: false, error: "manager_only" });
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || PAGE_SIZE, 1), MAX_PAGE_SIZE);
    const before = /^\d+$/.test(String(req.query.before ?? "")) ? String(req.query.before) : null;
    const { rows } = await pool.query(
      `SELECT id::text, occurred_at AS "occurredAt", actor_kind AS "actorKind", actor_label AS "actorLabel",
              action, target_type AS "targetType", target_id AS "targetId", target_label AS "targetLabel", details
       FROM audit_log
       WHERE tenant_id = $1 AND ($2::bigint IS NULL OR id < $2::bigint)
       ORDER BY audit_log.id DESC
       LIMIT $3`,
      [tenantId(req), before, limit + 1]
    );
    const entries = rows.slice(0, limit);
    res.json({ entries, nextBefore: rows.length > limit ? entries.at(-1).id : null, retentionDays: AUDIT_RETENTION_DAYS });
  });
}
