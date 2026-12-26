# Serveur MCP de Fiches Recettes — lecture et propositions (0.3.0)

Référence : *Spécification MCP v1.3* (§1–3, §6.1, §8, §9). Usage interne en cuisine avant toute ouverture aux clients.

## Versions fixées (§9.1)

| | Version |
|---|---|
| `@modelcontextprotocol/sdk` | **1.32.2** (exacte, sans `^`) |
| Révision du protocole MCP | **2025-11-25** (le SDK accepte aussi 2025-06-18, 2025-03-26, 2024-11-05) |
| `zod` | 4.6.7 |
| Node | ≥ 22.18 (importe `src/utils/nameMatch.ts` de l'application) |

Toute mise à jour du SDK ou du protocole : PR dédiée, avec le test d'intégration (connexion + outils de lecture).

## Ce que fait le serveur

- **Streamable HTTP sans état** : `POST /mcp` uniquement (`GET /mcp` → 405), `GET /health`.
- **Authentification, parcours A** : `Authorization: Bearer frm_…`, jeton personnel créé dans Fiches › Paramètres › *Connecter votre IA*.
  Le jeton est échangé contre une credential interne de 5 minutes (`POST /api/mcp/exchange` avec `MCP_SERVER_SECRET`). Seul l'échange voit le jeton ; toutes les autres requêtes vers Express portent la credential. Rien n'est journalisé.
- **Aucun calcul** : coûts, sous-recettes et unités viennent d'Express (§1). Le serveur filtre par nom avec la normalisation unique (`normalizeName`) et met en forme.
- **Limite** de requêtes par jeton : `MCP_RATE_LIMIT_PER_MINUTE` (60 par défaut) → 429.
- **Origin** : une requête qui porte un en-tête `Origin` est refusée (403), sauf origine listée dans `MCP_ALLOWED_ORIGINS`.

## Outils de lecture

| Outil | Entrée | Sortie |
|---|---|---|
| `list_fiches` | `query?`, `category?`, `archived?` (`exclude` par défaut), `limit?` | id, titre, catégorie, mise à jour, archivée |
| `get_fiche` | `fiche_id` | fiche, contrat de food cost (§7) et `review` (`status`, `issues[]`) ; anciens blocs HACCP, conservation et étiquettes non transmis |
| `list_suppliers` | `query?`, `limit?` | id, nom |
| `list_products` | `supplier_id?`, `query?`, `limit?` | id, nom, fournisseur, code, prix HT, unité, prix d'origine (`GET /api/products`, un seul appel) |
| `get_price_history` | `product_id` | variations (date, prix avant/après, %, source) ; produit inconnu → `not_found` |
| `get_cost_impact` | `product_id`, `new_unit_price`, `unit?` | fiches touchées (directement ou par sous-recette), coût/portion et food cost % avant → après, écart (`POST /api/costing/impact`) |
| `build_order_list` | `lines: [{ fiche_id, portions }]`, `expand_sub_recipes?` | quantités à acheter par produit (`qty_net`, `qty_gross`, part de chaque fiche dans `fiches[]`), `preparations[]`, `unresolved[]` avec raison, fiche du plan d'origine et quantité nécessaire quand elle est lisible (`POST /api/orders/build-list`) |

Toutes : `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`.
Erreur d'outil : `isError: true` et le format unique `{ ok: false, code, message, retryable }`.

Les 7 outils de la v0 (§6.1) sont présents. Les deux calculs sont faits par Express avec les modules de l'application (`src/utils/ficheCostReport.ts`, `src/utils/orderList.ts`) : ce serveur ne calcule rien. Raisons de `unresolved` : `fiche_not_found`, `no_portions`, `not_linked`, `no_qty`, `ambiguous_qty`, `unit_mismatch`, `product_without_unit`, `sub_recipe_not_found`, `sub_recipe_no_yield`, `sub_recipe_cycle`, `sub_recipe_depth`.

## Outils de proposition (jeton « Lecture + propositions »)

| Outil | Entrée | Sortie |
|---|---|---|
| `propose_update_fiche` | `fiche_id`, `reason`, `changes` | proposition : avant/après, `issues_after`, `expires_at` (7 jours), `approval_url` |
| `list_proposals` | – | propositions en attente de la personne |
| `get_proposal` | `proposal_id` | état et contenu |

`propose_update_fiche` : `readOnlyHint: false`, `destructiveHint: false` ; les deux autres sont en lecture seule. Avec un jeton « Lecture », ces outils ne sont pas annoncés.
Une personne approuve dans Fiches › *Propositions*. Aucun outil n'approuve, ne refuse ni ne valide ; Express refuse aussi ces routes. Règles, champs et erreurs : [`docs/API.md`](../docs/API.md).

**Ordre de déploiement** : l'API avant ce service (`get_fiche` lit `/fiches/:id/review`).

## Variables (service Railway `fiches-mcp`)

| Variable | Obligatoire | Valeur |
|---|---|---|
| `FICHES_API_URL` | oui | `https://fiches-recettes-backend-production.up.railway.app/api` (https obligatoire hors localhost) |
| `MCP_SERVER_SECRET` | oui | même valeur que sur l'API (≥ 32 caractères) |
| `MCP_ALLOWED_HOSTS` | conseillé | domaine public du service, ex. `fiches-mcp-production.up.railway.app` (en-tête `Host` vérifié) |
| `MCP_RATE_LIMIT_PER_MINUTE` | non | 60 |
| `MCP_ALLOWED_ORIGINS` | non | vide |
| `PORT` | fourni par Railway | |

## Lancer en local

```bash
npm ci --prefix mcp-server
FICHES_API_URL=http://localhost:3001/api MCP_SERVER_SECRET=<même valeur que l'API> node mcp-server/src/index.js
```

Tests (depuis la racine, Postgres local) : `npm run test:mcp`.
