import crypto from "node:crypto";

import { recordAudit } from "./audit.js";
import { emailLang, passwordResetEmail } from "./emailTemplates.js";
import { hashPassword } from "./passwords.js";

// Mot de passe oublié, par e-mail.
//
// Même principe que les invitations nominatives : jeton aléatoire envoyé par e-mail, seule son
// empreinte SHA-256 est gardée, une seule utilisation, 60 minutes. Une nouvelle demande ou un
// changement réussi annule les liens encore ouverts du compte.
//
// La réponse à « mot de passe oublié » est toujours la même, que l'adresse existe ou non, et
// l'envoi se fait après la réponse : ni le contenu ni la durée ne révèlent si un compte existe.
//
// Limite connue : les jetons de session sont sans état ; les sessions déjà ouvertes restent
// valables jusqu'à leur expiration (AUTH_TOKEN_TTL_SECONDS), comme pour le changement de mot de passe.

export const RESET_TTL_MINUTES = 60;
const MAX_RESETS_PER_HOUR = 3;
const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 200;

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
const normalizeEmail = (value) => String(value || "").trim().toLowerCase();

export async function ensurePasswordResetSchema(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS password_resets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS password_resets_user_idx ON password_resets (user_id, created_at DESC);
  `);
}

/** Routes sans session, déclarées avant le contrôle de session (comme les invitations). */
export function registerPasswordResetRoutes({ route, getPool, emailService, loginAttempts, logger = console }) {
  const ipKey = (prefix, req) => `${prefix}:${req.ip || req.socket.remoteAddress || "unknown"}`;
  const blocked = (res, key) => {
    const block = loginAttempts.isBlocked(key);
    if (!block.blocked) return false;
    res.set("Retry-After", String(block.retryAfterSeconds));
    res.status(429).json({ ok: false, error: "too_many_attempts" });
    return true;
  };

  async function sendResetLink(email, lang) {
    const pool = getPool();
    const { rows } = await pool.query(
      `SELECT app_user.id FROM app_users AS app_user
       WHERE lower(app_user.email) = $1 AND app_user.is_active = true
         AND EXISTS (SELECT 1 FROM tenant_memberships WHERE user_id = app_user.id)`,
      [email]
    );
    const user = rows[0];
    if (!user) return;

    const recent = await pool.query(
      "SELECT count(*)::int AS n FROM password_resets WHERE user_id = $1 AND created_at > now() - interval '1 hour'",
      [user.id]
    );
    if (recent.rows[0].n >= MAX_RESETS_PER_HOUR) return;

    const token = crypto.randomBytes(32).toString("base64url");
    const id = crypto.randomUUID();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL", [user.id]);
      await client.query(
        `INSERT INTO password_resets (id, user_id, token_hash, expires_at)
         VALUES ($1, $2, $3, now() + make_interval(mins => $4))`,
        [id, user.id, hashToken(token), RESET_TTL_MINUTES]
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    const content = passwordResetEmail({ lang, url: emailService.link("reset", token), expiresMinutes: RESET_TTL_MINUTES });
    await emailService.send({ to: email, ...content, tag: "password_reset", idempotencyKey: `password-reset-${id}` });
  }

  route("post", "/api/auth/password/forgot", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!emailService.enabled) return res.status(503).json({ ok: false, error: "email_unavailable" });
    const key = ipKey("forgot", req);
    if (blocked(res, key)) return;
    // Chaque demande compte : 5 par adresse IP et par quart d'heure.
    loginAttempts.recordFailure(key);

    const email = normalizeEmail(req.body?.email);
    const lang = emailLang(req.body?.lang);
    res.json({ ok: true });
    if (!email || email.length > 254) return;
    sendResetLink(email, lang).catch((error) => logger.error("[password-reset] request failed", error?.message || error));
  });

  route("post", "/api/auth/password/reset", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const key = ipKey("reset", req);
    if (blocked(res, key)) return;

    const token = String(req.body?.token || "");
    const password = String(req.body?.password || "");
    if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
      return res.status(400).json({ ok: false, error: "invalid_registration" });
    }
    const passwordHash = await hashPassword(password);

    const client = await getPool().connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `SELECT reset.id, reset.user_id FROM password_resets AS reset
         JOIN app_users AS app_user ON app_user.id = reset.user_id
         WHERE reset.token_hash = $1 AND reset.used_at IS NULL AND reset.expires_at > now() AND app_user.is_active = true
         FOR UPDATE OF reset`,
        [hashToken(token)]
      );
      const reset = rows[0];
      if (!reset) {
        await client.query("ROLLBACK");
        loginAttempts.recordFailure(key);
        return res.status(400).json({ ok: false, error: "reset_invalid" });
      }
      await client.query("UPDATE app_users SET password_hash = $2 WHERE id = $1", [reset.user_id, passwordHash]);
      await client.query("UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL", [reset.user_id]);
      // Trace dans l'établissement du compte (un compte n'en ouvre qu'un).
      const { rows: memberships } = await client.query("SELECT tenant_id FROM tenant_memberships WHERE user_id = $1", [reset.user_id]);
      for (const membership of memberships) {
        await recordAudit(client, {
          tenantId: membership.tenant_id,
          actor: { kind: "user", userId: reset.user_id },
          action: "account.password_reset",
          target: { type: "user", id: reset.user_id },
        });
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    loginAttempts.reset(key);
    res.json({ ok: true });
  });
}
