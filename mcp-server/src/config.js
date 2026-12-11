// Configuration du serveur MCP (variables d'environnement du service Railway « fiches-mcp »).
// Le serveur refuse de démarrer s'il manque une valeur obligatoire.

export const PROTOCOL_NOTE =
  "SDK @modelcontextprotocol/sdk 1.32.2 (version exacte, package.json), révision du protocole 2025-11-25 (et versions antérieures acceptées par le SDK).";

export function readConfig(env = process.env) {
  const problems = [];
  const apiUrl = String(env.FICHES_API_URL || "").trim().replace(/\/+$/, "");
  const serverSecret = String(env.MCP_SERVER_SECRET || "").trim();
  if (!apiUrl) problems.push("FICHES_API_URL is required (e.g. https://…/api).");
  else if (!/^https?:\/\//.test(apiUrl)) problems.push("FICHES_API_URL must start with http:// or https://.");
  else if (apiUrl.startsWith("http://") && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(apiUrl)) {
    problems.push("FICHES_API_URL must use https outside localhost.");
  }
  if (serverSecret.length < 32) problems.push("MCP_SERVER_SECRET is required (at least 32 characters, same value as the API).");

  const rate = Number(env.MCP_RATE_LIMIT_PER_MINUTE || 60);
  const allowedHosts = String(env.MCP_ALLOWED_HOSTS || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  const allowedOrigins = String(env.MCP_ALLOWED_ORIGINS || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  return {
    problems,
    config: {
      apiUrl,
      serverSecret,
      port: Number(env.PORT || 3002),
      ratePerMinute: Number.isFinite(rate) && rate > 0 ? Math.trunc(rate) : 60,
      // Protection contre le DNS rebinding : en-tête Host attendu (ex. fiches-mcp.up.railway.app).
      allowedHosts,
      // Origines de navigateur admises (vide : toute requête portant un en-tête Origin est refusée).
      allowedOrigins,
      requestTimeoutMs: 10_000,
    },
  };
}
