# Stato attuale di Fiches Recettes

Ultimo aggiornamento: 10 dicembre 2026  
Branch di riferimento: `main`

Questo documento è la fotografia operativa del progetto. Descrive ciò che è realmente disponibile oggi, come sono protetti i dati e quali parti restano da sviluppare. Non sostituisce il runbook tecnico o i contratti di integrazione.

## Sintesi

Fiches Recettes è un’applicazione web **multi-tenant in produzione**. Permette di creare e gestire fiches tecniche, categorie, fornitori, prodotti e food cost, con dati isolati per organizzazione.

Supporta account personali, **cambio password dall’app**, **inviti nominativi monouso** (7 giorni) con gestione ruoli in interfaccia, archivio fiches, merge duplicati, import CSV listini, sotto-ricette, rese, ingredienti « non chiffrés », export PDF/JSON e integrazione server-to-server con CookOps.

La migrazione multi-tenant ha conservato le fiches storiche del campeggio nella sua organizzazione dedicata. Le nuove registrazioni e gli inviti creano o aggiungono account isolati, senza accesso ai dati delle altre organizzazioni.

- Frontend pubblico: <https://fiches-recettes.netlify.app>
- Frontend: Netlify  
- Backend e PostgreSQL: Railway  

## Funzioni operative

- Landing con accesso, iscrizione (codice invito globale per **nuova** organizzazione) e accesso storico ChefSide (disattivato in produzione, riattivabile).
- Account personali: password con `scrypt`, sessione firmata temporanea (8 ore di default, `AUTH_TOKEN_TTL_SECONDS`).
- **Cambio password** dall’account (`POST /api/account/password`) con verifica della password attuale.
- **Password dimenticata** via e-mail (link monouso 60 min, solo hash in DB, nessuna enumerazione degli account) e **e-mail transazionali** (invito, benvenuto) tramite servizio indipendente dal provider, oggi Resend: vedi [`EMAIL.md`](EMAIL.md).
- **Membri e inviti** (owner/admin):
  - invito per email + ruolo (`admin` | `editor` | `viewer`);
  - token monouso, TTL **7 giorni**, solo hash SHA-256 in database;
  - invito **inviato per e-mail** se `EMAIL_PROVIDER` è configurato; il link è comunque mostrato **una sola volta** a chi invita (da inviare a mano se l’e-mail non parte);
  - accettazione pubblica (`GET/POST /api/invites/:token`) senza sessione previa;
  - revoca invito, cambio ruolo, rimozione membro (con regole owner-only sugli admin);
  - un account apre **una sola** organizzazione.
- Editor fiches: ingredienti, procedimento, categorie, conservazione, HACCP, sotto-ricette, rese, `notCosted`.
- Libreria con ricerca, tri, modifica, **archivio/ripristino**, export (la copia di una fiche passa da export/import JSON).
- Fiches archiviate: fuori dalla libreria e dall'export verso CookOps, ma ancora leggibili come sotto-ricette (il costo dei piatti che le usano resta calcolato).
- Anteprima A4, stampa, PDF a scala stabile, import/export JSON (copia nel tenant corrente).
- Fornitori, cataloghi prodotto, codici, unità, prezzi, storico prezzi e alert variazioni.
- Import CSV listini non distruttivo; merge/deduplica anagrafiche.
- Food cost con conversioni unità, parsing quantità robusto, margine / food cost % se prezzo vendita presente.
- Onboarding guidato, checklist persistente, assistenza trilingue.
- Integrazione CookOps tramite `FICHES_SERVICE_TOKEN` (separato dalle sessioni utente).

## Organizzazioni e dati

La produzione contiene l’organizzazione storica del campeggio e organizzazioni di prova. Conteggi e identificativi operativi non sono pubblicati nel repository. Prima di migrazioni o eliminazioni verificare il database e un backup recente.

## Modalità di accesso

### Account personale

Accesso con email e password. Il token di sessione contiene utente, tenant e ruolo; scadenza configurabile; conservazione in `sessionStorage`.

### Nuova organizzazione (portale)

Se `REGISTRATION_ENABLED=true`, il **codice d’invito globale** crea un tenant nuovo con account `owner`, membership, categorie iniziali e dati di esempio. Non dà accesso alle altre organizzazioni.

> Il codice globale serve solo a **aprire un nuovo stabilimento**. Per aggiungere persone a un tenant esistente si usano gli **inviti nominativi** (sotto).

### Inviti nominativi (tenant esistente)

- Solo **owner** e **admin**.
- Solo owner può concedere o gestire il ruolo **admin**.
- Ruoli invitabili: admin, editor, viewer (non si invita un secondo owner).
- Email già registrata → rifiuto (`account_exists`): un conto = un’organizzazione.
- Nuovo invito alla stessa email revoca quello precedente ancora valido.
- Stati: valid, used, expired, revoked, invalid.

### Accesso storico ChefSide

Password applicativa (`LEGACY_LOGIN_ENABLED`) che apre solo il tenant `DEFAULT_TENANT_*`. **Disattivato in produzione** dopo la verifica degli account personali del campeggio (owner, editor, viewer). Riattivabile con `LEGACY_LOGIN_ENABLED=true` senza toccare i dati.

## Ruoli

| Ruolo | Capacità |
|--------|---------|
| **owner** | Tutto + gestione admin e membri |
| **admin** | Come editor + impostazioni e membri (non promuove admin) |
| **editor** | Crea/modifica fiches, fornitori, prezzi |
| **viewer** | Sola lettura / stampa (API: no write) |

## Architettura e isolamento

- Frontend: React, Vite, TypeScript (pagine estratte: libreria, fornitori, scheda fornitore, prodotti, impostazioni, membri; calcolo prezzi in `useFicheCosting`).
- Backend: Node.js / Express; moduli per prices, categories, merge, members/invites, archive, ecc. **Richiede Node ≥ 22.18** (`package.json` → `engines`, Railway sceglie la versione da qui): il server importa direttamente i moduli TypeScript dell'app (`src/utils/*.ts`); con un Node più vecchio l'avvio fallisce con `ERR_UNKNOWN_FILE_EXTENSION`.
- **Una sola normalizzazione dei nomi** (Specifica MCP v1.3 §4.2): `normalizeName` di `src/utils/nameMatch.ts` (minuscole, senza accenti né punteggiatura) usata da app, API (`server/prices.js`: prezzi CookOps), script `fiches:relier`. `supplierKey` (che ignora SRL, SAS…) serve solo a segnalare i doppioni. Restano in SQL con `lower()` la propagazione dei rinomina nelle fiche e la ricerca del gemello in una fusione.
- **Food cost calcolato dall'API** con gli stessi moduli dell'anteprima (`src/utils/ficheCostReport.ts` → `costing.ts`, `catalog.ts`, `subRecipeCosts.ts`): `GET /api/fiches/:id/costing` e `POST /api/costing/preview` (bozza non salvata, permessa anche al ruolo lettura). Risposta nel contratto della Specifica MCP v1.3 §7: `known_total_ht`, `known_per_portion_ht`, `complete`, `incomplete[]` (codici `no_supplier`, `no_product`, `no_price`, `no_qty`, `ambiguous_qty`, `missing_unit`, `unknown_unit`, `unit_mismatch`, `sub_recipe` con `missing[]`), `not_costed[]`, `margin` (`food_cost_pct` nullo se incompleto, `minimum_food_cost_pct` come limite inferiore), `lines[]`. Test di parità con l'anteprima: `e2e/costing-parite.spec.ts`.
- PostgreSQL su Railway; `tenant_id` su fiches, categorie, fornitori, prodotti, inviti.
- Tenant ricavato solo da sessione firmata o service token, mai da parametro browser.
- Test di isolamento multi-tenant (CRUD + inviti cross-tenant).

## Sicurezza attuale

- Avvio in produzione rifiutato senza segreti obbligatori.
- `AUTH_DISABLED=true` solo per sviluppo esplicito.
- Password personali non in chiaro; legacy non nel bundle frontend.
- Sessioni invalidate al passo successivo se membership rimossa o utente disattivato.
- Token invito e token di reset password: solo hash in DB; rate limit su accept, cambio password, richiesta e uso del reset.
- Chiave API e-mail solo nelle variabili Railway; avvio rifiutato se la configurazione e-mail è incompleta.
- **Registro delle operazioni** (`server/audit.js`, tabella `audit_log`): membri, password, eliminazioni, archiviazioni, fusioni, rinomine che riscrivono le fiche, prezzi (manuali, CSV, sincronizzazione CookOps), parametri; anche gli script `membres:*`. Scritto nella stessa transazione dell'operazione, solo in aggiunta, letto da owner/admin in *Paramètres → Journal des opérations* (`GET /api/audit`), cancellato dopo 12 mesi. Fuori: creazione/modifica ordinaria delle fiche e gli script `fiches:*`.
- CORS a origini configurate; reset DB solo con flag + token dedicati.
- Rate limiting in memoria (adeguato a istanza singola Railway).
- Connessioni Postgres chiuse lato server (riavvio, manutenzione Railway) gestite dal pool: l'API non si ferma e riapre una connessione alla richiesta successiva (test `resilience`).

## Backup e verifiche

```powershell
npm run backup:railway
npm run db:counts
npm run test:server
npm run test:unit
npm run test:integration   # richiede TEST_DATABASE_URL
npm run test:e2e           # Playwright + DB dedicato
npm run lint
npm run build
```

Manutenzione dati (anteprima di default, scrittura solo con `-- --apply`, backup prima):

```powershell
npm run fiches:relier        # collega gli ingredienti ai prodotti del catalogo per nome
npm run fiches:sous-fiches   # sostituisce le preparazioni « Interne » con la loro fiche (sotto-ricetta)
```

Aggiunta membro via CLI (alternativa agli inviti UI), se necessario:

```powershell
npm run membres:ajouter -- --email second@exemple.fr --nom "Prénom Nom" --role editor
npm run membres:reinitialiser -- --email chef@exemple.fr
```

## Stato dei test (ordine di grandezza)

- Test server e unit su auth, password, prices, categories, quantity/costing, CSV, library, ecc.
- Integration: tenantIsolation, prices, catalogLinks, members, **memberInvites**, exampleData, categories, merge, password, relink, archive, resilience, **emails**, **audit**, **costing**.
- E2E Playwright: bibliothèque, fournisseurs, fiche fournisseur, produits, food-cost, enregistrement automatique, import CSV/JSON, non-chiffré, archives, membres, compte, paramètres, premier accès, doublons, **mot de passe oublié**, **telefono**, **parità costing**.
- CI GitHub Actions (Node 22): lint, test:server, test:unit, compilazione script (`tsconfig.scripts.json`), test:integration, build, **test:e2e** (Chromium, rapporto allegato in caso di errore).

## Limiti noti e prossimi sviluppi

**Ancora aperti (priorità pre-self-serve):**

- Revoca delle sessioni aperte dopo un reset o un cambio password (oggi restano valide fino alla scadenza, token senza stato).
- Rate limiting su store condiviso (Redis) prima di più istanze backend.
- Migrazioni DB versionate (oggi schema a avvio con `CREATE/ALTER IF NOT EXISTS`).

**Limiti noti dell'integrazione CookOps:**

- Dopo la fusione di due prodotti doppi in Fiches, i collegamenti creati in CookOps verso il prodotto eliminato vanno rifatti lato CookOps.

**Miglioramenti prodotto / engineering:**

- Code-split / riduzione bundle iniziale.
- Pannello membri già in Settings; eventuali rifiniture UX.
- Strategia object storage per foto/documenti.
- Fatturazione abbonamenti SaaS.
- MCP remoto (vedi specifica MCP v1.2) come canale opzionale BYO AI — non bloccante per il lancio.

## Documentazione collegata

- [`00_PRODUCT_SCOPE.md`](00_PRODUCT_SCOPE.md) — perimetro funzionale  
- [`01_OPERATIONS_RUNBOOK.md`](01_OPERATIONS_RUNBOOK.md) — operazioni  
- [`02_DATA_MODEL_AND_CONTRACTS.md`](02_DATA_MODEL_AND_CONTRACTS.md) — modello dati  
- [`03_ROADMAP.md`](03_ROADMAP.md) — da riallineare periodicamente a questo stato  
- [`COOKOPS_INTEGRATION_CONTRACT.md`](COOKOPS_INTEGRATION_CONTRACT.md) — integrazione CookOps  
- [`EMAIL.md`](EMAIL.md) — e-mail transazionali, variabili Railway, verifica  
- Specifica MCP v1.2 (documento operativo separato) — canale assistente IA  

## Allineamento commerciale (15 €/mese)

Pronto per **vendita assistita / early adopter** con onboarding guidato.  
Reset password via e-mail e invio degli inviti sono disponibili (con `EMAIL_PROVIDER=resend`).  
Il codice d’invito globale per *nuove* organizzazioni può restare in fase pilota; gli inviti nominativi coprono l’aggiunta di membri al tenant.
