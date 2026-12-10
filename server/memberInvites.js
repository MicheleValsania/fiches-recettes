import crypto from "node:crypto";

import { auditFor, recordAudit } from "./audit.js";
import { emailLang, inviteEmail } from "./emailTemplates.js";
import { hashPassword } from "./passwords.js";
import { withTransaction } from "./transaction.js";

// Membres d'un établissement et invitations nominatives.
//
// Une invitation vaut pour une adresse et un rôle, une seule fois, pendant 7 jours. Le lien est
// envoyé par e-mail quand l'envoi est configuré (server/email.js) ; il est aussi renvoyé une fois
// à la personne qui invite, pour le copier à la main si l'e-mail n'arrive pas.
// Seule l'empreinte SHA-256 du jeton est gardée : le lien ne peut pas être relu depuis la base.
// Un compte n'ouvre qu'un établissement : une adresse déjà inscrite ne peut pas être invitée.

export const INVITE_TTL_DAYS = 7;
const INVITABLE_ROLES = new Set(["admin", "editor", "viewer"]);
const MANAGERS = new Set(["owner", "admin"]);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 12;

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
const normalizeEmail = (value) => String(value || "").trim().toLowerCase();

export async function ensureMemberInviteSchema(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS member_invites (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'viewer')),
      token_hash TEXT NOT NULL UNIQUE,
      created_by TEXT REFERENCES app_users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      used_by TEXT REFERENCES app_users(id) ON DELETE SET NULL,
      revoked_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS member_invites_tenant_idx ON member_invites (tenant_id);
  `);
}

/** État d'une invitation, du point de vue de la personne invitée. */
function inviteState(row) {
  if (!row) return "invite_invalid";
  if (row.revoked_at) return "invite_revoked";
  if (row.used_at) return "invite_used";
  if (new Date(row.expires_at).getTime() <= Date.now()) return "invite_expired";
  return "valid";
}

/**
 * Routes sans session : lire une invitation, l'accepter en créant son compte.
 * Déclarées avant le contrôle de session, quand la connexion à la base n'existe pas encore : getPool.
 */
export function registerPublicInviteRoutes({ route, getPool, auth, loginAttempts }) {
  const findByToken = async (client, token, lock = false) =>
    (
      await client.query(
        `SELECT invite.*, tenant.name AS tenant_name, tenant.slug AS tenant_slug
         FROM member_invites AS invite JOIN tenants AS tenant ON tenant.id = invite.tenant_id
         WHERE invite.token_hash = $1 ${lock ? "FOR UPDATE OF invite" : ""}`,
        [hashToken(String(token || ""))]
      )
    ).rows[0];

  route("get", "/api/invites/:token", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const invite = await findByToken(getPool(), req.params.token);
    const state = inviteState(invite);
    if (state !== "valid") return res.status(404).json({ ok: false, error: state });
    res.json({ ok: true, email: invite.email, role: invite.role, organizationName: invite.tenant_name, expiresAt: invite.expires_at });
  });

  route("post", "/api/invites/:token/accept", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const clientKey = `invite:${req.ip || req.socket.remoteAddress || "unknown"}`;
    const block = loginAttempts.isBlocked(clientKey);
    if (block.blocked) {
      res.set("Retry-After", String(block.retryAfterSeconds));
      return res.status(429).json({ ok: false, error: "too_many_attempts" });
    }

    const displayName = String(req.body?.displayName || "").trim();
    const password = String(req.body?.password || "");
    if (displayName.length < 2 || password.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({ ok: false, error: "invalid_registration" });
    }
    const passwordHash = await hashPassword(password);

    const client = await getPool().connect();
    let accepted;
    try {
      await client.query("BEGIN");
      const invite = await findByToken(client, req.params.token, true);
      const state = inviteState(invite);
      if (state !== "valid") {
        await client.query("ROLLBACK");
        loginAttempts.recordFailure(clientKey);
        return res.status(404).json({ ok: false, error: state });
      }
      const exists = await client.query("SELECT 1 FROM app_users WHERE lower(email) = $1", [invite.email]);
      if (exists.rowCount) {
        await client.query("ROLLBACK");
        return res.status(409).json({ ok: false, error: "account_exists" });
      }
      const userId = crypto.randomUUID();
      await client.query("INSERT INTO app_users (id, email, display_name, password_hash) VALUES ($1, $2, $3, $4)", [
        userId,
        invite.email,
        displayName,
        passwordHash,
      ]);
      await client.query("INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES ($1, $2, $3)", [
        invite.tenant_id,
        userId,
        invite.role,
      ]);
      await client.query("UPDATE member_invites SET used_at = now(), used_by = $2 WHERE id = $1", [invite.id, userId]);
      await recordAudit(client, {
        tenantId: invite.tenant_id,
        actor: { kind: "user", userId },
        action: "member.joined",
        target: { type: "user", id: userId, label: invite.email },
        details: { role: invite.role },
      });
      await client.query("COMMIT");
      accepted = { invite, userId };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    loginAttempts.reset(clientKey);
    const { invite, userId } = accepted;
    const session = auth.issueSessionToken({ tenantId: invite.tenant_id, userId, role: invite.role });
    res.status(201).json({
      ok: true,
      authRequired: true,
      tenant: { id: invite.tenant_id, slug: invite.tenant_slug, name: invite.tenant_name },
      user: { id: userId, email: invite.email, displayName, role: invite.role },
      ...session,
    });
  });
}

/** Routes de l'écran Membres : propriétaire et administrateurs seulement. */
export function registerMemberRoutes({ route, pool, tenantId, emailService = null }) {
  const refuse = (res, error = "manager_only", status = 403) => res.status(status).json({ ok: false, error });
  const isManager = (req) => MANAGERS.has(req.auth?.role);
  // Seul le propriétaire nomme ou retire un administrateur.
  const mayHandleRole = (req, role) => role !== "owner" && (role !== "admin" || req.auth?.role === "owner");

  const listInvites = (tenant) =>
    pool.query(
      `SELECT invite.id, invite.email, invite.role, invite.created_at AS "createdAt", invite.expires_at AS "expiresAt",
              author.display_name AS "createdBy"
       FROM member_invites AS invite LEFT JOIN app_users AS author ON author.id = invite.created_by
       WHERE invite.tenant_id = $1 AND invite.used_at IS NULL AND invite.revoked_at IS NULL AND invite.expires_at > now()
       ORDER BY invite.created_at DESC`,
      [tenant]
    );

  const findMember = async (tenant, userId) =>
    (
      await pool.query(
        `SELECT membership.role, app_user.email FROM tenant_memberships AS membership
         JOIN app_users AS app_user ON app_user.id = membership.user_id
         WHERE membership.tenant_id = $1 AND membership.user_id = $2`,
        [tenant, userId]
      )
    ).rows[0];

  route("get", "/api/members", async (req, res) => {
    if (!isManager(req)) return refuse(res);
    const tenant = tenantId(req);
    const { rows: members } = await pool.query(
      `SELECT app_user.id AS "userId", app_user.email, app_user.display_name AS "displayName",
              membership.role, membership.created_at AS "createdAt"
       FROM tenant_memberships AS membership JOIN app_users AS app_user ON app_user.id = membership.user_id
       WHERE membership.tenant_id = $1
       ORDER BY CASE membership.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'editor' THEN 2 ELSE 3 END,
                lower(coalesce(app_user.display_name, app_user.email))`,
      [tenant]
    );
    const { rows: invites } = await listInvites(tenant);
    res.json({
      members: members.map((m) => ({ ...m, isSelf: m.userId === req.auth.userId })),
      invites,
      canGrantAdmin: req.auth.role === "owner",
    });
  });

  route("post", "/api/members/invites", async (req, res) => {
    if (!isManager(req)) return refuse(res);
    const email = normalizeEmail(req.body?.email);
    const role = String(req.body?.role || "");
    if (!EMAIL_PATTERN.test(email) || !INVITABLE_ROLES.has(role)) return refuse(res, "invalid_invite", 400);
    if (!mayHandleRole(req, role)) return refuse(res, "owner_only");
    const exists = await pool.query("SELECT 1 FROM app_users WHERE lower(email) = $1", [email]);
    if (exists.rowCount) return refuse(res, "account_exists", 409);

    const tenant = tenantId(req);
    const token = crypto.randomBytes(32).toString("base64url");
    const id = crypto.randomUUID();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Une seule invitation en cours par adresse : la nouvelle remplace l'ancienne.
      await client.query(
        `UPDATE member_invites SET revoked_at = now()
         WHERE tenant_id = $1 AND email = $2 AND used_at IS NULL AND revoked_at IS NULL`,
        [tenant, email]
      );
      await client.query(
        `INSERT INTO member_invites (id, tenant_id, email, role, token_hash, created_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7))`,
        [id, tenant, email, role, hashToken(token), req.auth.userId ?? null, INVITE_TTL_DAYS]
      );
      await auditFor(req, tenant)(client, "member.invited", { type: "invite", id, label: email }, { role });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    const invite = (await listInvites(tenant)).rows.find((row) => row.id === id);

    // Un échec d'envoi ne bloque pas l'invitation : le lien reste affiché pour être copié.
    let emailSent = false;
    if (emailService?.enabled) {
      const { rows } = await pool.query(
        `SELECT tenant.name AS "organizationName", author.display_name AS "inviterName"
         FROM tenants AS tenant LEFT JOIN app_users AS author ON author.id = $2
         WHERE tenant.id = $1`,
        [tenant, req.auth.userId ?? null]
      );
      const content = inviteEmail({
        lang: emailLang(req.body?.lang),
        organizationName: rows[0]?.organizationName ?? "",
        inviterName: rows[0]?.inviterName ?? null,
        role,
        url: emailService.link("invite", token),
        expiresDays: INVITE_TTL_DAYS,
      });
      emailSent = (await emailService.send({ to: email, ...content, tag: "member_invite", idempotencyKey: `member-invite-${id}` })).ok;
    }
    res.status(201).json({ invite, token, emailSent });
  });

  route("delete", "/api/members/invites/:id", async (req, res) => {
    if (!isManager(req)) return refuse(res);
    const revoked = await withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `UPDATE member_invites SET revoked_at = now()
         WHERE id = $1 AND tenant_id = $2 AND used_at IS NULL AND revoked_at IS NULL
         RETURNING email, role`,
        [req.params.id, tenantId(req)]
      );
      if (rows[0]) {
        await auditFor(req, tenantId(req))(client, "member.invite_revoked", { type: "invite", id: req.params.id, label: rows[0].email }, {
          role: rows[0].role,
        });
      }
      return rows[0];
    });
    if (!revoked) return refuse(res, "not_found", 404);
    res.json({ ok: true });
  });

  route("patch", "/api/members/:userId", async (req, res) => {
    if (!isManager(req)) return refuse(res);
    const role = String(req.body?.role || "");
    if (!INVITABLE_ROLES.has(role)) return refuse(res, "invalid_role", 400);
    if (req.params.userId === req.auth.userId) return refuse(res, "not_self");
    const tenant = tenantId(req);
    const member = await findMember(tenant, req.params.userId);
    if (!member) return refuse(res, "not_found", 404);
    if (!mayHandleRole(req, member.role) || !mayHandleRole(req, role)) return refuse(res, "owner_only");
    await withTransaction(pool, async (client) => {
      await client.query("UPDATE tenant_memberships SET role = $3 WHERE tenant_id = $1 AND user_id = $2", [
        tenant,
        req.params.userId,
        role,
      ]);
      if (member.role !== role) {
        await auditFor(req, tenant)(client, "member.role_changed", { type: "user", id: req.params.userId, label: member.email }, {
          from: member.role,
          to: role,
        });
      }
    });
    res.json({ ok: true, role });
  });

  // Retirer un membre supprime son compte : il n'ouvre que cet établissement.
  // La session en cours est refusée dès la requête suivante (rôle relu à chaque appel).
  route("delete", "/api/members/:userId", async (req, res) => {
    if (!isManager(req)) return refuse(res);
    if (req.params.userId === req.auth.userId) return refuse(res, "not_self");
    const tenant = tenantId(req);
    const member = await findMember(tenant, req.params.userId);
    if (!member) return refuse(res, "not_found", 404);
    if (!mayHandleRole(req, member.role)) return refuse(res, "owner_only");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM tenant_memberships WHERE tenant_id = $1 AND user_id = $2", [tenant, req.params.userId]);
      await client.query(
        "DELETE FROM app_users WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM tenant_memberships WHERE user_id = $1)",
        [req.params.userId]
      );
      await auditFor(req, tenant)(client, "member.removed", { type: "user", id: req.params.userId, label: member.email }, {
        role: member.role,
      });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    res.json({ ok: true });
  });
}
