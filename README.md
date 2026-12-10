# Fiches Recettes

Fiche tecniche di cucina con food cost dai prezzi reali dei fornitori: editor, sotto-ricette, rese, margini, listini, storico prezzi, stampa A4 e PDF. Multi-stabilimento, in produzione su <https://fiches.chefside.fr>. Parte di ChefSide, con CookOps (fatture e prezzi d'acquisto) e Traccia (etichette e scadenze).

## Documentazione

| Per sapere… | Leggi |
|---|---|
| cosa c'è oggi in produzione, limiti noti | [`docs/CURRENT_STATUS.md`](docs/CURRENT_STATUS.md) |
| come deployare, configurare, salvare, ripristinare | [`docs/01_OPERATIONS_RUNBOOK.md`](docs/01_OPERATIONS_RUNBOOK.md) |
| endpoint, ruoli, contratto del food cost | [`docs/API.md`](docs/API.md) |
| tabelle, campi della fiche, regole di calcolo | [`docs/02_DATA_MODEL_AND_CONTRACTS.md`](docs/02_DATA_MODEL_AND_CONTRACTS.md) |
| cosa viene dopo | [`docs/03_ROADMAP.md`](docs/03_ROADMAP.md) |
| tutti i documenti | [`docs/README.md`](docs/README.md) |

Guida per gli utenti: [`public/guide/index.html`](public/guide/index.html), nell'app su `/guide/`.

## Stack

- Frontend: React 19, Vite, TypeScript → Netlify
- API: Node.js **≥ 22.18**, Express, PostgreSQL → Railway (EU West)
- Test: `node --test` (server, unitari, integrazione), Playwright (end-to-end); CI GitHub Actions

L'API importa direttamente i moduli TypeScript condivisi con l'app (`src/utils/costing.ts`, `catalog.ts`, `subRecipeCosts.ts`, `ficheCostReport.ts`, `nameMatch.ts`): un solo codice per il calcolo dei costi e per il confronto dei nomi.

## Avvio in locale

```bash
docker run --name fiche-postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=fiches -p 5432:5432 -d postgres:16
npm install
cp .env.example .env     # AUTH_DISABLED=true per lavorare senza login
npm run dev:all          # API su :3001, frontend su :5173
```

Su Windows `npm run dev:full` avvia anche Docker Desktop e il container.

## Test

```bash
npm run lint
npm run test:server
npm run test:unit
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/postgres npm run test:integration
E2E_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/postgres npm run test:e2e
npm run build
```

I test d'integrazione e end-to-end creano e cancellano basi temporanee e accettano solo un Postgres locale.

## Struttura

```
server/          API Express: route per modulo (audit, costing, categories, merge, memberInvites, passwordReset, prices…)
src/
  components/    pagine e pannelli React
  hooks/         stato condiviso (useFicheCosting…)
  utils/         logica pura condivisa con l'API (costi, catalogo, nomi, quantità, CSV, export)
  types/         FicheTechnique e tipi collegati
tests/unit/      test unitari dei moduli di src/utils
e2e/             scenari Playwright
scripts/         backup, comandi di amministrazione, manutenzione dati
public/          guida d'uso, pagine legali, modello CSV dei listini
docs/            documentazione
```

## Regole di lavoro

- Una PR per tema verso `main`, CI verde prima del merge; niente PR impilate su altri rami.
- Ogni modifica di codice arriva con i suoi test.
- `docs/CURRENT_STATUS.md` si aggiorna nella stessa PR quando cambia una funzione, un limite o un requisito.

## Licenza

Apache 2.0 ([`LICENSE`](LICENSE), [`NOTICE`](NOTICE)). Marchi: [`TRADEMARK_POLICY.md`](TRADEMARK_POLICY.md).
