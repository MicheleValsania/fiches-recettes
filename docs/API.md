# API Express – riferimento

Ultimo aggiornamento: 11 dicembre 2026 · Fonte: le route in `server/*.js`.

Base: `https://fiches-recettes-backend-production.up.railway.app/api` in produzione, `http://localhost:3001/api` in locale.

## Autenticazione e ruoli

| Credenziale | Header | Ottenuta da |
|---|---|---|
| Sessione personale | `Authorization: Bearer <token>` | `POST /auth/login`, `/auth/register`, `/invites/:token/accept` |
| Servizio CookOps | `X-Service-Token: <FICHES_SERVICE_TOKEN>` | variabile Railway, condivisa con CookOps |
| Credenziale MCP | `Authorization: Bearer <access_token>` | `POST /mcp/exchange`, solo per il server MCP (5 min) |

- Il tenant viene **solo** dalla credenziale, mai da un parametro.
- Il ruolo è riletto dal database a ogni richiesta: un membro rimosso o declassato perde l'accesso subito.
- `viewer`: solo `GET`, più `POST /account/password`, `/account/mcp-tokens` e i calcoli `POST /costing/preview`, `/costing/impact`, `/orders/build-list` (che non scrivono).
- **Manager** = `owner` o `admin`. Solo `owner` assegna o gestisce il ruolo `admin`.
- Il servizio CookOps lavora nel tenant `DEFAULT_TENANT_ID`.
- Un token personale `frm_…` presentato direttamente all'API è rifiutato (401): vale solo presso il server MCP.

### Credenziale MCP (Specifica MCP v1.3, §3)

- Sessione firmata con `aud = fiches-api`, `via = mcp`, scope e id del token personale; durata 5 minuti. Le sessioni dell'app hanno `aud = fiches-app` (o nessuna `aud` se emesse prima); ogni altra `aud` è rifiutata.
- A ogni richiesta: ruolo riletto **e** token personale riletto (revocato, scaduto o account rimosso → 401 subito).
- Scope effettivo = scope del token ∩ ruolo: un `viewer` ha solo `read`.
- **Lo scope prevale sul ruolo, e nessuna scrittura diretta**: solo le route qui sotto; il resto risponde 403 `forbidden` (lettura fuori elenco, o scrittura con `propose`) o `scope_missing` (scrittura o proposte con solo `read`).
  - `GET /fiches`, `/fiches/:id`, `/fiches/:id/costing`, `POST /costing/preview`
  - `GET /suppliers`, `/suppliers/:id/products`, `/suppliers/:id/products/:productId/price-history`, `/price-changes`
  - `GET /categories`, `/sites`, `/fiches/:id/review`
  - `GET /products`, `/products/:id/price-history`, `POST /costing/impact`, `POST /orders/build-list` (calcoli senza scrittura)
  - Con `propose`: `POST /proposals`, `GET /proposals`, `GET /proposals/:id` (solo le proprie). **Approvare, rifiutare e validare non sono mai aperti all'MCP.**
- Esclusi: membri, registro, impostazioni, account, gestione dei token, route CookOps.
- **Nessun inoltro di token** (Specifica §3): Express accetta solo la propria credenziale firmata. Un token `frm_`, un token OAuth o qualsiasi token non firmato dall'API è rifiutato; il server MCP deve sempre passare da `/mcp/exchange`.
- **OAuth (percorso B, non implementato)**: il server MCP validerà l'access token OAuth (audience = risorsa MCP) e lo scambierà con la stessa credenziale interna. Cambierà solo la prova presentata a `/mcp/exchange` (una concessione OAuth al posto di un `frm_`, legata come oggi a utente + tenant + scope); la credenziale, l'elenco delle route e i controlli di Express restano identici.
- Corpo illeggibile (JSON non valido, troppo grande): 400 `invalid_body` / 413 `payload_too_large`, mai registrato nei log.

## Pubbliche (senza sessione)

| Metodo | Percorso | Note |
|---|---|---|
| GET | `/health` | stato API + database |
| GET | `/auth/status` | `authRequired`, `registrationEnabled`, `legacyLoginEnabled`, `passwordResetEnabled`, sessione corrente |
| POST | `/auth/login` | e-mail + password (o password storica se `LEGACY_LOGIN_ENABLED`); limite di tentativi |
| POST | `/auth/register` | nuova organizzazione con `REGISTRATION_INVITE_CODE`; e-mail di benvenuto |
| POST | `/auth/password/forgot` | risposta sempre identica; 503 `email_unavailable` senza provider |
| POST | `/auth/password/reset` | `{ token, password }`; link monouso 60 min |
| GET | `/invites/:token` | stato dell'invito nominativo |
| POST | `/invites/:token/accept` | crea l'account e apre la sessione |
| POST | `/mcp/exchange` | solo server MCP: header `X-MCP-Server-Secret` + `{ token: "frm_…" }` → `{ access_token, token_type, expires_in: 300, expires_at, scopes, role }`. 404 senza `MCP_SERVER_SECRET`; 401 `unauthorized` / `token_revoked` / `token_expired`; 5 errori di secret per IP in 15 min → 429 `rate_limited` |

## Fiche

| Metodo | Percorso | Ruolo | Note |
|---|---|---|---|
| GET | `/fiches` | tutti | attive; `?archived=only` o `?archived=include` |
| GET | `/fiches/:id` | tutti | anche archiviate (per le sotto-ricette) |
| GET | `/fiches/:id/review` | tutti | `{ review_status, issues }`: stato di validazione e ciò che manca |
| POST | `/fiches` | editor+ | upsert per `id`; risponde `{ revision }`; se il corpo contiene una `revision` diversa da quella salvata → 409 `conflict`; senza `revision` nessun controllo; `foodSafety` riletto campo per campo; `validation` inviata dal client ignorata |
| POST | `/fiches/:id/validate` | owner, admin | `{ fingerprint }` (`safetyFingerprint`, `src/utils/foodSafety.ts`) → `{ validation }`; 409 `conflict` se il contenuto salvato è diverso, 400 `validation_error` con `details.issues`; mai via MCP; registro |
| DELETE | `/fiches/:id` | editor+ | registro |
| PATCH | `/fiches/:id/archive` | editor+ | `{ archived }`; risponde `usedBy`; registro |
| GET | `/fiches/:id/costing` | tutti | food cost, contratto sotto |
| POST | `/costing/preview` | tutti | stessa risposta per una bozza non salvata (max 500 righe) |

## Proposte (IA → persona)

| Metodo | Percorso | Ruolo | Note |
|---|---|---|---|
| POST | `/proposals` | editor+, MCP con `propose` | `{ fiche_id, reason, changes }` → 201 con stato, prima/dopo, scadenza, `issues_after`, `approval_url`; non scrive nella fiche |
| GET | `/proposals` | manager: tutte; editor e MCP: le proprie | solo in attesa (`pending` o `stale`) |
| GET | `/proposals/:id` | come sopra | anche decise |
| POST | `/proposals/:id/approve` | manager: tutte; editor: le proprie; **mai MCP** | `{ validate?, fingerprint? }`: `validate: true` solo manager, fiche completa, con `result.fingerprint` letto prima (409 `review_changed` se il contenuto è cambiato); registro |
| POST | `/proposals/:id/reject` | come sopra; **mai MCP** | registro |

- `changes`: `title`, `portions`, `ingredients`, `steps`, `allergens`, `foodSafety`, `equipment`, `notes`. Ogni campo è inviato intero e sostituisce quello attuale. Altri campi (prezzi, fornitori, `validation`…) → 400 `validation_error` con `details.problems[]`.
- `ingredients`: `{ from, name?, qty?, note? }` riprende la riga `from` (posizione da 0) con prodotto, fornitore e prezzo; senza `from` è una riga nuova; una riga non ripresa viene tolta.
- Stati: `pending`, `applied`, `rejected`, `stale` (un campo toccato è cambiato nel frattempo), `superseded` (sostituita da una più recente della stessa persona), `expired` (7 giorni). Un prezzo aggiornato non rende la proposta superata.
- Errori di decisione: 409 `stale`, `proposal_expired`, `conflict` (già decisa). Massimo 100 in attesa per persona; cancellate dopo 90 giorni.

## Fornitori, prodotti, prezzi

| Metodo | Percorso | Ruolo | Note |
|---|---|---|---|
| GET / POST | `/suppliers` | tutti / editor+ | POST idempotente sul nome |
| PUT / DELETE | `/suppliers/:id` | editor+ | rinomina (propagata alle fiche) / eliminazione; registro |
| GET / POST | `/suppliers/:id/products` | tutti / editor+ | `priceSource: "csv"` per gli import |
| PUT / DELETE | `/suppliers/:id/products/:productId` | editor+ | prezzo → storico + registro |
| PUT | `/suppliers/:id/products/:productId/name` | editor+ | rinomina propagata alle fiche; registro |
| GET | `/suppliers/:id/products/:productId/price-history` | tutti | |
| POST | `/suppliers/:supplierId/merge` | manager | `{ into }`; registro |
| POST | `/suppliers/:supplierId/products/:productId/merge` | manager | `{ into }`; registro |
| GET | `/products` | tutti | tutti i prodotti con nome del fornitore; `?supplier_id=`, `?query=` (normalizzazione unica) |
| GET | `/products/:id/price-history` | tutti | ultime 100 variazioni; prodotto di un altro tenant o inesistente → 404 `not_found` |
| POST | `/costing/impact` | tutti (anche viewer, MCP) | `{ product_id, new_unit_price, unit? }` → fiche attive toccate (direttamente o via sotto-ricetta, stessa risoluzione del food cost), `before` / `after` (costo per porzione, completo, food cost %) e `delta_per_portion_ht`. Nessuna scrittura |
| POST | `/orders/build-list` | tutti (anche viewer, MCP) | `{ lines: [{ fiche_id, portions }] (1-100), expand_sub_recipes? }` → `lines[]` per prodotto (`qty_net`, `qty_gross`, unità del prodotto, `fiches[]` con la quota di ogni fiche del piano: `id`, `title`, `qty_net`, `qty_gross`), `preparations[]`, `unresolved[]` con `reason`, la fiche del piano da cui viene (`root_fiche_id`, `root_fiche_title`) e, se la quantità è leggibile, `qty_needed` / `qty_needed_gross` / `unit_needed` nell'unità scritta sulla fiche. Senza arrotondamento ai colli. Nessuna scrittura (`src/utils/orderList.ts`) |
| GET | `/price-changes` | tutti | `?pending=false`, `?limit=` (max 500) |
| POST | `/price-changes/:changeId/acknowledge` | editor+ | registro |

## Servizio CookOps (solo `X-Service-Token`)

| Metodo | Percorso | Note |
|---|---|---|
| GET | `/integration/catalog` | fornitori e prodotti del tenant di servizio |
| POST | `/integration/supplier-prices` | prezzi da fatture, max 500 per chiamata; registro |
| POST | `/integration/supplier-product-codes` | scrive i codici fornitore mancanti; registro |

Regole e stati: [`COOKOPS_INTEGRATION_CONTRACT.md`](COOKOPS_INTEGRATION_CONTRACT.md).

## Stabilimento, membri, registro

| Metodo | Percorso | Ruolo | Note |
|---|---|---|---|
| GET / PATCH | `/settings` | tutti / manager | nome dello stabilimento, `canManage` |
| GET | `/category-templates` | tutti | `?lang=fr|it|en` |
| POST | `/categories/setup` | manager | primo impianto delle categorie |
| GET / POST | `/categories` | tutti / manager | |
| PATCH / DELETE | `/categories/:id` | manager | DELETE con `?moveTo=<id>|none` se usata; registro |
| GET / POST | `/sites` | tutti / manager | punti vendita |
| PATCH / DELETE | `/sites/:id` | manager | DELETE solo se vuoto; registro |
| GET | `/members` | manager | membri + inviti in corso |
| POST | `/members/invites` | manager | `{ email, role, lang }`; invia l'e-mail se configurata |
| DELETE | `/members/invites/:id` | manager | annulla; registro |
| PATCH / DELETE | `/members/:userId` | manager | ruolo / rimozione (cancella l'account); registro |
| GET | `/audit` | manager | registro, `?before=<id>&limit=` (50, max 200) |
| POST | `/account/password` | utente | password attuale + nuova; registro |
| GET | `/account/mcp-tokens` | utente (anche viewer) | propri token attivi o scaduti (mai il segreto, solo `frm_xxxxxx…`), `allowedScopes`, `allowedDays` |
| POST | `/account/mcp-tokens` | utente (anche viewer) | `{ name, scopes: ["read"] o ["read","propose"], expiresInDays: 30/90/180/365 }` (default 90); token restituito **una volta**; max 10 attivi; viewer solo `read`; registro |
| DELETE | `/account/mcp-tokens/:id` | utente | revoca immediata del proprio token; registro |
| GET / PUT | `/onboarding` | utente | avanzamento dei primi passi (tappe ammesse: `onboardingStepIds` in `server/index.js`) |
| POST | `/reset` | – | registrata solo con `ALLOW_DB_RESET=true` + header `X-Reset-Token` |

## Contratto del food cost (`/fiches/:id/costing`, `/costing/preview`)

Calcolato con gli stessi moduli dell'anteprima (`src/utils/ficheCostReport.ts`). Specifica MCP v1.3 §7.

```json
{
  "ok": true,
  "fiche": { "id": "…", "title": "…", "portions": 4 },
  "food_cost": {
    "currency": "EUR",
    "known_total_ht": 12.4,
    "known_per_portion_ht": 3.1,
    "complete": false,
    "calculated_lines": 5,
    "ingredient_lines": 6,
    "unit_cost": { "unit_price_ht": 2.5, "unit": "l" },
    "incomplete": [{ "name": "Tuorlo", "reason": "no_price" }],
    "not_costed": [{ "name": "Eau" }]
  },
  "selling": { "selling_price_ttc": 18, "vat_rate_pct": 10, "selling_price_ht": 16.36 },
  "margin": { "food_cost_pct": null, "minimum_food_cost_pct": 19.1, "gross_margin_ht": null, "multiplier": null },
  "lines": [{ "name": "…", "qty": "200 g", "supplier": "…", "sub_fiche_id": null, "not_costed": false,
              "unit_price_ht": 10, "unit": "kg", "cost_ht": 2, "issue": null }]
}
```

- `complete: false` → `food_cost_pct`, `gross_margin_ht`, `multiplier` sono `null`; `minimum_food_cost_pct` è solo un limite inferiore.
- `incomplete[].reason`: `no_supplier`, `no_product`, `no_price`, `no_qty`, `ambiguous_qty`, `missing_unit`, `unknown_unit`, `unit_mismatch`, `sub_recipe` (con `missing[]`: le righe senza prezzo della sotto-ricetta).
- Una sotto-ricetta con costo solo parziale rende la fiche `complete: false`, anche se la riga ha un costo; l'anteprima dell'app applica la stessa regola (« Coût partiel »).
- `not_costed[]`: righe escluse di proposito (acqua, sale…), costo 0, non rendono il costo incompleto.
- `unit_cost`: costo di un'unità della resa (`batchYieldQty`/`batchYieldUnit`), per l'uso come sotto-ricetta.

## Errori

Forma unica (Specifica MCP v1.3, §8), prodotta da `sendError` in `server/http.js`:

```json
{ "ok": false, "code": "not_found", "message": "Fiche not found.", "retryable": false, "details": {}, "hint": "", "retry_after": 5 }
```

`details`, `hint` e `retry_after` (con header `Retry-After`) solo se presenti. `code` è stabile; `message` è per una persona o un'IA.

**Dove vale**: tutto ciò che il server MCP può incontrare.
- Controllo d'accesso: 401 `unauthorized`, 403 `read_only`, `forbidden`, `scope_missing`.
- Tutte le route leggibili con la credenziale MCP (elenco sopra) e `/mcp/exchange`, `/account/mcp-tokens`.
- Route `/api` inesistente: 404 `not_found` (JSON, non la pagina di Express).
- Corpo illeggibile: 400 `validation_error` (`details.reason = invalid_body`) o 413 (`payload_too_large`), mai registrato nei log.
- Errore imprevisto: 500 `internal_error`; base dati momentaneamente irraggiungibile: 503 `upstream_unavailable`, `retryable: true`, `Retry-After: 5`.

Regole:
- Risorsa di un altro tenant: `not_found`, mai `forbidden`.
- Le **liste** di un fornitore o di un prodotto sconosciuti (`/suppliers/:id/products`, `…/price-history`) rispondono `[]`, come per un altro tenant: nessuna esistenza rivelata, e l'app (indice prezzi delle fiche con fornitori eliminati) continua a funzionare.
- `GET /fiches?archived=` accetta solo `exclude` (default), `only`, `include`; altro → 400 `validation_error`.

**Route non ancora uniformi** (scritture dell'app, irraggiungibili dall'MCP): `{ ok: false, error }` o `{ error }`, lette dall'app con `error`. Da convertire quando servono alla v1 (proposte) o insieme al frontend.
