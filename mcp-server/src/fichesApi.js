import crypto from "node:crypto";

// Accès à l'API Express de Fiches (Spécification MCP v1.3, §1 et §3).
//
// - Le jeton personnel `frm_` du client IA n'est envoyé qu'à POST /mcp/exchange, avec le secret de
//   ce serveur. Il n'est jamais transmis à une autre route : Express ne reçoit que la credential
//   interne de 5 minutes qu'il a lui-même signée.
// - Les credentials sont gardées en mémoire, indexées par l'empreinte du jeton (jamais le jeton),
//   jusqu'à 30 s avant leur expiration. Une révocation vaut quand même tout de suite : Express relit
//   le jeton à chaque requête et répond 401, ce qui vide l'entrée.
// - Ce serveur ne calcule rien : coûts, sous-recettes, unités viennent d'Express.

const EXPIRY_MARGIN_MS = 30_000;
const MAX_CACHE_ENTRIES = 1_000;

export const tokenKey = (token) => crypto.createHash("sha256").update(token).digest("hex");

/** Erreur au format unique de la Spécification (§8). */
export function apiError(code, message, { retryable = false, status = 0, details } = {}) {
  return { ok: false, code, message, retryable, status, ...(details === undefined ? {} : { details }) };
}

export function createFichesApi({ apiUrl, serverSecret, requestTimeoutMs = 10_000, fetchImpl = globalThis.fetch, now = () => Date.now() }) {
  const credentials = new Map();

  async function call(path, init = {}) {
    let response;
    try {
      response = await fetchImpl(`${apiUrl}${path}`, { ...init, signal: AbortSignal.timeout(requestTimeoutMs) });
    } catch {
      return apiError("upstream_unavailable", "Fiches API is unreachable.", { retryable: true, status: 503 });
    }
    const payload = await response.json().catch(() => null);
    if (response.ok) return { ok: true, data: payload, status: response.status };
    if (payload && payload.ok === false && typeof payload.code === "string") {
      return apiError(payload.code, String(payload.message || payload.code), {
        retryable: Boolean(payload.retryable),
        status: response.status,
        details: payload.details,
      });
    }
    // Réponse hors contrat : on ne relaie pas son contenu.
    const retryable = response.status >= 500;
    return apiError(retryable ? "upstream_unavailable" : "internal_error", `Fiches API answered ${response.status}.`, {
      retryable,
      status: response.status,
    });
  }

  /** Jeton personnel → credential interne (mise en cache). */
  async function credentialFor(token) {
    const key = tokenKey(token);
    const cached = credentials.get(key);
    if (cached && cached.expiresAt - EXPIRY_MARGIN_MS > now()) return { ok: true, credential: cached };

    const result = await call("/mcp/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-MCP-Server-Secret": serverSecret },
      body: JSON.stringify({ token }),
    });
    if (!result.ok) {
      credentials.delete(key);
      return result;
    }
    const credential = {
      accessToken: result.data.access_token,
      expiresAt: Date.parse(result.data.expires_at),
      scopes: result.data.scopes,
      role: result.data.role,
    };
    if (credentials.size >= MAX_CACHE_ENTRIES) credentials.delete(credentials.keys().next().value);
    credentials.set(key, credential);
    return { ok: true, credential };
  }

  /** Client lié à un jeton personnel, pour la durée d'une requête MCP. */
  function forToken(token) {
    async function send(path, init = {}) {
      const exchanged = await credentialFor(token);
      if (!exchanged.ok) return exchanged;
      const result = await call(path, {
        ...init,
        headers: { ...(init.headers ?? {}), Authorization: `Bearer ${exchanged.credential.accessToken}` },
      });
      // Credential refusée (jeton révoqué, membre retiré) : on oublie l'entrée.
      if (!result.ok && result.status === 401) credentials.delete(tokenKey(token));
      return result;
    }
    return {
      get: (path) => send(path),
      /** POST de calcul seulement (impact, liste d'achat) : Express refuse toute écriture à la credential MCP. */
      post: (path, body) => send(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    };
  }

  return { credentialFor, forToken, cacheSize: () => credentials.size };
}
