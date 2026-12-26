// Validation « Hygiène et conservation » d'une fiche.
//
// - Une personne (propriétaire ou administrateur) valide un contenu précis ; l'empreinte de ce contenu est gardée
//   avec la date et l'auteur. Dès que les ingrédients, étapes, allergènes ou contrôles changent, l'empreinte ne
//   correspond plus : la fiche redevient « à vérifier » (src/utils/foodSafety.ts → reviewState).
// - La validation n'est jamais lue dans le corps d'un enregistrement : un client, un import JSON ou une IA
//   ne peut pas déclarer une fiche validée.
// - Une credential MCP n'a pas accès à cette route (server/mcpTokens.js, liste fermée).

import { foodSafetyIssues, normalizeFoodSafety, reviewState, safetyFingerprint } from "../src/utils/foodSafety.ts";
import { auditFor } from "./audit.js";
import { sendError } from "./http.js";
import { withTransaction } from "./transaction.js";

/** Fiche à enregistrer : bloc d'hygiène relu champ par champ, validation reprise de la base seulement. */
export function ficheDataForSave(body, previous) {
  const { validation: _ignored, revision: _revision, foodSafety, ...data } = body;
  const safety = normalizeFoodSafety(foodSafety);
  if (safety) data.foodSafety = safety;
  if (previous?.validation) data.validation = previous.validation;
  return data;
}

/** Accord de la personne connectée sur ce contenu précis. */
export async function buildValidation(client, req, data) {
  const { rows } = await client.query("SELECT COALESCE(NULLIF(display_name, ''), email) AS name FROM app_users WHERE id = $1", [
    req.auth?.userId ?? null,
  ]);
  return { validatedAt: new Date().toISOString(), validatedBy: rows[0]?.name ?? null, fingerprint: safetyFingerprint(data) };
}

export function registerFicheValidationRoutes({ route, pool, tenantId, managerRoles }) {
  // État et manques de la fiche enregistrée, calculés ici pour le serveur MCP (qui ne calcule rien).
  route("get", "/api/fiches/:id/review", async (req, res) => {
    const { rows } = await pool.query("SELECT data FROM fiches WHERE id = $1 AND tenant_id = $2", [req.params.id, tenantId(req)]);
    if (!rows[0]) return sendError(res, 404, "not_found", "Fiche not found.");
    res.json({ ok: true, review_status: reviewState(rows[0].data), issues: foodSafetyIssues(rows[0].data) });
  });

  route("post", "/api/fiches/:id/validate", async (req, res) => {
    if (!managerRoles.has(req.auth?.role)) {
      return sendError(res, 403, "manager_only", "Only an owner or an administrator can validate a fiche.");
    }
    const tenant = tenantId(req);
    const result = await withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        "SELECT title, data FROM fiches WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
        [req.params.id, tenant]
      );
      if (!rows[0]) return { status: 404, code: "not_found", message: "Fiche not found." };
      const { title, data } = rows[0];
      // La personne valide ce qu'elle a sous les yeux, pas une version enregistrée entre-temps ailleurs.
      const fingerprint = safetyFingerprint(data);
      if (req.body?.fingerprint !== fingerprint) {
        return { status: 409, code: "conflict", message: "The fiche has changed since it was read." };
      }
      const issues = foodSafetyIssues(data);
      if (issues.length) {
        return { status: 400, code: "validation_error", message: "The fiche is not complete.", details: { issues } };
      }
      const validation = await buildValidation(client, req, data);
      await client.query("UPDATE fiches SET data = jsonb_set(data, '{validation}', $3::jsonb) WHERE id = $1 AND tenant_id = $2", [
        req.params.id,
        tenant,
        JSON.stringify(validation),
      ]);
      await auditFor(req, tenant)(client, "fiche.validated", { type: "fiche", id: req.params.id, label: title });
      return { validation };
    });
    if (!result.validation) {
      return sendError(res, result.status, result.code, result.message, { details: result.details });
    }
    res.json({ ok: true, validation: result.validation });
  });
}
