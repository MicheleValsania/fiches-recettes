# Roadmap

Ultimo aggiornamento: 26 dicembre 2026

Ordine deciso. Ogni passo è una PR verso `main` con i suoi test; il successivo parte con il precedente unito e la CI verde. Riferimento per l'MCP: *Specifica MCP v1.3* (Claude Docs, fuori dal repository), sezioni 9 e 10.

## Fatto (dicembre 2026)

| Tema | PR |
|---|---|
| Inviti nominativi, ruoli, rimozione membri | #32 |
| E-mail transazionali (Resend), password dimenticata | #35 |
| PDF e uso da telefono | #36, #37 |
| Registro delle operazioni (Specifica §4.3) | #38 |
| Food cost esposto dall'API con i moduli dell'app (§4.1) | #39 → #41 |
| Una sola normalizzazione dei nomi (§4.2) | #40 → #41 |
| Token personali, `POST /api/mcp/exchange`, `aud` sulle sessioni, test di isolamento e di scope (§9 punti 3-4) | #44, #45 |
| Errori nel formato unico su tutto ciò che l'MCP può incontrare (§8) | #46 |
| Server MCP v0 in sola lettura (`mcp-server/`), 5 tool | #47 |
| `get_cost_impact`, `build_order_list` (calcoli in Express), `GET /products`, storico per prodotto: 7 tool v0 | #48 |

## Adesso: pilota

- Seguire i 5 ristoratori del pilota; raccogliere i bisogni reali.
- Sistemare le 64 righe di fiche segnalate nei dati del campeggio.
- Dopo il deploy della #41: `npm run fiches:relier` in anteprima per i nuovi collegamenti.

## Poi: MCP v0 (uso interno, sola lettura)

1. ~~Token personali e `POST /api/mcp/exchange`~~ (#44).
2. ~~Test di isolamento e di scope~~ (#44).
3. ~~Errori uniformi sulle route usate dall'MCP~~ (#46).
4. ~~**Server MCP v0**: 5 tool di lettura, annotations, limite per token, SDK e protocollo fissati~~ (#47, `mcp-server/`).
5. ~~**Route Express + tool** `get_cost_impact` (impatto di un nuovo prezzo, anche via sotto-ricette) e `build_order_list` (righe di produzione → righe d'acquisto), calcolati con i moduli dell'app; più un elenco prodotti unico (`GET /products`) e lo storico prezzi per solo `product_id`~~ (#48).
6. **Uso in cucina** per alcune settimane prima di qualsiasi apertura ai clienti.

## Dopo: MCP v1 (scritture con consenso)

- Sezione personale **« Connexions IA »** accessibile a ogni membro (oggi il pannello è in Paramètres, aperto solo a owner e admin; l'API accetta già i token di editor e viewer).

- ~~Tabella `proposals`, pannello « Propositions », decisioni nel registro con canale `mcp`~~. Rispetto alla specifica v1.3, deciso il 26/12/2026: proposte valide 7 giorni invece di 15 minuti, e approvazione con un clic in Fiches che applica subito (niente codice monouso né `confirm_proposal`).
- ~~Tool `propose_update_fiche`, `list_proposals`, `get_proposal`~~ (server 0.3.0). Prossimi: prezzi, prodotti, collegamenti e nuove fiche dopo l'uso reale. Poi OAuth 2.1 per l'onboarding senza segreti.

## Debito di sicurezza (prima di aprire l'MCP ai clienti)

- **Recupero o cambio password**: oggi non chiude le sessioni aperte (valide fino a 8 h) né revoca i token personali MCP. Da trattare insieme: `password_changed_at` controllata a ogni richiesta e, al recupero password, revoca dei token `frm_` (o almeno avviso con elenco dei token attivi).
- Sessioni senza `aud` (emesse prima della #44): accettate finché valide; togliere la compatibilità in una PR successiva.

## Fondamenta tecniche (quando servono)

- Migrazioni versionate al posto di `IF NOT EXISTS` all'avvio.
- Rate limiting su store condiviso prima di più istanze dell'API.
- Riduzione del bundle iniziale (caricamento a richiesta delle sezioni secondarie).

## Idee non decise

- Densità per prodotto (conversione peso ↔ volume); allergeni dedotti dai prodotti.
- Sezione Report stampabili (proposta in [`archive/creazione_reports.md`](archive/creazione_reports.md)).
- Import Factur-X / UBL in CookOps per i prezzi dalle fatture elettroniche.
- Dopo l'MCP: `audit_menu`, `simulate_selling_price`, `compare_suppliers`; MCP di CookOps.
