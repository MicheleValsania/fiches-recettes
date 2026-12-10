# Modello dei dati

Ultimo aggiornamento: 10 dicembre 2026 · Fonti: `src/types/fiche.ts`, `ensure*Schema` in `server/*.js`, `src/utils/exportV11.ts`.

## 1. Tabelle PostgreSQL

Tutte le tabelle di dati hanno `tenant_id`; il server filtra ogni lettura e scrittura per tenant.

| Tabella | Contenuto | Definita in |
|---|---|---|
| `tenants` | stabilimenti (nome, slug, categorie impostate) | `index.js` |
| `app_users` | account (e-mail unica, nome, hash `scrypt`, attivo) | `index.js` |
| `tenant_memberships` | utente ↔ stabilimento, ruolo | `index.js` |
| `user_onboarding_progress` | primi passi per utente e tenant | `index.js` |
| `fiches` | fiche: `title`, `data` (JSON `FicheTechnique`), `archived_at` | `index.js` |
| `categories`, `sites` | categorie e punti vendita | `categories.js` |
| `suppliers`, `supplier_products` | fornitori; prodotti con codice, prezzo d'origine, prezzo operativo `unit_price`/`unit` | `index.js` |
| `supplier_product_price_history` | ogni variazione di prezzo: prima/dopo, fonte (`manual`, `csv`, `cookops`), segnalazione, presa visione | `prices.js` |
| `member_invites` | inviti nominativi (hash del token, ruolo, scadenza, uso, revoca) | `memberInvites.js` |
| `password_resets` | link di nuova password (hash, scadenza 60 min, uso) | `passwordReset.js` |
| `audit_log` | registro delle operazioni sensibili (autore, azione, oggetto, dettagli), 12 mesi | `audit.js` |

Nessuna migrazione versionata: ogni tabella è creata o completata all'avvio (`IF NOT EXISTS`).

## 2. La fiche (`FicheTechnique`)

Salvata intera nel campo `fiches.data`.

| Campo | Significato |
|---|---|
| `id`, `title`, `createdAt`, `updatedAt` | identità |
| `category`, `categoryId` | categoria (nome conservato per anteprima ed export; id per Paramètres) |
| `portions` | numero di porzioni |
| `batchYieldQty`, `batchYieldUnit` | quantità prodotta (es. 5 l di fondo); serve quando la fiche è una sotto-ricetta |
| `sellingPriceTtc`, `vatRatePct` | prezzo a porzione IVA inclusa; IVA (default 10) |
| `ingredients[]` | righe, sotto |
| `steps[]`, `equipment[]`, `allergens[]`, `notes` | procedimento, attrezzatura, allergeni (a mano), note |
| `haccpProfiles[]`, `storageProfiles[]`, `labelHints` | § 4 |

### Riga ingrediente (`IngredientLine`)

| Campo | Significato |
|---|---|
| `name`, `displayName` | nome del prodotto / nome mostrato |
| `qty` | quantità **netta** in testo libero (« 200 g », « 1/2 kg », « 2 x 250 g »); letta da `parseQuantity` |
| `note` | nota libera |
| `supplier`, `supplierId`, `supplierProductId`, `supplierCode` | collegamento al catalogo |
| `unitPrice`, `unitPriceUnit` | prezzo scritto nella riga, usato solo se il catalogo non dà un prezzo |
| `subFicheId` | la riga è un'altra fiche (sotto-ricetta) |
| `yieldPct` | resa utile dopo pulizia; costo = prezzo × `qty` ÷ (`yieldPct` / 100) |
| `notCosted` | esclusa di proposito dal costo (acqua, sale): vale 0 e non rende il costo incompleto |

## 3. Regole di calcolo

Un solo codice per app e API: `src/utils/costing.ts`, `catalog.ts`, `subRecipeCosts.ts`, `ficheCostReport.ts`.

1. **Prezzo di una riga**: il prodotto collegato (`supplierProductId`), altrimenti fornitore (id, o nome) + nome del prodotto, confrontati con `normalizeName` (minuscole, senza accenti né punteggiatura). Una sotto-ricetta usa il proprio costo unitario.
2. **Unità**: conversioni dentro la stessa famiglia (kg/g, l/cl/ml, pc). Famiglie diverse → `unit_mismatch`, nessun costo.
3. **Sotto-ricetta**: costo totale ÷ `batchYieldQty` (nell'unità della resa) o ÷ porzioni (`pc`). Cicli e più di 5 livelli sono segnalati, mai seguiti.
4. **Fiche completa**: tutte le righe hanno un costo (o sono `notCosted`). Con un costo incompleto l'API non dà percentuali definitive.
5. **Margine**: prezzo HT = TTC ÷ (1 + IVA/100); food cost % = costo porzione ÷ prezzo HT; coefficiente = prezzo HT ÷ costo porzione.

Contratto della risposta: [`API.md`](API.md) § Contratto del food cost.

## 4. HACCP, conservazione, etichette

Decisione del 26 febbraio 2026, ancora valida:

- **`storageProfiles`** è la fonte di verità per conservazione e DLC/DDM: `mode`, `tempMinC`/`tempMaxC`, `shelfLifeValue`/`shelfLifeUnit`, `dlcType`, `startPoint`; avanzati `allowedTransformations`, `source`.
- **`haccpProfiles`** descrive il controllo di processo: `process`, `packaging`, `coreTempC`, `holdTimeMin`, `notes`. I campi di durata ripetuti qui sono ammessi ma non vanno usati per le etichette.
- **`labelHints`** dà solo indicazioni di presentazione: `labelType`, `displayName`, `legalName`, `allergenDisplayMode`/`allergenManualText`, `defaultStorageProfileId` (deve esistere in `storageProfiles`), lotti, intervallo di temperatura, `qrTarget`, `templateHint`.

Nell'editor i campi non essenziali stanno sotto « Afficher avancé ».

## 5. Export JSON v1.1

Busta: `export_version`, `exported_at`, `source_app`, `fiches[]`, `warnings[]`. Campi in snake_case, avvisi su numeri e date non leggibili e sul profilo di conservazione predefinito. Aggiunte compatibili: `ingredients[].sub_fiche_id`, `yield_pct`, `not_costed`; `batch_yield {value, unit}`, `selling_price {ttc, vat_rate_pct}`. Le fiche archiviate sono escluse dall'export verso CookOps.

Fonte: `src/utils/exportV11.ts`. Uso da parte di CookOps: [`COOKOPS_INTEGRATION_CONTRACT.md`](COOKOPS_INTEGRATION_CONTRACT.md).
