import { z } from "zod";

import { CONTROL_TYPES, FISH_PROOFS, SHELF_LIFE_SOURCES, SHELF_LIFE_UNITS, STORAGE_MODES } from "../../src/utils/foodSafety.ts";
import { READ_ONLY, fail, id, ok } from "./toolHelpers.js";

// Outils de proposition (Spécification MCP v1.3, §6.2 ; choix du 26/12/2026). Enregistrés seulement si le jeton
// a le scope `propose`. Ils préparent une modification ; une personne l'approuve dans Fiches. Il n'existe pas
// d'outil pour approuver, refuser ou valider, et Express refuserait ces routes à la credential MCP.

const PROPOSE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const text = (max, description) => z.string().max(max).describe(description);
const number = (description) => z.string().max(20).describe(`${description} Nombre écrit en texte, ex. "68" ou "2,5".`);

const control = z.strictObject({
  type: z.enum(CONTROL_TYPES).describe("Étape à contrôler, une seule fois chacune."),
  tempC: number("Température à cœur, en °C.").optional(),
  time: number("Cuisson : minutes de tenue à cœur. Autres contrôles : heures maximum.").optional(),
  lowTemp: z.boolean().optional().describe("Cuisson sous vide ou à basse température : bathTempC et thicknessMm deviennent nécessaires."),
  bathTempC: number("Température du bain, en °C.").optional(),
  thicknessMm: number("Épaisseur maximale, en mm.").optional(),
  fishProof: z.enum(FISH_PROOFS).optional().describe("Poisson cru : preuve du traitement contre les parasites."),
  check: text(300, "Comment vérifier, seulement si différent du texte proposé par Fiches.").optional(),
  action: text(300, "Que faire sinon, seulement si différent du texte proposé par Fiches.").optional(),
  reason: text(300, "Raison donnée par le chef d'un réglage moins strict que le repère.").optional(),
});

const storage = z.strictObject({
  mode: z.enum(STORAGE_MODES),
  tempMaxC: number("Température maximale, en °C.").optional(),
  duration: number("Durée de conservation. Ne jamais l'inventer : laisser vide si la personne ne l'a pas donnée.").optional(),
  unit: z.enum(SHELF_LIFE_UNITS),
  source: z.enum(SHELF_LIFE_SOURCES).describe('Origine de la durée, donnée par la personne. "pending" tant qu\'elle n\'est pas prouvée.'),
  proof: text(300, "Référence de l'analyse ou du document du fabricant.").optional(),
  reason: text(300, "Raison d'une température plus haute que le repère.").optional(),
});

const changes = z.strictObject({
  title: text(200, "Titre.").optional(),
  portions: z.number().positive().max(100_000).optional().describe("Nombre de portions. Ne change pas les quantités."),
  ingredients: z
    .array(
      z.strictObject({
        from: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Position (à partir de 0) de la ligne actuelle à reprendre, avec son produit et son prix. Absent : nouvelle ligne."),
        name: text(200, "Nom affiché. Obligatoire pour une nouvelle ligne.").optional(),
        qty: text(80, 'Quantité avec unité, ex. "500 g".').optional(),
        note: text(500, "Note.").optional(),
      })
    )
    .min(1)
    .max(150)
    .optional()
    .describe("Liste entière, dans l'ordre voulu. Une ligne actuelle qui n'est pas reprise avec `from` est retirée."),
  steps: z.array(z.string().max(3000)).max(100).optional().describe("Procédure entière, une étape par élément."),
  allergens: z
    .array(z.string().max(80))
    .max(14)
    .optional()
    .describe("Liste entière, parmi les 14 allergènes réglementaires (nom en français, italien ou anglais)."),
  foodSafety: z
    .strictObject({
      service: z.enum(["immediate", "advance"]).describe("immediate : servi tout de suite ; advance : préparé à l'avance."),
      controls: z.array(control).max(CONTROL_TYPES.length),
      storage: z.array(storage).max(10).describe("Vide si service est immediate."),
    })
    .optional()
    .describe("Hygiène et conservation : bloc entier."),
  equipment: z.array(z.string().max(200)).max(60).optional().describe("Liste entière du matériel."),
  notes: text(5000, "Notes.").optional(),
});

const withoutOk = ({ ok: _ok, ...data }) => data;

export function registerProposalTools(server, api) {
  server.registerTool(
    "propose_update_fiche",
    {
      title: "Proposer une modification de fiche",
      description:
        "Prépare une modification d'une fiche existante. Rien n'est modifié : une personne compare, puis approuve ou refuse dans Fiches (approval_url), sous 7 jours. Lire d'abord get_fiche. N'envoyer que les champs à changer ; chaque champ envoyé remplace l'actuel en entier. Ne jamais inventer une durée, une température, un allergène ou une quantité : demander à la personne, ou laisser manquant et le dire. Prix, fournisseurs, suppression et validation sont impossibles ici. Une nouvelle proposition sur la même fiche remplace la précédente. issues_after liste ce qui manquera encore pour valider la fiche.",
      inputSchema: {
        fiche_id: id("Identifiant de la fiche (list_fiches)."),
        reason: z
          .string()
          .trim()
          .min(1)
          .max(1000)
          .describe("Explication courte pour la personne qui décide : ce qui change, pourquoi, et ce qui vient d'elle ou de l'IA."),
        changes,
      },
      annotations: PROPOSE,
    },
    async ({ fiche_id, reason, changes: wanted }) => {
      const result = await api.post("/proposals", { fiche_id, reason, changes: wanted });
      return result.ok ? ok(withoutOk(result.data)) : fail(result);
    }
  );

  server.registerTool(
    "list_proposals",
    {
      title: "Lister les propositions en attente",
      description:
        "Propositions de la personne connectée qui attendent une décision dans Fiches. stale : la fiche a changé depuis, il faut relire la fiche et proposer de nouveau.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      const result = await api.get("/proposals");
      if (!result.ok) return fail(result);
      const proposals = result.data.proposals.map(({ proposal_id, fiche_id, fiche_title, status, reason, fields, created_at, expires_at }) => ({
        proposal_id, fiche_id, fiche_title, status, reason, fields, created_at, expires_at,
      }));
      return ok({ proposals, total: proposals.length, approval_url: result.data.approval_url });
    }
  );

  server.registerTool(
    "get_proposal",
    {
      title: "Suivre une proposition",
      description: "État et contenu d'une proposition : pending, applied, rejected, stale (fiche modifiée depuis), superseded ou expired.",
      inputSchema: { proposal_id: id("Identifiant rendu par propose_update_fiche.") },
      annotations: READ_ONLY,
    },
    async ({ proposal_id }) => {
      const result = await api.get(`/proposals/${encodeURIComponent(proposal_id)}`);
      return result.ok ? ok(withoutOk(result.data)) : fail(result);
    }
  );
}
