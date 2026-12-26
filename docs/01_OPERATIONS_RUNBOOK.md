# Runbook operativo

Ultimo aggiornamento: 10 dicembre 2026

Come si fa girare, si configura, si salva e si ripara Fiches Recettes. Lo stato funzionale è in [`CURRENT_STATUS.md`](CURRENT_STATUS.md).

## 1. Architettura in produzione

| Parte | Dove | Note |
|---|---|---|
| Frontend | Netlify, <https://fiches.chefside.fr> | `netlify.toml`: `npm run build` → `dist/`; variabile `VITE_API_BASE` |
| API | Railway, servizio backend (EU West) | `node server/index.js`; **Node ≥ 22.18** (`package.json` → `engines`) |
| Database | Railway PostgreSQL (EU West) | schema creato/aggiornato all'avvio dell'API |
| E-mail | Resend, dominio `mail.chefside.fr` (Irlanda) | [`EMAIL.md`](EMAIL.md) |
| CookOps | servizio separato | token `FICHES_SERVICE_TOKEN` condiviso |
| Server MCP (v0, uso interno) | Railway, servizio `fiches-mcp` (EU West), stesso repository | [`mcp-server/README.md`](../mcp-server/README.md); `MCP_SERVER_SECRET` condiviso con l'API |

L'API importa direttamente i moduli TypeScript dell'app (`src/utils/*.ts`, calcolo dei costi e normalizzazione dei nomi): con Node < 22.18 l'avvio fallisce con `ERR_UNKNOWN_FILE_EXTENSION`.

Lo schema non ha migrazioni versionate: ogni modulo crea le sue tabelle con `CREATE TABLE / ALTER TABLE … IF NOT EXISTS` all'avvio, in una transazione.

## 2. Variabili d'ambiente (servizio API su Railway)

| Variabile | Obbligatoria | Valore in produzione / note |
|---|---|---|
| `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` | sì | fornite da Railway |
| `AUTH_TOKEN_SECRET` | sì | segreto casuale; cambiarlo chiude tutte le sessioni |
| `AUTH_TOKEN_TTL_SECONDS` | no | 28800 (8 h) |
| `FICHES_SERVICE_TOKEN` | sì | uguale a `FICHES_API_SERVICE_TOKEN` di CookOps |
| `MCP_SERVER_SECRET` | no | segreto del server MCP per `POST /api/mcp/exchange` (≥ 32 caratteri, diverso da `FICHES_SERVICE_TOKEN` e `AUTH_TOKEN_SECRET`); vuoto = connessioni IA disattivate. Stesso valore nel servizio MCP quando esisterà |
| `MCP_SERVER_SECRET_PREVIOUS` | no | solo durante una rotazione: il secret precedente, accettato in aggiunta (stessi vincoli) |
| `CORS_ALLOWED_ORIGINS` | sì | `https://fiches.chefside.fr` (più eventuali anteprime) |
| `DEFAULT_TENANT_ID`, `DEFAULT_TENANT_SLUG`, `DEFAULT_TENANT_NAME` | sì | tenant storico del campeggio; **non cambiare** |
| `LEGACY_LOGIN_ENABLED` | no | `false` (accesso storico disattivato) |
| `APP_PASSWORD` | se legacy attivo | password storica condivisa |
| `REGISTRATION_ENABLED`, `REGISTRATION_INVITE_CODE` | no | iscrizione di nuove organizzazioni con codice |
| `EMAIL_PROVIDER` | no | `resend` (default `none`: nessun invio) |
| `RESEND_API_KEY` | se `resend` | chiave con solo permesso di invio su `mail.chefside.fr` |
| `EMAIL_FROM` | se e-mail | `Fiches-recettes <noreply@mail.chefside.fr>` |
| `EMAIL_REPLY_TO` | no | |
| `APP_PUBLIC_URL` | se e-mail | `https://fiches.chefside.fr` (link nelle e-mail) |
| `PRICE_CHANGE_ALERT_PCT` | no | 15: variazione CookOps oltre la quale il prezzo è segnalato |
| `ALLOW_DB_RESET`, `DB_RESET_TOKEN` | no | solo per test, mai in produzione |
| `AUTH_DISABLED` | no | solo sviluppo locale |

**Rotazione di `MCP_SERVER_SECRET`** (senza interruzione; anche subito in caso di sospetta fuga):
1. Generare un nuovo valore (≥ 32 caratteri casuali, es. `openssl rand -base64 48`).
2. API: `MCP_SERVER_SECRET_PREVIOUS` = valore attuale, `MCP_SERVER_SECRET` = nuovo valore; deploy. L'API accetta entrambi.
3. Servizio MCP: nuovo valore; deploy.
4. API: rimuovere `MCP_SERVER_SECRET_PREVIOUS`; deploy. Il vecchio valore non vale più.
In caso di fuga, i passi 2-4 si fanno di seguito. Il secret non dà accesso ai dati da solo (serve anche un token personale `frm_`), ma permette di provarne. I token personali non cambiano. Per invalidare anche le credenziali interne già emesse (5 min) basta attendere 5 minuti; cambiare `AUTH_TOKEN_SECRET` chiude invece tutte le sessioni dell'app.

L'API **rifiuta di partire** se manca un segreto obbligatorio o se la configurazione e-mail è incompleta, con un messaggio che nomina la variabile. Modelli: `.env.example` (locale), `.env.railway.example` (comandi dal PC verso Railway).

### Servizio `fiches-mcp` (server MCP v0)

Da creare solo quando si vuole usarlo in cucina. Finché non esiste, l'API resta senza `MCP_SERVER_SECRET` e l'exchange è spento.

1. Generare il secret: `openssl rand -base64 48` (o un generatore di password, ≥ 32 caratteri).
2. Servizio **API**: aggiungere `MCP_SERVER_SECRET`; deploy.
3. Railway → *New service* → *GitHub repo* `fiches-recettes`, regione EU West. *Root directory*: vuota (radice del repository: il server importa `src/utils/nameMatch.ts`).
4. *Settings*: config file `mcp-server/railway.json` se proposto; altrimenti a mano: build `npm ci --prefix mcp-server`, start `node mcp-server/src/index.js`, healthcheck `/health`, watch paths `mcp-server/**`, `src/utils/nameMatch.ts`, `src/utils/foodSafety.ts` e `src/utils/allergens.ts`. Dalla 0.3.0 pubblicare prima l'API, poi questo servizio. Per le proposte serve un token « Lecture + propositions »: creare il nuovo, aggiornare il connettore, revocare il vecchio.
5. *Variables*: `FICHES_API_URL` = URL dell'API con `/api`, `MCP_SERVER_SECRET` = stesso valore del passo 2. *Networking* → *Generate domain*, poi `MCP_ALLOWED_HOSTS` = quel dominio.
6. Verifica: `GET https://<dominio>/health` → `{ "ok": true }`; poi nel client IA (es. Claude, connettore personalizzato) l'URL `https://<dominio>/mcp` con l'header `Authorization: Bearer frm_…` di un token creato in Paramètres.

Rotazione del secret: § 2 (stesso valore sui due servizi; `MCP_SERVER_SECRET_PREVIOUS` solo sull'API).

## 3. Dopo ogni deploy

1. Railway → *Deploy Logs*: nessun errore all'avvio, `Node.js v22.x`.
2. `GET /api/health` → `{ "ok": true }`; `GET /api/auth/status` → `passwordResetEnabled: true`.
3. Login con un account di prova; apertura di una fiche con food cost.
4. Se il deploy tocca e-mail, prezzi o membri: la verifica specifica è nella PR (per le e-mail, [`EMAIL.md`](EMAIL.md) § Verifica).

## 4. Comandi dal PC (PowerShell)

Cartella `C:\Users\user\chefside\fiches-recettes`, con `.env.railway` compilato (modello: `.env.railway.example`). Sempre `git pull` prima.

| Comando | Cosa fa |
|---|---|
| `npm run backup:railway` | copia della base di produzione in `backups/` (`pg_dump` via Docker; 7 giorni, max 14 file) |
| `npm run db:counts` | conteggi per tabella e tenant |
| `npm run membres:ajouter -- --email … --nom "…" --role editor` | aggiunge una persona con password provvisoria (alternativa agli inviti) |
| `npm run membres:reinitialiser -- --email …` | password provvisoria (alternativa al recupero via e-mail) |
| `npm run fiches:relier` | collega gli ingredienti ai prodotti per nome; **anteprima**, scrive solo con `-- --apply` |
| `npm run fiches:sous-fiches` | sostituisce le preparazioni « Interne » con la loro fiche; anteprima, `-- --apply` per scrivere |
| `npm run categories:assign:dry` / `categories:assign` | assegna le categorie alle fiche via API |
| `npm run dev:remote` | frontend locale collegato all'API di produzione (`VITE_API_BASE` di `.env.railway`): **dati reali** |

Regole:
- **Backup prima di ogni `--apply`** e di ogni modifica dei dati a mano.
- Gli script `membres:*` finiscono nel registro delle operazioni con autore « script ».

## 5. Ripristino

1. Backup appena fatto della base attuale (anche se rovinata).
2. Prova del ripristino su una base locale o un database Railway temporaneo:
   `pg_restore --clean --no-owner -d <url> backups/railway-AAAAMMGG-HHMMSS.dump`.
3. Verifica con `npm run db:counts` e l'apertura di alcune fiche.
4. Solo dopo, ripristino in produzione con API ferma, poi riavvio e controlli del § 3.

Se il piano Railway li include, anche i backup del volume PostgreSQL (scheda *Backups* del servizio) sono una via di ripristino.

## 6. Sviluppo locale

```bash
docker run --name fiche-postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=fiches -p 5432:5432 -d postgres:16
npm install
cp .env.example .env        # AUTH_DISABLED=true per lavorare senza login
npm run dev:all             # API su :3001, frontend su :5173
```

Su Windows `npm run dev:full` avvia anche Docker Desktop e il container. Per vedere le e-mail in locale: `EMAIL_PROVIDER=console` (mai in produzione: i link contengono token).

## 7. Test e CI

| Comando | Cosa copre | Requisiti |
|---|---|---|
| `npm run lint` | ESLint | |
| `npm run test:server` | moduli server senza base | |
| `npm run test:unit` | calcolo costi, quantità, CSV, nomi, libreria, registro | |
| `npm run test:integration` | API reale su una base temporanea (isolamento, prezzi, membri, e-mail, registro, costing…) | `TEST_DATABASE_URL` verso un Postgres **locale** |
| `npm run test:mcp` | server MCP: client MCP ufficiale → `mcp-server` → API reale (dipendenze: `npm ci --prefix mcp-server`) | `TEST_DATABASE_URL` locale |
| `npm run test:e2e` | Playwright nel browser, anche telefono e parità costing | `E2E_DATABASE_URL` locale |
| `npm run build` | TypeScript + Vite + guida in Markdown | |

GitHub Actions (`.github/workflows/verify.yml`, Node 22) esegue tutto a ogni push e PR. Regola di lavoro: una PR per tema verso `main`, CI verde prima del merge, PR **non** impilate su altri rami.

## 8. Problemi noti e risposte

| Sintomo | Causa probabile | Cosa fare |
|---|---|---|
| L'API non parte, `ERR_UNKNOWN_FILE_EXTENSION` | Node < 22.18 | controllare `engines` e la versione nei log Railway |
| L'API non parte, messaggio su una variabile | segreto mancante | aggiungerla su Railway (§ 2) |
| Login rifiutato dal browser, errore CORS | origine mancante | `CORS_ALLOWED_ORIGINS` |
| E-mail non arrivate | dominio o chiave Resend | log `[email] … not sent`, [`EMAIL.md`](EMAIL.md) |
| Prezzo CookOps `not_found` o `ambiguous` | codice fornitore assente o doppio | collegare i codici dal lato CookOps (contratto CookOps) |
| Food cost incompleto | righe senza prodotto, prezzo o unità compatibile | il riquadro food cost elenca le righe e il motivo |
