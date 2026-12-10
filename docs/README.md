# Documentazione

Ultimo aggiornamento: 10 dicembre 2026

Lingua: italiano, tranne il contratto CookOps (inglese, condiviso con il repository CookOps). La guida per gli utenti e le pagine legali sono in francese, in `public/`.

## Quale documento

| Documento | Contenuto | Quando aggiornarlo |
|---|---|---|
| [`CURRENT_STATUS.md`](CURRENT_STATUS.md) | cosa c'è in produzione, sicurezza, limiti noti | a ogni PR che cambia una funzione o un limite |
| [`00_PRODUCT_SCOPE.md`](00_PRODUCT_SCOPE.md) | cos'è il prodotto, per chi, cosa resta fuori | quando cambia il perimetro |
| [`01_OPERATIONS_RUNBOOK.md`](01_OPERATIONS_RUNBOOK.md) | architettura, variabili, deploy, backup, ripristino, comandi, test | nuova variabile, script o procedura |
| [`02_DATA_MODEL_AND_CONTRACTS.md`](02_DATA_MODEL_AND_CONTRACTS.md) | tabelle, campi della fiche, regole di calcolo, export v1.1 | nuova tabella o nuovo campo |
| [`03_ROADMAP.md`](03_ROADMAP.md) | fatto, adesso, dopo | quando un passo è unito o l'ordine cambia |
| [`API.md`](API.md) | endpoint, ruoli, contratto del food cost, errori | nuova route o modifica di una risposta |
| [`COOKOPS_INTEGRATION_CONTRACT.md`](COOKOPS_INTEGRATION_CONTRACT.md) | scambi con CookOps (EN) | cambio di un endpoint di servizio o del formato di export |
| [`EMAIL.md`](EMAIL.md) | e-mail transazionali, Resend, verifica | cambio di provider o di e-mail |
| [`LEGAL/README.md`](LEGAL/README.md) | licenza, marchio, pagine legali | nuovo sotto-incaricato |
| [`archive/`](archive/README.md) | documenti storici | – |

## Fuori dal repository

- *Specifica MCP v1.3* (Claude Docs, progetto « fiches recettes »): architettura, sicurezza e ordine di lavoro dell'MCP.
- *Fiches da sistemare* (PDF): le 64 righe di dati da correggere a mano.
