import crypto from "node:crypto";

import { auditFor } from "./audit.js";
import { MCP_CREDENTIAL_TTL_SECONDS, MCP_SCOPES, PERSONAL_TOKEN_PREFIX, safeEqual } from "./auth.js";
import { sendError } from "./http.js";
import { effectiveScopes } from "./sessionAccess.js";
import { withTransaction } from "./transaction.js";

// Jetons personnels pour connecter une IA (Spécification MCP v1.3, §3, parcours A).
//
// - Créés par la personne elle-même dans Paramètres › Connecter votre IA, pour son compte et son
//   établissement. Montrés une seule fois : seule l'empreinte SHA-256 est gardée (comme les invitations).
// - Valables uniquement auprès du serveur MCP. Celui-ci les échange contre une credential interne
//   de 5 minutes (POST /api/mcp/exchange) ; l'API refuse un jeton `frm_` présenté directement.
// - Scopes : `read`, ou `read` + `propose`. Un viewer n'obtient jamais `propose`.
//   `propose` permet de créer des propositions, qu'une personne approuve dans Fiches ; jamais d'écrire.
// - Révocation, expiration et suppression du compte valent dès la requête suivante
//   (server/sessionAccess.js relit le jeton à chaque appel).
//
// Ce que la credential MCP peut lire : liste explicite ci-dessous. Membres, registre, compte et
// gestion des jetons en sont exclus : une IA ne crée pas de jeton et ne voit pas l'équipe.

export const DEFAULT_TOKEN_DAYS = 90;
export const ALLOWED_TOKEN_DAYS = [30, 90, 180, 365];
export const MAX_ACTIVE_TOKENS_PER_USER = 10;
const MAX_NAME_LENGTH = 80;

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

export async function ensureMcpTokenSchema(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS mcp_tokens (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      token_hint TEXT NOT NULL,
      scopes TEXT[] NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ NOT NULL,
      last_used_at TIMESTAMPTZ,
      revoked_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS mcp_tokens_user_idx ON mcp_tokens (tenant_id, user_id);
  `);
}

// Routes lisibles avec une credential MCP (chemins relatifs à /api).
const MCP_READ_ROUTES = [
  ["GET", /^\/fiches$/],
  ["GET", /^\/fiches\/[^/]+$/],
  ["GET", /^\/fiches\/[^/]+\/costing$/],
  ["GET", /^\/fiches\/[^/]+\/review$/],
  ["POST", /^\/costing\/preview$/], // calcul sans écriture
  ["GET", /^\/suppliers$/],
  ["GET", /^\/suppliers\/[^/]+\/products$/],
  ["GET", /^\/suppliers\/[^/]+\/products\/[^/]+\/price-history$/],
  ["GET", /^\/products$/],
  ["GET", /^\/products\/[^/]+\/price-history$/],
  ["POST", /^\/costing\/impact$/], // calcul sans écriture
  ["POST", /^\/orders\/build-list$/], // calcul sans écriture
  ["GET", /^\/price-changes$/],
  ["GET", /^\/categories$/],
  ["GET", /^\/sites$/],
];

// Avec le scope `propose` : créer une proposition et suivre les siennes. Approuver ou refuser n'est pas ici
// et ne doit jamais y entrer : la décision appartient à une personne, dans Fiches (server/proposals.js).
const MCP_PROPOSE_ROUTES = [
  ["POST", /^\/proposals$/],
  ["GET", /^\/proposals$/],
  ["GET", /^\/proposals\/[^/]+$/],
];

/**
 * Contrôle d'accès d'une credential MCP. Le scope l'emporte sur le rôle : un rédacteur connecté
 * avec un jeton `read` ne peut rien écrire. Renvoie null si la requête est permise.
 */
export function mcpAccessError(method, path, scopes) {
  const verb = method === "HEAD" ? "GET" : method;
  if (!(scopes ?? []).includes("read")) return { status: 403, code: "scope_missing", message: "Scope read required." };
  if (MCP_READ_ROUTES.some(([allowedMethod, pattern]) => allowedMethod === verb && pattern.test(path))) return null;
  if (MCP_PROPOSE_ROUTES.some(([allowedMethod, pattern]) => allowedMethod === verb && pattern.test(path))) {
    return scopes.includes("propose") ? null : { status: 403, code: "scope_missing", message: "Scope propose required." };
  }
  if (verb === "GET") return { status: 403, code: "forbidden", message: "This resource is not available to AI connections." };
  // Aucune écriture directe : les écritures passent par des propositions approuvées dans Fiches.
  return scopes.includes("propose")
    ? { status: 403, code: "forbidden", message: "Direct writes are not allowed; use a proposal." }
    : { status: 403, code: "scope_missing", message: "Scope propose required." };
}

/** Jeton personnel encore valable pour cet utilisateur et cet établissement. */
export async function loadActiveMcpToken(pool, { tokenId, userId, tenantId }) {
  const { rows } = await pool.query(
    `SELECT scopes FROM mcp_tokens
     WHERE id = $1 AND user_id = $2 AND tenant_id = $3 AND revoked_at IS NULL AND expires_at > now()`,
    [tokenId, userId, tenantId]
  );
  return rows[0] ? { active: true, scopes: rows[0].scopes } : null;
}

function tokenStatus(row) {
  if (row.revoked_at) return "revoked";
  if (new Date(row.expires_at).getTime() <= Date.now()) return "expired";
  return "active";
}

/**
 * Échange réservé au serveur MCP (sans session) : son secret + un jeton personnel → credential
 * interne de 5 minutes. Déclarée avant le contrôle de session. Sans MCP_SERVER_SECRET : 404.
 */
export function registerMcpExchangeRoute({ route, getPool, auth, serverSecrets, attempts }) {
  // Secret courant, puis éventuellement le précédent pendant une rotation.
  const secrets = (serverSecrets ?? []).map((value) => String(value || "").trim()).filter(Boolean);
  // Chaque secret est comparé à temps constant, sans s'arrêter au premier : la durée ne dit pas lequel a servi.
  const secretMatches = (candidate) => secrets.map((secret) => safeEqual(candidate, secret)).some(Boolean);

  route("post", "/api/mcp/exchange", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (secrets.length === 0 || !auth.authRequired) return sendError(res, 404, "not_found", "MCP access is not enabled.");

    // Le secret du serveur MCP est la seule porte : ses échecs bloquent l'adresse IP.
    // Un jeton personnel inconnu ne bloque rien (256 bits, et tous les appels viennent du serveur MCP).
    const ipKey = `mcp-exchange:${req.ip || req.socket.remoteAddress || "unknown"}`;
    const block = attempts.isBlocked(ipKey);
    if (block.blocked) {
      return sendError(res, 429, "rate_limited", "Too many attempts.", {
        retryable: true,
        retryAfterSeconds: block.retryAfterSeconds,
      });
    }
    if (!secretMatches(req.get("x-mcp-server-secret") || "")) {
      attempts.recordFailure(ipKey);
      return sendError(res, 401, "unauthorized", "Invalid MCP server credential.");
    }

    const token = String(req.body?.token || "").trim();
    if (!token.startsWith(PERSONAL_TOKEN_PREFIX)) return sendError(res, 401, "unauthorized", "Invalid personal token.");

    const { rows } = await getPool().query(
      `SELECT token.id, token.tenant_id, token.user_id, token.scopes, token.expires_at, token.revoked_at,
              membership.role, app_user.is_active
       FROM mcp_tokens AS token
       JOIN app_users AS app_user ON app_user.id = token.user_id
       LEFT JOIN tenant_memberships AS membership
         ON membership.user_id = token.user_id AND membership.tenant_id = token.tenant_id
       WHERE token.token_hash = $1`,
      [hashToken(token)]
    );
    const row = rows[0];
    if (!row || !row.is_active || !row.role) return sendError(res, 401, "unauthorized", "Invalid personal token.");
    const status = tokenStatus(row);
    if (status === "revoked") return sendError(res, 401, "token_revoked", "This token has been revoked.");
    if (status === "expired") return sendError(res, 401, "token_expired", "This token has expired.");

    const scopes = effectiveScopes(row.scopes, row.role);
    await getPool().query("UPDATE mcp_tokens SET last_used_at = now() WHERE id = $1", [row.id]);
    const credential = auth.issueMcpCredential({
      tenantId: row.tenant_id,
      userId: row.user_id,
      role: row.role,
      tokenId: row.id,
      scopes,
    });
    res.json({
      ok: true,
      access_token: credential.token,
      token_type: "Bearer",
      expires_in: MCP_CREDENTIAL_TTL_SECONDS,
      expires_at: credential.expiresAt,
      scopes,
      role: row.role,
    });
  });
}

/** Gestion de ses propres jetons, avec une session de l'application (jamais avec une credential MCP). */
export function registerMcpTokenRoutes({ route, pool, tenantId }) {
  const personalOnly = (req, res) => {
    if (req.auth?.userId && req.auth.via !== "mcp") return true;
    sendError(res, 403, "forbidden", "A personal account session is required.");
    return false;
  };

  const listTokens = async (tenant, userId) => {
    const { rows } = await pool.query(
      `SELECT id, name, token_hint, scopes, created_at, expires_at, last_used_at, revoked_at
       FROM mcp_tokens
       WHERE tenant_id = $1 AND user_id = $2 AND revoked_at IS NULL
       ORDER BY created_at DESC`,
      [tenant, userId]
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      hint: `${PERSONAL_TOKEN_PREFIX}${row.token_hint}…`,
      scopes: row.scopes,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      lastUsedAt: row.last_used_at,
      status: tokenStatus(row),
    }));
  };

  route("get", "/api/account/mcp-tokens", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!personalOnly(req, res)) return;
    res.json({
      ok: true,
      tokens: await listTokens(tenantId(req), req.auth.userId),
      allowedScopes: req.auth.role === "viewer" ? ["read"] : MCP_SCOPES,
      allowedDays: ALLOWED_TOKEN_DAYS,
      defaultDays: DEFAULT_TOKEN_DAYS,
    });
  });

  route("post", "/api/account/mcp-tokens", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!personalOnly(req, res)) return;
    const name = String(req.body?.name ?? "").trim();
    if (name.length < 1 || name.length > MAX_NAME_LENGTH) {
      return sendError(res, 400, "validation_error", "Name must be 1 to 80 characters.", { details: { field: "name" } });
    }
    const requested = Array.isArray(req.body?.scopes) ? [...new Set(req.body.scopes.map(String))] : ["read"];
    if (!requested.includes("read") || requested.some((scope) => !MCP_SCOPES.includes(scope))) {
      return sendError(res, 400, "validation_error", "Scopes must be [\"read\"] or [\"read\", \"propose\"].", {
        details: { field: "scopes" },
      });
    }
    if (requested.includes("propose") && req.auth.role === "viewer") {
      return sendError(res, 403, "read_only", "A read-only member cannot grant the propose scope.");
    }
    const days = req.body?.expiresInDays === undefined ? DEFAULT_TOKEN_DAYS : Number(req.body.expiresInDays);
    if (!ALLOWED_TOKEN_DAYS.includes(days)) {
      return sendError(res, 400, "validation_error", `expiresInDays must be one of ${ALLOWED_TOKEN_DAYS.join(", ")}.`, {
        details: { field: "expiresInDays" },
      });
    }

    const tenant = tenantId(req);
    const secret = crypto.randomBytes(32).toString("base64url");
    const token = `${PERSONAL_TOKEN_PREFIX}${secret}`;
    const id = crypto.randomUUID();
    const created = await withTransaction(pool, async (client) => {
      // Verrou sur le compte : deux créations simultanées ne dépassent pas la limite.
      await client.query("SELECT 1 FROM app_users WHERE id = $1 FOR UPDATE", [req.auth.userId]);
      const { rows } = await client.query(
        `SELECT count(*)::int AS n FROM mcp_tokens
         WHERE tenant_id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > now()`,
        [tenant, req.auth.userId]
      );
      if (rows[0].n >= MAX_ACTIVE_TOKENS_PER_USER) return false;
      const inserted = await client.query(
        `INSERT INTO mcp_tokens (id, tenant_id, user_id, name, token_hash, token_hint, scopes, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(days => $8))
         RETURNING expires_at`,
        [id, tenant, req.auth.userId, name, hashToken(token), secret.slice(0, 6), requested, days]
      );
      await auditFor(req, tenant)(client, "mcp_token.created", { type: "mcp_token", id, label: name }, {
        scopes: requested,
        expiresAt: inserted.rows[0].expires_at,
      });
      return true;
    });
    if (!created) {
      return sendError(res, 409, "conflict", `At most ${MAX_ACTIVE_TOKENS_PER_USER} active tokens per person: revoke one first.`, {
        details: { reason: "too_many_tokens" },
      });
    }
    const tokenRow = (await listTokens(tenant, req.auth.userId)).find((item) => item.id === id);
    res.status(201).json({ ok: true, token, tokenInfo: tokenRow });
  });

  route("delete", "/api/account/mcp-tokens/:id", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!personalOnly(req, res)) return;
    const tenant = tenantId(req);
    const revoked = await withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `UPDATE mcp_tokens SET revoked_at = now()
         WHERE id = $1 AND tenant_id = $2 AND user_id = $3 AND revoked_at IS NULL
         RETURNING name`,
        [req.params.id, tenant, req.auth.userId]
      );
      if (rows[0]) {
        await auditFor(req, tenant)(client, "mcp_token.revoked", { type: "mcp_token", id: req.params.id, label: rows[0].name });
      }
      return rows[0];
    });
    if (!revoked) return sendError(res, 404, "not_found", "Token not found.");
    res.json({ ok: true });
  });
}
