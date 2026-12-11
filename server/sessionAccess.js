/**
 * Relit à chaque requête ce que le jeton signé ne peut pas savoir : le rôle actuel, et pour une
 * credential MCP l'état du jeton personnel (révoqué, expiré, supprimé avec le compte).
 * Une révocation vaut donc dès la requête suivante, sans attendre les 5 minutes de la credential.
 */
export function createSessionValidator(loadMembership, loadMcpToken = null) {
  return async function validateSession(authContext) {
    if (!authContext || authContext.kind !== "session" || !authContext.userId) {
      // Une credential MCP a toujours un utilisateur ; sans lui, elle ne vaut rien.
      return authContext?.via === "mcp" ? null : authContext;
    }

    const membership = await loadMembership({
      userId: authContext.userId,
      tenantId: authContext.tenantId,
    });
    if (!membership?.active || !membership.role) return null;

    if (authContext.via !== "mcp") return { ...authContext, role: membership.role };

    if (!loadMcpToken) return null;
    const token = await loadMcpToken({
      tokenId: authContext.mcpTokenId,
      userId: authContext.userId,
      tenantId: authContext.tenantId,
    });
    if (!token?.active) return null;
    return {
      ...authContext,
      role: membership.role,
      scopes: effectiveScopes(intersect(authContext.scopes, token.scopes), membership.role),
    };
  };
}

/** Un viewer reste en lecture seule, quel que soit le scope du jeton (Spécification MCP v1.3, §5.4). */
export function effectiveScopes(scopes, role) {
  const granted = [...new Set(scopes ?? [])].filter((scope) => scope === "read" || scope === "propose");
  return role === "viewer" ? granted.filter((scope) => scope === "read") : granted;
}

function intersect(left, right) {
  const allowed = new Set(right ?? []);
  return (left ?? []).filter((scope) => allowed.has(scope));
}
