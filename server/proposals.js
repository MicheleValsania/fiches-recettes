// Propositions de modification d'une fiche (Spécification MCP v1.3, §5, avec les choix du 26/12/2026 :
// valables 7 jours, et le clic d'une personne dans Fiches applique tout de suite).
//
// - Créer une proposition n'écrit rien dans la fiche. Une IA peut créer et relire les siennes, jamais les
//   approuver : ces routes ne sont pas dans la liste ouverte aux credentials MCP (server/mcpTokens.js).
// - Approuver applique la proposition à la fiche d'aujourd'hui, dans une transaction, si les champs touchés
//   n'ont pas changé depuis ; sinon elle est périmée. Prix et liens produits restent ceux de la base.
// - Propriétaire et administrateurs décident de toutes ; un rédacteur, seulement des siennes.

import crypto from "node:crypto";

import { foodSafetyIssues, reviewState, safetyFingerprint } from "../src/utils/foodSafety.ts";
import { auditFor } from "./audit.js";
import { CHANGE_FIELDS, applyChanges, changesView, readChanges, viewDigest } from "./ficheChanges.js";
import { buildValidation } from "./ficheValidation.js";
import { sendError } from "./http.js";
import { withTransaction } from "./transaction.js";

export const PROPOSAL_DAYS = 7;
const MAX_PENDING_PER_USER = 100;
const MAX_REASON = 1000;
const RETENTION_DAYS = 90;

export async function ensureProposalSchema(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS proposals (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      created_by TEXT REFERENCES app_users(id) ON DELETE CASCADE,
      channel TEXT NOT NULL CHECK (channel IN ('mcp', 'ui')),
      token_name TEXT,
      fiche_id TEXT NOT NULL,
      fiche_title TEXT NOT NULL,
      changes JSONB NOT NULL,
      before JSONB NOT NULL,
      after JSONB NOT NULL,
      base_digest TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'applied', 'rejected', 'stale', 'superseded')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ NOT NULL,
      decided_at TIMESTAMPTZ,
      decided_by TEXT
    );
    CREATE INDEX IF NOT EXISTS proposals_tenant_idx ON proposals (tenant_id, status, created_at DESC);
  `);
}

export async function purgeOldProposals(db) {
  await db.query("DELETE FROM proposals WHERE created_at < now() - make_interval(days => $1)", [RETENTION_DAYS]);
}

const effectiveStatus = (row) =>
  row.status === "pending" && new Date(row.expires_at).getTime() <= Date.now() ? "expired" : row.status;

/** `fiche` : données actuelles, ou undefined si elle n'existe plus. */
function present(row, fiche) {
  let status = effectiveStatus(row);
  if (status === "pending" && (!fiche || viewDigest(changesView(fiche, Object.keys(row.before))) !== row.base_digest)) status = "stale";
  const next = status === "pending" ? applyChanges(fiche, row.changes) : null;
  return {
    proposal_id: row.id,
    fiche_id: row.fiche_id,
    fiche_title: row.fiche_title,
    status,
    channel: row.channel,
    token_name: row.token_name,
    reason: row.reason,
    fields: CHANGE_FIELDS.filter((field) => field in row.before),
    before: row.before,
    after: row.after,
    created_at: row.created_at,
    expires_at: row.expires_at,
    decided_at: row.decided_at,
    // Ce qui empêcherait encore de valider la fiche une fois la proposition appliquée.
    issues_after: next ? foodSafetyIssues(next) : [],
    // Tout ce que « Approuver et valider » confirme, touché ou non par la proposition ; l'empreinte lie le clic à ce contenu.
    result: next ? { ...changesView(next, ["allergens", "foodSafety"]), fingerprint: safetyFingerprint(next) } : null,
  };
}

export function registerProposalRoutes({ route, pool, tenantId, managerRoles, publicUrl }) {
  const isManager = (req) => managerRoles.has(req.auth?.role);
  const approvalUrl = publicUrl ? `${publicUrl}/?propositions=1` : null;
  // Une IA, comme un rédacteur, ne voit que les propositions de la personne connectée.
  const scopeUser = (req) => (isManager(req) && req.auth?.via !== "mcp" ? null : req.auth?.userId ?? "");

  const load = (db, req, { id = null, onlyOpen = false, lock = false } = {}) =>
    db.query(
      `SELECT proposal.*, fiche.data AS fiche_data
       FROM proposals AS proposal
       LEFT JOIN fiches AS fiche ON fiche.id = proposal.fiche_id AND fiche.tenant_id = proposal.tenant_id
       WHERE proposal.tenant_id = $1 AND ($2::text IS NULL OR proposal.created_by = $2)
         AND ($3::text IS NULL OR proposal.id = $3)
         AND (NOT $4 OR (proposal.status = 'pending' AND proposal.expires_at > now()))
       ORDER BY proposal.created_at, proposal.id LIMIT 200 ${lock ? "FOR UPDATE OF proposal" : ""}`,
      [tenantId(req), scopeUser(req), id, onlyOpen]
    );
  const view = (row) => present(row, row.fiche_data ?? undefined);

  route("post", "/api/proposals", async (req, res) => {
    if (req.auth?.kind === "service") return sendError(res, 403, "forbidden", "A personal account is required.");
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (!reason || reason.length > MAX_REASON) {
      return sendError(res, 400, "validation_error", `reason: 1 to ${MAX_REASON} characters expected.`, { details: { field: "reason" } });
    }
    const tenant = tenantId(req);
    const userId = req.auth?.userId ?? null;
    const result = await withTransaction(pool, async (client) => {
      const { rows } = await client.query("SELECT title, data FROM fiches WHERE id = $1 AND tenant_id = $2", [
        String(req.body?.fiche_id ?? ""),
        tenant,
      ]);
      if (!rows[0]) return { error: [404, "not_found", "Fiche not found."] };
      const { data, title } = rows[0];
      const { changes, problems } = readChanges(req.body?.changes, data);
      if (problems) return { error: [400, "validation_error", "The proposed changes are not valid.", { details: { problems } }] };

      const fields = Object.keys(changes);
      const before = changesView(data, fields);
      const after = changesView(applyChanges(data, changes), fields);
      // Les champs proposés à l'identique ne sont pas montrés à la personne.
      for (const field of fields) {
        if (JSON.stringify(before[field]) === JSON.stringify(after[field])) {
          delete before[field];
          delete after[field];
          delete changes[field];
        }
      }
      if (Object.keys(changes).length === 0) return { error: [400, "validation_error", "Nothing would change."] };

      // Une nouvelle proposition de la même personne sur la même fiche remplace la précédente.
      await client.query(
        `UPDATE proposals SET status = 'superseded', decided_at = now()
         WHERE tenant_id = $1 AND fiche_id = $2 AND created_by IS NOT DISTINCT FROM $3 AND status = 'pending'`,
        [tenant, req.body.fiche_id, userId]
      );
      const open = await client.query(
        `SELECT count(*)::int AS count FROM proposals
         WHERE tenant_id = $1 AND created_by IS NOT DISTINCT FROM $2 AND status = 'pending' AND expires_at > now()`,
        [tenant, userId]
      );
      if (open.rows[0].count >= MAX_PENDING_PER_USER) {
        throw Object.assign(new Error("too_many_proposals"), { proposalError: [409, "conflict", `${MAX_PENDING_PER_USER} proposals are already waiting for approval.`] });
      }
      let tokenName = null;
      if (req.auth?.via === "mcp") {
        tokenName = (await client.query("SELECT name FROM mcp_tokens WHERE id = $1", [req.auth.mcpTokenId])).rows[0]?.name ?? null;
      }
      const inserted = await client.query(
        `INSERT INTO proposals (id, tenant_id, created_by, channel, token_name, fiche_id, fiche_title, changes, before, after,
                                base_digest, reason, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now() + make_interval(days => $13))
         RETURNING *`,
        [crypto.randomUUID(), tenant, userId, req.auth?.via === "mcp" ? "mcp" : "ui", tokenName, req.body.fiche_id, title ?? "",
          changes, before, after, viewDigest(before), reason, PROPOSAL_DAYS]
      );
      return { proposal: present(inserted.rows[0], data) };
    }).catch((error) => {
      if (error?.proposalError) return { error: error.proposalError };
      throw error;
    });
    if (result.error) return sendError(res, ...result.error);
    res.status(201).json({ ok: true, ...result.proposal, approval_url: approvalUrl });
  });

  route("get", "/api/proposals", async (req, res) => {
    const { rows } = await load(pool, req, { onlyOpen: true });
    res.set("Cache-Control", "no-store");
    res.json({ ok: true, proposals: rows.map(view), approval_url: approvalUrl });
  });

  route("get", "/api/proposals/:id", async (req, res) => {
    const { rows } = await load(pool, req, { id: req.params.id });
    if (!rows[0]) return sendError(res, 404, "not_found", "Proposal not found.");
    res.set("Cache-Control", "no-store");
    res.json({ ok: true, ...view(rows[0]), approval_url: approvalUrl });
  });

  const decide = (work) => async (req, res) => {
    // Déjà refusé par la liste MCP ; redit ici, car c'est la règle centrale : une IA n'approuve jamais.
    if (req.auth?.via === "mcp" || req.auth?.kind === "service") {
      return sendError(res, 403, "forbidden", "Only a person signed in to Fiches can decide.");
    }
    const result = await withTransaction(pool, async (client) => {
      const { rows } = await load(client, req, { id: req.params.id, lock: true });
      if (!rows[0]) return { error: [404, "not_found", "Proposal not found."] };
      const status = effectiveStatus(rows[0]);
      if (status === "expired") return { error: [409, "proposal_expired", "This proposal has expired."] };
      if (status !== "pending") return { error: [409, "conflict", "This proposal has already been decided.", { details: { status } }] };
      return work(req, client, rows[0]);
    });
    if (result.error) return sendError(res, ...result.error);
    res.json({ ok: true, ...result });
  };
  const close = (client, req, row, status) =>
    client.query("UPDATE proposals SET status = $2, decided_at = now(), decided_by = $3 WHERE id = $1", [row.id, status, req.auth?.userId ?? null]);
  const auditDecision = (req, client, row, action) =>
    auditFor(req, tenantId(req))(client, action, { type: "fiche", id: row.fiche_id, label: row.fiche_title }, {
      proposal: row.id,
      channel: row.channel,
      token: row.token_name ?? "Fiches",
      fields: Object.keys(row.before).join(", "),
    });

  route("post", "/api/proposals/:id/reject", decide(async (req, client, row) => {
    await close(client, req, row, "rejected");
    await auditDecision(req, client, row, "proposal.rejected");
    return { status: "rejected" };
  }));

  route("post", "/api/proposals/:id/approve", decide(async (req, client, row) => {
    const validate = req.body?.validate === true;
    if (validate && !isManager(req)) return { error: [403, "manager_only", "Only an owner or an administrator can validate a fiche."] };
    const { rows } = await client.query("SELECT data FROM fiches WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [row.fiche_id, tenantId(req)]);
    const current = rows[0]?.data;
    if (!current || viewDigest(changesView(current, Object.keys(row.before))) !== row.base_digest) {
      await close(client, req, row, "stale");
      return { error: [409, "stale", "The fiche has changed since this proposal was made."] };
    }
    const next = applyChanges(current, row.changes);
    if (validate && req.body?.fingerprint !== safetyFingerprint(next)) {
      return { error: [409, "review_changed", "The fiche is not the one that was reviewed."] };
    }
    const issues = validate ? foodSafetyIssues(next) : [];
    if (issues.length) return { error: [400, "validation_error", "The fiche is not complete.", { details: { issues } }] };
    if (validate) next.validation = await buildValidation(client, req, next);
    next.updatedAt = new Date().toISOString();
    await client.query(
      "UPDATE fiches SET data = $3, title = $4, updated_at = $5, revision = revision + 1 WHERE id = $1 AND tenant_id = $2",
      [row.fiche_id, tenantId(req), next, next.title ?? "", next.updatedAt]
    );
    await close(client, req, row, "applied");
    await auditDecision(req, client, row, "proposal.applied");
    if (validate) await auditFor(req, tenantId(req))(client, "fiche.validated", { type: "fiche", id: row.fiche_id, label: next.title });
    return { status: "applied", review_status: reviewState(next) };
  }));
}
