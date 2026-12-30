# Stato attuale di Fiches Recettes

Ultimo aggiornamento: 26 dicembre 2026 · Branch: `main`

Fotografia di ciò che è in produzione oggi. Si aggiorna **con ogni PR** che cambia una funzione, un limite o un requisito. Come si opera: [`01_OPERATIONS_RUNBOOK.md`](01_OPERATIONS_RUNBOOK.md). Endpoint: [`API.md`](API.md).

## Sintesi

Applicazione web **multi-tenant in produzione** per fiches tecniche, fornitori, prezzi e food cost, con dati isolati per stabilimento. In uso quotidiano nella ristorazione del camping Les Tournels; **pilota** in apertura a 5 ristoratori (15 €/mese).

- Frontend: <https://fiches.chefside.fr> (Netlify)
- API e PostgreSQL: Railway, EU West
- E-mail: Resend (`mail.chefside.fr`)
- Server MCP 0.3.0 (`mcp-server/`, 7 tool di lettura; 3 di proposta con token « Lecture + propositions »): servizio Railway `fiches-mcp`, collegato a claude.ai per l'uso in cucina (runbook § 2)

## Funzioni

**Fiche**
- Editor: ingredienti, procedimento, categorie, attrezzatura, allergeni (i 14 obbligatori, da spuntare), note.
- **Igiene e conservazione**: servizio immediato o anticipato, controlli per fase (valore, verifica, azione), durata con origine; validazione da owner/admin, che decade se cambiano ingredienti, fasi, allergeni o controlli. Riferimenti proposti dal GBPH Restaurateur 2015, modificabili. I vecchi blocchi (`haccpProfiles`, `storageProfiles`, `labelHints`) restano in base, non più mostrati né esportati.
- Sotto-ricette (`subFicheId`, resa `batchYieldQty/Unit`, cicli e profondità > 5 segnalati), rese per ingrediente (`yieldPct`), righe « non chiffré » (`notCosted`).
- Food cost per riga, totale e porzione, con il motivo di ogni riga senza costo; prezzo di vendita TTC, IVA, food cost %, margine, coefficiente.
- Lo stesso calcolo è esposto dall'API (`GET /api/fiches/:id/costing`, `POST /api/costing/preview`), con test di parità con l'anteprima.
- Impatto di un nuovo prezzo sulle fiche (anche via sotto-ricetta) e lista d'acquisto da un piano di produzione: calcolati dall'API (`POST /api/costing/impact`, `POST /api/orders/build-list`), oggi usati dal server MCP.
- Libreria con ricerca, ordinamento, archivio e ripristino (le archiviate restano leggibili come sotto-ricette).
- Anteprima A4, stampa, PDF di solo testo, impaginato dall'app e uguale su ogni apparecchio (`src/utils/sheetLayout.ts`, `sheetPdf.ts`; il contenuto viene dall'anteprima), export ZIP, import/export JSON v1.1 (l'import crea sempre una copia nel tenant corrente).
- Bozza locale per account, salvataggio automatico al cambio di schermata.

**Fornitori e prezzi**
- Fornitori, prodotti, codici, prezzo d'origine e prezzo operativo; ricerca; elenco Prodotti.
- Import CSV non distruttivo, con modello scaricabile; doppioni segnalati e fusione di fornitori o prodotti.
- Storico prezzi (manuale, CSV, CookOps) e avviso sulle variazioni oltre `PRICE_CHANGE_ALERT_PCT`.
- Prezzi reali dalle fatture validate in CookOps (`/api/integration/*`).

**Account e stabilimento**
- Account personali (`scrypt`), sessione firmata di 8 h in `sessionStorage`; cambio password; **password dimenticata via e-mail**.
- Nuovo stabilimento dal portale con il codice d'invito globale; persone aggiunte con **inviti nominativi monouso (7 giorni) inviati per e-mail**. Un account = uno stabilimento.
- Ruoli `owner`, `admin`, `editor`, `viewer` (tabella sotto).
- Paramètres: nome, punti vendita e categorie, membri, **registro delle operazioni**, **Connecter votre IA** (token personali per il futuro server MCP).
- Primi passi in 9 tappe e 5 percorsi guidati per compito (`src/utils/guidedPaths.ts`; un test verifica che i pulsanti citati esistano), guida d'uso (`/guide/`, anche in Markdown per un'IA), pagine legali.
- Uso da telefono: intestazione, editor e anteprima nella larghezza dello schermo.

## Ruoli

| Ruolo | Può |
|---|---|
| owner | tutto, compresa la gestione degli admin |
| admin | come editor + Paramètres, membri, fusioni, registro (non nomina admin) |
| editor | crea e modifica fiche, fornitori, prezzi |
| viewer | consulta e stampa; l'API rifiuta ogni scrittura |

## Sicurezza

- Avvio rifiutato senza i segreti obbligatori o con configurazione e-mail incompleta.
- Tenant ricavato solo dalla sessione firmata o dal token di servizio; test d'isolamento tra stabilimenti.
- Ruolo riletto a ogni richiesta: rimozione o declassamento immediati.
- Inviti e link di nuova password: solo l'hash in base, monouso; limiti di tentativi su login, inviti, password.
- **Registro delle operazioni** (`audit_log`): membri, password, eliminazioni, archiviazioni, fusioni, rinomine, prezzi (manuali, CSV, CookOps), parametri, script `membres:*`. Scritto nella transazione dell'operazione, non modificabile, letto da owner/admin, cancellato dopo 12 mesi.
- **Token personali MCP** (`frm_…`): mostrati una volta, solo hash in base, scope `read` / `read + propose`, scadenza 30–365 giorni (default 90), max 10 attivi per persona, revoca; creazione e revoca nel registro. Validi solo tramite `POST /api/mcp/exchange` (secret `MCP_SERVER_SECRET`, vuoto = spento), che rilascia una credenziale di 5 minuti (`aud = fiches-api`, `via = mcp`). La credenziale legge solo un elenco chiuso di route e, con `propose`, crea proposte; nessuna scrittura diretta; token e ruolo riletti a ogni richiesta. Dettaglio: [`API.md`](API.md).
- **Proposte** (`proposals`): modifiche di una fiche preparate da un'IA, applicate solo dal clic di una persona nell'app (pannello « Propositions »); valide 7 giorni; prezzi, collegamenti, eliminazioni e validazione esclusi; decisioni nel registro con canale e nome del token.
- **Conflitti di salvataggio**: `fiches.revision`; se la fiche è cambiata altrove, la persona sceglie quale versione tenere. Gli aggiornamenti automatici di prezzi e nomi non cambiano la revisione.
- Accesso storico con password condivisa **disattivato** (`LEGACY_LOGIN_ENABLED=false`).
- Connessioni Postgres chiuse lato server gestite senza fermare l'API.

## Requisiti tecnici da ricordare

- **Node ≥ 22.18**: l'API importa direttamente `src/utils/*.ts` (calcolo dei costi, normalizzazione dei nomi).
- **Una sola normalizzazione dei nomi**: `normalizeName` di `src/utils/nameMatch.ts` (senza accenti né punteggiatura) per app, API e `fiches:relier`; `supplierKey` solo per segnalare i doppioni.
- Schema creato all'avvio (`IF NOT EXISTS`), senza migrazioni versionate.

## Limiti noti

**Prima di aprire a più clienti**
- Sessioni già aperte valide fino a 8 h dopo un cambio o recupero password (token senza stato), e token personali MCP non revocati: debito di sicurezza in [`03_ROADMAP.md`](03_ROADMAP.md).
- Errori nel formato unico (§8) su accesso, letture MCP, route inesistenti, corpo illeggibile ed errori del server; le route di scrittura dell'app restano `{ error }` (irraggiungibili dall'MCP).
- Rate limiting in memoria: va spostato su uno store condiviso prima di più istanze dell'API.
- Migrazioni versionate.

**Prodotto**
- Una modifica in una sotto-ricetta non fa decadere la validazione dei piatti che la usano. Un allergene mancante è segnalato aprendo il piatto (`src/utils/subRecipeAllergens.ts`), non in biblioteca, nel PDF o via API.
- Allergeni non dedotti dai prodotti; nessuna conversione peso ↔ volume (densità).
- Nessuna gestione di stock, ordini o vendite (fuori perimetro: [`00_PRODUCT_SCOPE.md`](00_PRODUCT_SCOPE.md)).

**CookOps**
- Dopo la fusione di due prodotti doppi in Fiches, i collegamenti fatti in CookOps verso il prodotto eliminato vanno rifatti lato CookOps.

**Dati di produzione (dicembre 2026)**
- 64 righe di fiche da sistemare a mano (elenco nel PDF *Fiches da sistemare*, fuori dal repository).

## Test

Unitari (calcolo costi, quantità, CSV, nomi, libreria, registro), server, integrazione su base temporanea (isolamento, prezzi, CookOps, membri, inviti, e-mail, registro, costing, token MCP e scope, fusioni, archivio, resilienza…) server MCP (client MCP ufficiale → server MCP → API reale) ed end-to-end nel browser (21 scenari, anche telefono, parità costing e connessione IA). Tutto in CI a ogni push. Dettaglio: runbook § 7.

## Prossimo

Roadmap in [`03_ROADMAP.md`](03_ROADMAP.md): MCP secondo la Specifica v1.3, adesso: uso del server MCP v0 in cucina; in parallelo il debito di sicurezza (sessioni e token al cambio/recupero password).
