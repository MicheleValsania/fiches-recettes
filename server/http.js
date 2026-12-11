export function asyncRoute(handler) {
  return function asyncRouteHandler(req, res, next) {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

/**
 * Erreur au format unique de la Spécification MCP v1.3, §8 :
 * { ok: false, code, message, retryable, details?, hint?, retry_after? }.
 * `code` est stable (lu par l'application et par le serveur MCP) ; `message` est pour un humain ou une IA.
 */
export function sendError(res, status, code, message, { retryable = false, details, hint, retryAfterSeconds } = {}) {
  if (retryAfterSeconds) res.set("Retry-After", String(retryAfterSeconds));
  return res.status(status).json({
    ok: false,
    code,
    message,
    retryable,
    ...(details === undefined ? {} : { details }),
    ...(hint === undefined ? {} : { hint }),
    ...(retryAfterSeconds ? { retry_after: retryAfterSeconds } : {}),
  });
}

// Base momentanément injoignable : l'appelant peut réessayer (503 upstream_unavailable).
const UNAVAILABLE_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "08000",
  "08001",
  "08003",
  "08004",
  "08006",
  "53300",
  "57P01",
  "57P02",
  "57P03",
]);

export function isTransientDatabaseError(error) {
  if (UNAVAILABLE_CODES.has(error?.code)) return true;
  const message = String(error?.message ?? "");
  return /Connection terminated|connection timeout|timeout exceeded when trying to connect/i.test(message);
}
