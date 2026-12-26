# Perimetro del prodotto

Ultimo aggiornamento: 10 dicembre 2026

## Cos'è

Fiches Recettes è lo strumento di cucina per scrivere le fiche tecniche e sapere quanto costa ogni piatto, con i prezzi veri dei fornitori. Fa parte di ChefSide, con:
- **CookOps**: fatture, bolle, prezzi d'acquisto reali (li spinge a Fiches);
- **Traccia**: etichette, scadenze, cicli di trasformazione (usa i dati di conservazione delle fiche);
- **Combo**: planning del personale (app esistente, non collegata).

## Per chi

- Chef e responsabili di cucina: fiche, food cost, margini, prezzi.
- Brigata: consultazione e stampa (ruolo lettura).
- Ristoratori indipendenti in abbonamento (pilota: 5 locali, 15 €/mese).

## Principi

- **Semplice in cucina**: si scrive come si parla (« 200 g », « 1 botte ») e l'app dice cosa non riesce a calcolare e perché.
- **Mai una scelta automatica tra candidati simili**: doppioni, collegamenti e abbinamenti ambigui si chiedono o si elencano.
- **Dati del cliente**: export JSON completo, nessun blocco; dati separati per stabilimento.
- **Un solo calcolo**: app, API e (in futuro) MCP usano gli stessi moduli.
- **Ogni modifica coperta da test** in CI.

## Nel perimetro

- Fiche tecniche complete: ingredienti, procedimento, sotto-ricette, rese, allergeni, attrezzatura, igiene e conservazione (le etichette sono in CookOps).
- Fornitori, prodotti, prezzi, storico e avvisi di variazione; import CSV.
- Food cost, prezzo di vendita, margine; stampa A4 e PDF.
- Multi-stabilimento, account personali, ruoli, inviti, registro delle operazioni.
- Integrazione CookOps (prezzi da fattura, codici prodotto) ed export verso Traccia/CookOps (JSON v1.1).
- In arrivo: accesso da un'IA del cliente tramite MCP (Specifica v1.3): lettura, e proposte di modifica approvate da una persona.

## Fuori dal perimetro

- Lettura di fatture PDF o foto: è CookOps.
- Lotti, etichette stampate, scadenze di produzione: è Traccia.
- Stock, inventari, ordini automatici, vendite e cassa.
- Validazione normativa automatica (HACCP, INCO): l'app raccoglie i dati, non certifica.
- Chat o IA integrate a carico di ChefSide: il cliente usa la propria IA (BYO AI).

## Documenti collegati

- Stato: [`CURRENT_STATUS.md`](CURRENT_STATUS.md)
- Modello dei dati: [`02_DATA_MODEL_AND_CONTRACTS.md`](02_DATA_MODEL_AND_CONTRACTS.md)
- Roadmap: [`03_ROADMAP.md`](03_ROADMAP.md)
