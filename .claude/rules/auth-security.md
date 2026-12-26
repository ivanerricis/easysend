---
paths:
  - 'apps/api/src/auth/**'
  - 'apps/api/src/http/**'
  - 'apps/api/src/users/**'
  - 'apps/api/src/crypto/**'
  - 'apps/api/src/cli/**'
  - 'apps/api/src/app.ts'
  - 'apps/api/src/audit.ts'
  - 'apps/api/src/logger.ts'
  - 'apps/api/src/secrets.ts'
  - 'apps/api/src/routes/{auth,me,admin-users}.ts'
  - 'apps/web/src/pages/{auth,profile}/**'
---

# Autenticazione, sicurezza e log

- Sessioni: 32 byte casuali nel cookie `es_session` (HttpOnly, Secure, SameSite=Lax), nel DB lo SHA-256. Scadenza 7 giorni di inattività, massimo 30; `mfa-pending` 10 minuti. Rotazione a login, 2FA completato, cambio password e ruolo; reset e cambio password revocano le altre sessioni. `Secure` anche in locale (Chrome e Firefox lo accettano su localhost, Safari no).
- CSRF a mano, nessuna libreria: prima del login double-submit firmato (`es_csrf`), dopo `HMAC(sessionId)`; header `X-CSRF-Token`, confronto in tempo costante. Sulle richieste non sicure si rifiutano `Origin` estranei o `null` e `Sec-Fetch-Site: cross-site`; `rejectCrossSite` gira una volta per richiesta (anche su tus, montato prima dei body parser). Dopo `mfa_required`/`mfa_setup_required` il client richiede il token a `GET /api/auth/csrf`.
- HKDF: da `APP_SECRET_KEY` `totp`, `smtp`, `file`; da `SESSION_SECRET` `csrf`, `ip-hash`, `download-cookie`, `setup-cookie`, `recovery-code` (i codici di recupero non dipendono dalla chiave master). Secret cifrati AES-256-GCM `v1:<nonce>:<tag>:<ciphertext>`.
- Password argon2id (`@node-rs/argon2`, m=19 MiB, t=2, p=1). 2FA (`otpauth`): TOTP 6 cifre, 30 s, ±1, anti-replay `users.totp_last_counter` (sempre con `consumeTotpCounter`, aggiornamento condizionato: due richieste insieme non usano lo stesso codice); 10 codici `xxxx-xxxx-xxxx` come HMAC, monouso. L'admin non disattiva il proprio 2FA; admin senza 2FA riceve `mfa_setup_required`.
- Attivare il 2FA dal profilo richiede la password (`me.2faSetup`, contatore `reauthPassword`); l'iscrizione obbligatoria durante il login no, perché la password è appena stata scritta. Un admin non può azzerare il proprio 2FA dalla gestione utenti (`CONFLICT`).
- Blocchi (`auth/policy.ts`, `rate-limiter-flexible` in memoria, azzerato al riavvio): password sbagliata 5 volte per account (anche inesistente) e IP (`loginAccountIp`) = 15 minuti `ACCOUNT_LOCKED` con `Retry-After`, 20 per IP e 30 per account da tutti gli IP (`loginAccount`); secondo fattore 5 errori per account da qualunque IP (`loginSecondFactor`: ci arriva solo chi conosce la password). I tetti validi per tutti gli IP devono restare più alti di quello del singolo IP, così un estraneo non blocca l'account altrui. Un IPv6 si conta per rete /64 (`ipNetwork`), altrimenti una sola connessione avrebbe indirizzi illimitati: vale per ogni limite per IP (chiave `ctx.limitKeyOf`; `ipHashOf` solo per log e audit). Azzerati da login completo; il reset password azzera solo quelli della password. Reset 5/ora per IP, 3/ora per email e IP, 10/ora per email (sempre 202), controllati in quest'ordine, conferma 10/ora per IP; cambiare la password annulla i link di reset già inviati (`cancelResetTokens`), ri-autenticazione 5 errori per utente, contati a parte per password e codice (`reauthPassword`, `reauthCode`). Il tentativo si conta prima della verifica (`Limiter.attempt`, poi `failed` o `reward`/`reset`), così richieste parallele non superano il limite; vale anche per le password dei link e il codice di setup. Mai leggere il contatore e registrare l'errore dopo.
- Email lette e confrontate normalizzate (trim, minuscolo).
- Utenti: l'ultimo admin non si degrada, disabilita né elimina; un admin non elimina se stesso. Utente creato senza password: link di benvenuto di 72 ore (token di reset). Eliminazione: rimuove subito i file e annulla gli upload in corso; `reassign` sposta trasferimenti, upload, richieste e `used_bytes`, `delete` li cancella.
- Primo admin: in produzione solo dal wizard; in locale anche `create-admin` (rifiuta `APP_MODE` diverso da `local`, chiede la password due volte se manca `--password`).
- Cookie firmati `<exp>.<mac>` con `http/signed-cookie.ts`; audit con `auditRequest` (`audit.ts`).
- IP reale: in produzione `CF-Connecting-IP` solo se valido e con tutta la catena di proxy (`req.ips.length >= TRUST_PROXY`), altrimenti `req.ip`. Nei log e nel DB solo `ip_hash` (HMAC).
- Log senza dati personali: `pino-http` con id, metodo, URL senza query e con i token mascherati (`/d/`, `/r/`, `/api/r/`), status; nginx con lo stesso mascheramento e senza IP, referer, user agent. Il log errori di nginx non si può mascherare: ogni location con un token nell'URL ha `error_log ... emerg`, e `Referrer-Policy: strict-origin` tiene i token fuori dal referrer delle altre richieste.
- Rotazione chiave master: da file la nuova va in `secrets/app.key`, la vecchia in `app.key.previous`; con `APP_SECRET_KEY` la nuova va in `secrets/app.key.new` da copiare nella variabile. Idempotente, ripresa con `--new-key-file`, mai stampata. Ricifra chiavi dei file, TOTP, `setup_admin_pending` e tutte le impostazioni in `ENCRYPTED_KEYS`.
- Controllo della chiave master (`master-key.ts`): all'avvio, nella CLI di migrazione e in `restore-db` la chiave deve aprire almeno un valore cifrato del database, altrimenti ci si ferma (`MasterKeyError`); con dati cifrati una chiave mancante non viene mai generata. Nessuna impronta salvata: la prova sono i dati stessi, così vale anche per le installazioni esistenti e dopo rotazioni e ripristini. Chi usa il database chiama `resolveSecretsFor`, non `resolveSecrets`.
- CLI di backup: `backup-db` (`manual-<ts>.sqlite`, ultimi 10) e `restore-db` (solo `manual-*`/`app-pre-*`, `integrity_check`, salva prima `app-pre-restore-*`).
