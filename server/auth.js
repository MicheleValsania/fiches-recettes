import crypto from "node:crypto";

const DEFAULT_TOKEN_TTL_SECONDS = 8 * 60 * 60;

// Audiences des jetons signés par l'API.
// - APP_AUDIENCE : session de l'application (navigateur). Les sessions émises avant l'ajout de `aud`
//   n'en ont pas et sont lues comme des sessions de l'application jusqu'à leur expiration.
// - MCP_AUDIENCE : credential interne remise au serveur MCP par POST /api/mcp/exchange
//   (Spécification MCP v1.3, §3) : 5 minutes, `via = mcp`, scopes et id du jeton personnel.
// Toute autre audience est refusée.
export const APP_AUDIENCE = "fiches-app";
export const MCP_AUDIENCE = "fiches-api";
export const MCP_CREDENTIAL_TTL_SECONDS = 5 * 60;
export const MCP_SCOPES = ["read", "propose"];
// Préfixe des jetons personnels (server/mcpTokens.js). Un tel jeton n'est valable qu'auprès du
// serveur MCP : présenté directement à l'API, il est refusé sans autre vérification.
export const PERSONAL_TOKEN_PREFIX = "frm_";

export function safeEqual(left, right) {
  const leftHash = crypto.createHash("sha256").update(String(left)).digest();
  const rightHash = crypto.createHash("sha256").update(String(right)).digest();
  return crypto.timingSafeEqual(leftHash, rightHash);
}

export function createAuth({
  enabled,
  password = "",
  tokenSecret = "",
  serviceToken = "",
  tenantId = "",
  tokenTtlSeconds = DEFAULT_TOKEN_TTL_SECONDS,
  now = () => Date.now(),
} = {}) {
  const normalizedPassword = String(password).trim();
  const normalizedTokenSecret = String(tokenSecret).trim();
  const normalizedServiceToken = String(serviceToken).trim();
  const normalizedTenantId = String(tenantId).trim();
  const authRequired = enabled ?? normalizedPassword.length > 0;

  if (authRequired && !normalizedTokenSecret) {
    throw new Error("AUTH_TOKEN_SECRET is required when authentication is enabled.");
  }
  if (!normalizedTenantId) {
    throw new Error("A tenantId is required for every authentication context.");
  }

  function sign(encodedPayload) {
    return crypto.createHmac("sha256", normalizedTokenSecret).update(encodedPayload).digest("base64url");
  }

  function signPayload(claims, ttlSeconds) {
    const expiresAt = Math.floor(now() / 1000) + ttlSeconds;
    const payload = Buffer.from(
      JSON.stringify({ ...claims, exp: expiresAt, nonce: crypto.randomBytes(16).toString("base64url") })
    ).toString("base64url");
    return {
      token: `${payload}.${sign(payload)}`,
      expiresAt: new Date(expiresAt * 1000).toISOString(),
    };
  }

  function issueSessionToken({ tenantId: sessionTenantId, userId = null, role = "owner" } = {}) {
    if (!authRequired) return null;
    const tokenTenantId = String(sessionTenantId || normalizedTenantId).trim();
    if (!tokenTenantId) throw new Error("A tenantId is required to issue a session token.");
    return signPayload(
      { aud: APP_AUDIENCE, tid: tokenTenantId, uid: userId ? String(userId) : null, role: String(role || "viewer") },
      tokenTtlSeconds
    );
  }

  /** Credential interne pour le serveur MCP : jamais émise sans jeton personnel vérifié. */
  function issueMcpCredential({ tenantId: credentialTenantId, userId, role, tokenId, scopes }) {
    if (!authRequired) throw new Error("MCP credentials require authentication to be enabled.");
    if (!credentialTenantId || !userId || !tokenId) throw new Error("tenantId, userId and tokenId are required.");
    const validScopes = [...new Set(scopes)].filter((scope) => MCP_SCOPES.includes(scope));
    if (!validScopes.includes("read")) throw new Error("An MCP credential needs at least the read scope.");
    return signPayload(
      {
        aud: MCP_AUDIENCE,
        via: "mcp",
        tid: String(credentialTenantId),
        uid: String(userId),
        role: String(role || "viewer"),
        tkn: String(tokenId),
        scp: validScopes,
      },
      MCP_CREDENTIAL_TTL_SECONDS
    );
  }

  function readSessionToken(token) {
    if (!token || typeof token !== "string") return null;
    const [payload, signature, ...rest] = token.split(".");
    if (!payload || !signature || rest.length > 0 || !safeEqual(signature, sign(payload))) return null;

    try {
      const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
      if (!Number.isFinite(parsed.exp) || parsed.exp <= Math.floor(now() / 1000)) return null;
      if (typeof parsed.tid !== "string" || !parsed.tid.trim()) return null;
      if (typeof parsed.role !== "string" || !parsed.role.trim()) return null;
      const session = {
        tenantId: parsed.tid,
        userId: typeof parsed.uid === "string" && parsed.uid ? parsed.uid : null,
        role: parsed.role,
        expiresAt: parsed.exp,
      };
      if (parsed.aud === undefined || parsed.aud === APP_AUDIENCE) {
        // Session de l'application (sans `aud` : émise avant cette version, valable au plus
        // AUTH_TOKEN_TTL_SECONDS). Elle ne porte jamais les champs MCP : un jeton qui en porte
        // sans l'audience MCP est refusé, il ne peut pas passer pour une session ordinaire.
        return parsed.via === undefined && parsed.tkn === undefined && parsed.scp === undefined ? session : null;
      }
      if (parsed.aud !== MCP_AUDIENCE || parsed.via !== "mcp") return null;
      if (!session.userId || typeof parsed.tkn !== "string" || !parsed.tkn) return null;
      if (!Array.isArray(parsed.scp) || !parsed.scp.includes("read")) return null;
      if (parsed.scp.some((scope) => !MCP_SCOPES.includes(scope))) return null;
      return { ...session, via: "mcp", mcpTokenId: parsed.tkn, scopes: [...parsed.scp] };
    } catch {
      return null;
    }
  }

  function verifySessionToken(token) {
    return Boolean(readSessionToken(token));
  }

  function passwordMatches(candidate) {
    return authRequired && Boolean(normalizedPassword) && safeEqual(candidate || "", normalizedPassword);
  }

  function requestAuth(req) {
    if (!authRequired) {
      return { tenantId: normalizedTenantId, userId: null, role: "owner", kind: "development" };
    }

    const providedServiceToken = req.get("x-service-token") || "";
    if (
      normalizedServiceToken &&
      providedServiceToken &&
      safeEqual(providedServiceToken, normalizedServiceToken)
    ) {
      return { tenantId: normalizedTenantId, userId: null, role: "service", kind: "service" };
    }

    const authorization = req.get("authorization") || "";
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) return null;
    // Jeton personnel présenté directement : il ne vaut qu'auprès du serveur MCP.
    if (match[1].trim().startsWith(PERSONAL_TOKEN_PREFIX)) return null;
    const session = readSessionToken(match[1].trim());
    if (!session) return null;
    const context = { tenantId: session.tenantId, userId: session.userId, role: session.role, kind: "session" };
    return session.via === "mcp"
      ? { ...context, via: "mcp", mcpTokenId: session.mcpTokenId, scopes: session.scopes }
      : context;
  }

  function requestIsAuthorized(req) {
    return Boolean(requestAuth(req));
  }

  return {
    authRequired,
    issueMcpCredential,
    issueSessionToken,
    passwordMatches,
    readSessionToken,
    requestAuth,
    requestIsAuthorized,
    verifySessionToken,
  };
}

export function createLoginAttemptTracker({ maxFailures = 5, windowMs = 15 * 60 * 1000, now = () => Date.now() } = {}) {
  const failuresByKey = new Map();

  function activeFailures(key) {
    const cutoff = now() - windowMs;
    const active = (failuresByKey.get(key) || []).filter((timestamp) => timestamp > cutoff);
    if (active.length > 0) failuresByKey.set(key, active);
    else failuresByKey.delete(key);
    return active;
  }

  return {
    isBlocked(key) {
      const failures = activeFailures(key);
      if (failures.length < maxFailures) return { blocked: false, retryAfterSeconds: 0 };
      const retryAfterSeconds = Math.max(1, Math.ceil((failures[0] + windowMs - now()) / 1000));
      return { blocked: true, retryAfterSeconds };
    },
    recordFailure(key) {
      const failures = activeFailures(key);
      failures.push(now());
      failuresByKey.set(key, failures);
    },
    reset(key) {
      failuresByKey.delete(key);
    },
  };
}
