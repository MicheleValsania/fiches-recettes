> **Archiviato il 10 dicembre 2026.** Quasi tutte le priorità sono state realizzate: prezzo di vendita e margine, storico prezzi e avvisi, rese, sotto-ricette, test su `costing.ts`, quantità segnalate (frazioni, moltiplicazioni, migliaia), inviti nominativi, recupero password, registro delle operazioni, separazione di `App.tsx`. Restano aperte: migrazioni versionate, quantità e unità come campi separati, peso medio per pezzo, formato `12,50 €`, import Factur-X/UBL in CookOps. Stato attuale: `docs/CURRENT_STATUS.md`.

# Fiches Recettes – osservazioni per migliorarlo

> Analisi del repository `MicheleValsania/fiches-recettes` (branch `main`, stato del 7 ottobre 2026), confrontato con gli strumenti di food cost presenti sul mercato francese (RatioChef, Koust, Yokitup).
> Redatta il 3 dicembre 2026.

## In sintesi

Fiches Recettes è solido proprio dove gli altri strumenti sono deboli:
- dati HACCP, conservazione ed etichette;
- import CSV dei listini, anche generati con l'IA;
- isolamento multi-tenant verificato con test;
- integrazione con CookOps;
- dati propri e codice aperto (Apache 2.0).

Gli mancano però le tre cose che un ristoratore guarda per prime:

1. **il margine**: oggi calcola quanto costa un piatto, non quanto rende;
2. **lo storico dei prezzi**: oggi ogni prodotto ha un solo prezzo e il vecchio si perde;
3. **il costo reale**, cioè rese, scarti e sotto-ricette.

Sono queste le priorità che propongo, prima di qualsiasi funzione nuova.

---

## Priorità 1 – Funzioni che danno valore subito

### 1.1 Prezzo di vendita, margine e food cost %
**Situazione:** `FicheTechnique` ha `portions` ma nessun prezzo di vendita. `costing.ts` calcola solo il costo totale e quello per porzione.

**Proposta:**
- campi `sellingPriceHT` (prezzo per porzione, IVA esclusa) e `vatRate` (10 % per la ristorazione sul posto, 5,5 % o 20 % a seconda dei casi);
- campi calcolati: **food cost %** = costo porzione ÷ prezzo HT, **margine lordo** = prezzo HT − costo porzione, **coefficiente** = prezzo HT ÷ costo;
- un **obiettivo di food cost** per categoria (per esempio 28–32 %), con un indicatore verde/arancio/rosso;
- il **prezzo suggerito** a partire dall'obiettivo: costo ÷ obiettivo %.

**Sforzo:** basso. È tutto calcolo lato client sui dati già esistenti e richiede solo due campi nel JSON della scheda.

### 1.2 Storico dei prezzi d'acquisto
**Situazione:** `supplier_products` ha una sola coppia `unit_price` / `unit`. L'import CSV sovrascrive, e non si sa più quanto costava il burro tre mesi fa.

**Proposta:**
- tabella `supplier_product_prices (id, tenant_id, supplier_product_id, unit_price, unit, source, valid_from, created_at)`;
- ogni modifica di prezzo, da form, da CSV o da CookOps, aggiunge una riga invece di cancellare quella vecchia;
- in UI: un mini-grafico o un elenco per prodotto, più un report « **prezzi aumentati più del X % negli ultimi 30 giorni** » con le schede coinvolte e il loro nuovo food cost.

**Sforzo:** medio. Servono una migrazione e un endpoint, e l'isolamento per tenant va esteso alla nuova tabella e ai test d'integrazione.

### 1.3 Rese e scarti
**Situazione:** il costo è `prezzo × quantità`. Per un pesce intero, le verdure da pelare o la carne da disossare, il costo reale per chilo utile è più alto.

**Proposta:**
- campo `yieldPercent` sulla riga ingrediente, oppure sul prodotto fornitore come valore predefinito: costo = prezzo × quantità ÷ resa;
- in anteprima, mostrare sia la quantità lorda sia quella netta.

**Sforzo:** basso. Si tratta di una riga in `computeIngredientCost` più il campo nel form.

### 1.4 Sotto-ricette (fondi, salse, impasti)
**Situazione:** una scheda non può usarne un'altra come ingrediente. Una salsa usata in dieci piatti va ricostruita in ognuno, e quando cambia il suo costo nessuno se ne accorge.

**Proposta:**
- tipo di ingrediente `{ kind: "fiche", ficheId, qty }`; il costo è quello per unità prodotta dalla sotto-ricetta, quindi serve anche un campo « quantità prodotta » (per esempio 2 kg di salsa);
- controllo dei cicli, per evitare che A usi B e B usi A;
- elenco « usata in… » sulla scheda della sotto-ricetta.

**Sforzo:** medio.

---

## Priorità 2 – Affidabilità del calcolo

### 2.1 Parsing delle quantità
`parseQuantity` legge il primo numero e la prima unità. Alcuni casi reali falliscono senza avvisare oppure danno un risultato sbagliato:

| Testo inserito | Risultato attuale | Corretto |
|---|---|---|
| `2 x 250 g` | 2 (senza unità) | 500 g |
| `1/2 kg` | 1 | 0,5 kg |
| `1 botte`, `1 c.à.s.`, `QS` | numero senza unità, quindi incompleto o sbagliato se il prezzo è a pezzo | conversione definita o « non quantificabile » |
| `1.250,5 g` | errato (sostituisce solo la prima virgola) | 1250,5 g |

**Proposta:** separare nel form **quantità numerica** e **unità** (un menu a tendina), conservando il testo libero solo come nota. È la modifica più efficace per eliminare gli errori silenziosi. Nel frattempo servono test unitari su `costing.ts`, che oggi non ne ha.

### 2.2 Conversioni tra unità
Oggi un prodotto venduto a pezzi con un ingrediente in grammi dà un costo incompleto. Propongo un « peso medio per pezzo » sul prodotto fornitore (per esempio 1 uovo = 60 g, 1 limone = 120 g) per convertire automaticamente.

### 2.3 Formato degli importi
`formatCurrency` produce `€ 12.50`. In francese e in italiano si scrive `12,50 €`. Propongo di usare `Intl.NumberFormat(localeByLang[lang], { style: "currency", currency: "EUR" })`, che è già coerente con l'i18n esistente.

---

## Priorità 3 – Sicurezza e account (dalla tua lista dei limiti noti)

In ordine di rischio:

1. **Codice d'invito globale e riutilizzabile**: chi lo conosce può creare organizzazioni senza limite. Servono inviti nominativi, monouso e con scadenza (tabella `invitations` con hash del codice, email, ruolo, `expires_at`, `used_at`).
2. **Recupero password**: oggi un utente che dimentica la password resta bloccato, o devi intervenire tu sul database.
3. **Disattivazione dell'accesso storico ChefSide** (`LEGACY_LOGIN_ENABLED=false`) dopo aver migrato il campeggio ad account personali: è una password condivisa, il punto più debole.
4. **Registro di audit** per le operazioni sensibili (eliminazione di schede, fornitori, membri).
5. Il rate limiting in memoria va bene finché c'è una sola istanza, come già annotato.

---

## Priorità 4 – Codice e manutenzione

- **`src/App.tsx` è di circa 2 300 righe e `FicheForm.tsx` di circa 1 200.** Propongo di separarli per area (libreria, fornitori, prodotti, impostazioni) e di estrarre degli hook (`useFiches`, `useSuppliers`). Questo risolve anche l'avviso di Vite sulla dimensione del bundle, se le sezioni secondarie vengono caricate con `lazy()`.
- **`server/index.js` è di circa 1 100 righe e contiene anche le migrazioni (`CREATE TABLE` / `ALTER TABLE` all'avvio).** Propongo di spostare le route in moduli e di adottare migrazioni numerate e versionate. Diventa necessario con lo storico prezzi e le sotto-ricette.
- **Test:** il server è ben coperto (12 test più l'integrazione multi-tenant). Il frontend non ha test, e il calcolo del costo è la logica più critica per l'utente. Partirei da `costing.ts`.
- **Documentazione da riallineare:** `00_PRODUCT_SCOPE.md` e `03_ROADMAP.md` (febbraio 2026) mettono ancora tra le cose escluse il multi-utente e il cloud, che oggi sono in produzione. `CURRENT_STATUS.md` è aggiornato, mentre gli altri due rischiano di confondere chi legge il repository, te compreso fra sei mesi. Il README mescola istruzioni locali (Docker, Windows Task Scheduler) e produzione.

---

## Priorità 5 – Il legame con CookOps e con la riforma della fatturazione

- Nel contratto d'integrazione, CookOps è il « master » per i cataloghi e l'estrazione di fatture e bolle. **Lo storico prezzi (1.2) dovrebbe essere alimentato da lì:** ogni fattura letta aggiorna il prezzo e aggiunge una riga di storico, con `source = "cookops:<id fattura>"`.
- Con la riforma, dal 1° settembre 2026 le fatture dei fornitori arrivano anche in **formato strutturato** (Factur-X, UBL, CII) tramite la piattaforma accreditata del ristorante. I dati delle righe (prodotto, quantità, prezzo unitario) si possono leggere direttamente, senza OCR e senza IA. Per CookOps conviene prevedere l'import di questi formati: è più affidabile di qualsiasi estrazione da PDF.

---

## Cosa NON aggiungerei

- **Vendite, fatturato, menu engineering completo:** li fanno già la cassa e il software di contabilità. Meglio importare le vendite per piatto con un CSV dalla cassa, se un giorno serviranno per il menu engineering, che costruire un modulo vendite.
- **Gestione completa delle scorte:** è un altro prodotto. L'ordine fornitore in PDF con il residuo è già un buon compromesso.

---

## Ordine di lavoro suggerito

| # | Intervento | Sforzo | Valore |
|---|---|---|---|
| 1 | Prezzo di vendita, margine, food cost %, obiettivo | basso | molto alto |
| 2 | Quantità e unità come campi separati + test su `costing.ts` | basso-medio | alto (niente più errori silenziosi) |
| 3 | Rese e scarti | basso | alto |
| 4 | Storico dei prezzi + report degli aumenti | medio | molto alto |
| 5 | Inviti monouso + recupero password | medio | necessario prima di aprire ad altri ristoranti |
| 6 | Sotto-ricette | medio | alto |
| 7 | Separazione di `App.tsx` / `server/index.js` + migrazioni versionate | medio | manutenzione |
| 8 | Import Factur-X / UBL in CookOps | medio-alto | alto, nel medio periodo |
