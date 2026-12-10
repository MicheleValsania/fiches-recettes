import crypto from "node:crypto";

import { ensureAuditSchema, recordAudit } from "./audit.js";
import { hashPassword } from "./passwords.js";
import { withTransaction } from "./transaction.js";

// Les scripts tournent depuis le poste de l'exploitant : auteur « script » dans le registre.
const SCRIPT_ACTOR = { kind: "script", label: "script" };

// owner / admin / editor : lecture et écriture ; viewer : lecture seule (voir index.js).
export const MEMBER_ROLES = ["owner", "admin", "editor", "viewer"];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Mot de passe provisoire lisible : 4 groupes de 5 caractères sans caractères ambigus. */
export function temporaryPassword() {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const groups = [];
  for (let g = 0; g < 4; g += 1) {
    let group = "";
    for (let i = 0; i < 5; i += 1) group += alphabet[crypto.randomInt(alphabet.length)];
    groups.push(group);
  }
  return groups.join("-");
}

/**
 * Ajoute une personne à une organisation existante, avec un mot de passe provisoire.
 * Refuse une adresse déjà utilisée : la connexion n'ouvre qu'une organisation par compte.
 */
export async function addMember(pool, { tenantId, email, displayName, role }) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const name = String(displayName || "").trim();
  if (!EMAIL_PATTERN.test(normalizedEmail)) throw new Error(`Adresse e-mail invalide : ${email}`);
  if (name.length < 2) throw new Error("Le nom doit contenir au moins 2 caractères.");
  if (!MEMBER_ROLES.includes(role)) {
    throw new Error(`Rôle inconnu : ${role}. Rôles possibles : ${MEMBER_ROLES.join(", ")}.`);
  }

  const password = temporaryPassword();
  const passwordHash = await hashPassword(password);
  const userId = crypto.randomUUID();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const tenant = (await client.query("SELECT id, name FROM tenants WHERE id = $1", [tenantId])).rows[0];
    if (!tenant) throw new Error(`Organisation introuvable : ${tenantId}`);
    const existing = await client.query("SELECT 1 FROM app_users WHERE lower(email) = $1", [normalizedEmail]);
    if (existing.rowCount) throw new Error(`Un compte existe déjà pour ${normalizedEmail}.`);
    await client.query(
      "INSERT INTO app_users (id, email, display_name, password_hash) VALUES ($1, $2, $3, $4)",
      [userId, normalizedEmail, name, passwordHash]
    );
    await client.query(
      "INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES ($1, $2, $3)",
      [tenantId, userId, role]
    );
    await ensureAuditSchema(client);
    await recordAudit(client, {
      tenantId,
      actor: SCRIPT_ACTOR,
      action: "member.added",
      target: { type: "user", id: userId, label: normalizedEmail },
      details: { role },
    });
    await client.query("COMMIT");
    return { userId, email: normalizedEmail, displayName: name, role, tenantName: tenant.name, password };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Remplace le mot de passe d'un compte existant par un mot de passe provisoire. */
export async function resetPassword(pool, { email }) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const password = temporaryPassword();
  const passwordHash = await hashPassword(password);
  const rows = await withTransaction(pool, async (client) => {
    const { rows: updated } = await client.query(
      `UPDATE app_users SET password_hash = $2
       WHERE lower(email) = $1
       RETURNING id, email, display_name AS "displayName",
         (SELECT tenant.name
            FROM tenant_memberships AS membership
            JOIN tenants AS tenant ON tenant.id = membership.tenant_id
           WHERE membership.user_id = app_users.id
           ORDER BY membership.created_at ASC
           LIMIT 1) AS "tenantName"`,
      [normalizedEmail, passwordHash]
    );
    if (!updated[0]) return updated;
    await ensureAuditSchema(client);
    const { rows: memberships } = await client.query("SELECT tenant_id FROM tenant_memberships WHERE user_id = $1", [updated[0].id]);
    for (const membership of memberships) {
      await recordAudit(client, {
        tenantId: membership.tenant_id,
        actor: SCRIPT_ACTOR,
        action: "account.password_reset_by_script",
        target: { type: "user", id: updated[0].id, label: updated[0].email },
      });
    }
    return updated;
  });
  if (!rows[0]) throw new Error(`Aucun compte pour ${normalizedEmail}.`);
  return { ...rows[0], password };
}
