# Roadmap

Ultimo aggiornamento: 10 dicembre 2026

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

## Adesso: pilota

- Seguire i 5 ristoratori del pilota; raccogliere i bisogni reali.
- Sistemare le 64 righe di fiche segnalate nei dati del campeggio.
- Dopo il deploy della #41: `npm run fiches:relier` in anteprima per i nuovi collegamenti.

## Poi: MCP v0 (uso interno, sola lettura)

1. **Token personali** in Paramètres (creazione, elenco, revoca, scope `read` / `propose`, scadenza) e `POST /api/mcp/exchange`; sessioni con `aud`; Express rifiuta i token `frm_` e le `aud` estranee.
2. **Test di isolamento e di scope** prima di qualsiasi tool.
3. **Errori uniformi** `{ ok: false, code, message, retryable }` sulle route usate dall'MCP.
4. **Server MCP v0** su un servizio Railway separato: tool di lettura (`list_fiches`, `get_fiche` con costing, `list_suppliers`, `list_products`, `get_price_history`, `get_cost_impact`, `build_order_list`), annotations, limite di richieste per token; SDK e versione del protocollo fissati nel suo README.
5. **Uso in cucina** per alcune settimane prima di qualsiasi apertura ai clienti.

## Dopo: MCP v1 (scritture con consenso)

- Tabella `proposals`, pannello « Proposte in attesa », codice monouso mostrato solo in Fiches, `confirm_proposal`; ogni scrittura confermata nel registro con canale `mcp`.
- Tool di proposta (prezzi, prodotti, collegamenti, import di fiche), poi OAuth 2.1 per l'onboarding senza segreti.

## Fondamenta tecniche (quando servono)

- Revoca delle sessioni dopo un cambio o recupero password (`password_changed_at` controllata a ogni richiesta).
- Migrazioni versionate al posto di `IF NOT EXISTS` all'avvio.
- Rate limiting su store condiviso prima di più istanze dell'API.
- Riduzione del bundle iniziale (caricamento a richiesta delle sezioni secondarie).

## Idee non decise

- Allineare l'anteprima all'API sulle sotto-ricette costate in parte.
- Densità per prodotto (conversione peso ↔ volume); allergeni dedotti dai prodotti.
- Sezione Report stampabili (proposta in [`archive/creazione_reports.md`](archive/creazione_reports.md)).
- Import Factur-X / UBL in CookOps per i prezzi dalle fatture elettroniche.
- Dopo l'MCP: `audit_menu`, `simulate_selling_price`, `compare_suppliers`; MCP di CookOps.
