# E-mail transazionali

Ultimo aggiornamento: 10 dicembre 2026

## Cosa parte per e-mail

| E-mail | Quando | Se l'invio fallisce |
|---|---|---|
| **Invito** a un'organizzazione | owner/admin crea un invito in *Paramètres → Membres* | l'invito resta valido; il link è comunque mostrato una volta a chi invita, da copiare a mano |
| **Password dimenticata** | dal portale, *Mot de passe oublié ?* | la risposta è identica; l'utente può rifare la richiesta |
| **Benvenuto** | creazione di una nuova organizzazione (codice d'invito globale) | l'iscrizione non è annullata |

Lingua: quella dell'interfaccia di chi compie l'azione (fr, it, en; francese di default).

## Architettura

- `server/email.js` — servizio indipendente dal provider. Le route chiamano solo `emailService.send(...)` e `emailService.link(...)`. Provider: `none` (default), `resend`, `console` (solo locale), `memory` (test). Per cambiare provider: aggiungere un trasporto in questo file e cambiare `EMAIL_PROVIDER`, senza toccare le route.
- `server/emailTemplates.js` — testi (testo + HTML) in fr/it/en; i valori inseriti dagli utenti sono escapati.
- `server/passwordReset.js` — `POST /api/auth/password/forgot` e `POST /api/auth/password/reset`.
- Resend è chiamato via HTTP (`https://api.resend.com/emails`), senza dipendenze npm. Ogni invio ha una `Idempotency-Key` (niente doppioni in caso di nuovo tentativo) e un tag `type` (`member_invite`, `password_reset`, `welcome`) visibile nella dashboard Resend.
- `send()` non solleva mai eccezioni e non scrive mai nei log la chiave API né il contenuto dei messaggi.

## Password dimenticata: regole

- Token casuale (32 byte), in DB **solo l'hash SHA-256** (tabella `password_resets`), monouso, **60 minuti**.
- Una nuova richiesta o un reset riuscito annulla i link ancora aperti dello stesso account.
- Risposta sempre identica, che l'indirizzo esista o no; l'invio avviene dopo la risposta (né contenuto né tempi rivelano se un account esiste).
- Limiti: 5 richieste per IP ogni 15 minuti, 3 link per account all'ora; tentativi di reset con token errato contati per IP.
- Solo account attivi con almeno un'organizzazione.
- Il reset **non** apre una sessione: l'utente torna al login con la nuova password.
- **Limite noto:** i token di sessione sono senza stato, quindi le sessioni già aperte restano valide fino alla scadenza (`AUTH_TOKEN_TTL_SECONDS`, 8 h), come per il cambio password da connessi. Per revocarle servirebbe una data `password_changed_at` controllata a ogni richiesta (sviluppo separato).
- Senza provider configurato la route risponde `503 email_unavailable` e il link *Mot de passe oublié ?* non è mostrato (`/api/auth/status` → `passwordResetEnabled`). `npm run membres:reinitialiser` resta disponibile.

## Variabili d'ambiente (Railway, servizio API)

| Variabile | Produzione | Note |
|---|---|---|
| `EMAIL_PROVIDER` | `resend` | `none` disattiva tutto (comportamento precedente) |
| `RESEND_API_KEY` | chiave `re_…` | **segreto**: solo in Railway. Permesso consigliato in Resend: *Sending access* limitato al dominio `mail.chefside.fr` |
| `EMAIL_FROM` | `Fiches-recettes <noreply@mail.chefside.fr>` | il dominio deve essere verificato in Resend |
| `APP_PUBLIC_URL` | `https://fiches.chefside.fr` | base dei link negli e-mail; `https` obbligatorio (tranne localhost) |
| `EMAIL_REPLY_TO` | facoltativa | es. `michele.valsania@chefside.fr`, se si vuole ricevere le risposte |
| `CORS_ALLOWED_ORIGINS` | deve contenere `https://fiches.chefside.fr` | già configurata |

Se `EMAIL_PROVIDER` non è `none` e manca una variabile obbligatoria, l'API **rifiuta di avviarsi** con un messaggio esplicito (stesso principio degli altri segreti).

## Verifica dopo il deploy

1. `GET https://<api>/api/auth/status` → `"passwordResetEnabled": true`.
2. Da un account di prova: *Mot de passe oublié ?* → e-mail ricevuta, link verso `https://fiches.chefside.fr/?reset=…`, nuova password, login.
3. *Paramètres → Membres*: invito a un indirizzo proprio → messaggio « Invitation envoyée par e-mail », e-mail ricevuta, link funzionante.
4. Dashboard Resend → *Emails*: stato `delivered`, tag `type`.
5. In caso di errore: log Railway, righe `[email] … not sent: resend_<status>_<nome>` (es. `resend_403_validation_error` = dominio non verificato o mittente non autorizzato).

## Sviluppo locale e test

- Locale: `EMAIL_PROVIDER=console` + `APP_PUBLIC_URL=http://localhost:5173` → gli e-mail (con i link) compaiono nel terminale dell'API. Mai in produzione: i link contengono token di accesso.
- `npm run test:server` → `server/email.test.js` (configurazione, payload Resend, errori, template).
- `npm run test:integration` → `server/emails.integration.test.js` (inviti, benvenuto, reset, scadenza, monouso, nessuna enumerazione).
- `npm run test:e2e` → `e2e/mot-de-passe-oublie.spec.ts` (percorso completo nel browser; l'API e2e gira con `EMAIL_PROVIDER=console`).
