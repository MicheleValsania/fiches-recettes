# API Express – riferimento

Ultimo aggiornamento: 10 dicembre 2026 · Fonte: le route in `server/*.js`.

Base: `https://fiches-recettes-backend-production.up.railway.app/api` in produzione, `http://localhost:3001/api` in locale.

## Autenticazione e ruoli

| Credenziale | Header | Ottenuta da |
|---|---|---|
| Sessione personale | `Authorization: Bearer <token>` | `POST /auth/login`, `/auth/register`, `/invites/:token/accept` |
| Servizio CookOps | `X-Service-Token: <FICHES_SERVICE_TOKEN>` | variabile Railway, condivisa con CookOps |

- Il tenant viene **solo** dalla credenziale, mai da un parametro.
- Il ruolo è riletto dal database a ogni richiesta: un membro rimosso o declassato perde l'accesso subito.
- `viewer`: solo `GET`, più `POST /account/password` e `POST /costing/preview` (che non scrivono).
- **Manager** = `owner` o `admin`. Solo `owner` assegna o gestisce il ruolo `admin`.
- Il servizio CookOps lavora nel tenant `DEFAULT_TENANT_ID`.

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

## Fiche

| Metodo | Percorso | Ruolo | Note |
|---|---|---|---|
| GET | `/fiches` | tutti | attive; `?archived=only` o `?archived=include` |
| GET | `/fiches/:id` | tutti | anche archiviate (per le sotto-ricette) |
| POST | `/fiches` | editor+ | upsert per `id` |
| DELETE | `/fiches/:id` | editor+ | registro |
| PATCH | `/fiches/:id/archive` | editor+ | `{ archived }`; risponde `usedBy`; registro |
| GET | `/fiches/:id/costing` | tutti | food cost, contratto sotto |
| POST | `/costing/preview` | tutti | stessa risposta per una bozza non salvata (max 500 righe) |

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
| GET / PUT | `/onboarding` | utente | avanzamento dei primi passi |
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

- Route nuove (costing): `{ ok: false, code, message, retryable }`, con `not_found` anche per una risorsa di un altro tenant.
- Route più vecchie: `{ ok: false, error }` o `{ error }`. Da uniformare prima dell'MCP (Specifica v1.3 §8).
