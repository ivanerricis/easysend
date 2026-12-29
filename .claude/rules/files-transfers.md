---
paths:
  - 'apps/api/src/uploads/**'
  - 'apps/api/src/crypto/**'
  - 'apps/api/src/storage/**'
  - 'apps/api/src/downloads/**'
  - 'apps/api/src/transfers/**'
  - 'apps/api/src/jobs/**'
  - 'apps/api/src/db/**'
  - 'apps/api/src/routes/{transfers,downloads}.ts'
  - 'apps/web/src/features/upload/**'
  - 'apps/web/src/pages/{transfers,download}/**'
---

# Upload, cifratura, download e pulizia

## Upload e cifratura

- Flusso: bozza `POST /transfers`, upload tus con `transferId` nei metadati, `POST /transfers/:id/finalize` che attiva e invia le email; `finalize` ricalcola la scadenza da quel momento con la stessa durata. È idempotente: su un trasferimento già attivo restituisce il trasferimento e non rimanda nulla (la prima risposta può essersi persa).
- Email di una richiesta (`finalize`, `resend`, invio di un ospite): `waitForEmails` attende al massimo 10 s (`EMAIL_WAIT_MS`, nginx chiude a 60), poi si risponde e l'invio continua in background; si ferma se il trasferimento viene revocato. Chi non è stato avvisato resta con `notified_at` nullo.
- Cifratura asincrona: il PATCH tus finale risponde 204, l'upload passa a `processing`, un worker (uno alla volta) calcola SHA-256 e cifra. `finalize` = `UPLOAD_INCOMPLETE` finché c'è un upload `in_progress`/`processing`; HEAD su `processing`/`completed` risponde `Upload-Offset = Upload-Length`; al riavvio il worker riprende i `processing` e cancella i `*.part`.
- Cifratura fallita = upload `aborted`: `finalize` risponde `UPLOAD_FAILED` finché il file non si rimanda (stesso nome, percorso e dimensione: la nuova creazione sostituisce la riga `aborted`). La pulizia non tocca le righe `aborted` di una bozza ancora viva, e un upload scaduto di una bozza viva diventa `aborted` invece di sparire. Il runner segna i file in errore e "Riprova" rimanda solo quelli.
- Formato v1: AES-256-GCM a segmenti da 64 KiB, record `ciphertext ‖ tag`, nonce = prefisso casuale 7 byte ‖ indice uint32 ‖ flag ultimo (STREAM); chiave dati per file wrapped con la chiave `file` in formato `v1:`.
- `used_bytes` = somma in chiaro dei file completati. Quota: `used_bytes + upload in volo + Upload-Length ≤ quota`; spazio: su disco locale `libero − riserva ≥ 2 × dimensione`, con S3 `libero(TMP_UPLOAD_DIR) − riserva ≥ 1 × dimensione` (vedi `storage.md`), sottraendo ciò che gli altri upload devono ancora scrivere: tutti quelli dello stesso trasferimento, più quelli altrui in cifratura o attivi negli ultimi 15 minuti (`holdsSpace`, controllo nella transazione di `registerUpload`).
- Upload di un ospite (richiesta di file): lo spazio è riservato sulla quota del proprietario, quindi scade prima: 1 ora se non arriva nulla, poi 6 ore senza attività (`GUEST_UPLOAD_*`), mai oltre `INCOMPLETE_UPLOAD_TTL_HOURS`. Revocare o eliminare la richiesta cancella gli invii in corso.
- Id degli upload tus validati con lo schema Zod prima di ogni accesso al DB. Solo `POST`, `HEAD`, `PATCH`, `DELETE` e `OPTIONS`: il `GET` di tus restituirebbe il file non ancora cifrato, quindi risponde 404. Non si usa `cleanUpExpiredUploads` di tus (cancellerebbe upload in elaborazione).
- Migrazioni all'avvio: backup `sqlite.backup()` prima di ogni migrazione su DB non vuoto (ultimi 5).

## Cartelle (fase 10)

- `transfer_files.path` (migrazione 0004): cartella relativa del file, "" per la radice, segmenti separati da `/`, massimo 32 livelli e 1024 caratteri (`FILE_PATH_MAX_DEPTH`, `FILE_PATH_MAX_LENGTH`). Arriva nel metadato tus `relativePath` (e `path` negli schemi), ripulito da `sanitizeRelativeDir` (`storage/filenames.ts`): divide su `/` e `\`, toglie segmenti vuoti e `.`, rifiuta `..` con `VALIDATION_ERROR`, ripulisce ogni segmento come un nome di file. È solo metadato: lo storage usa sempre nomi UUID, mai il percorso.
- Zip: `dedupeZipEntries` costruisce `path/nome` unici senza distinguere maiuscole (numera la foglia prima dell'estensione) e mai uguali a una cartella di un'altra voce (file `a` accanto a `a/b.txt` diventa `a (1)`). Il download del singolo file usa il solo nome foglia.
- Limite file per trasferimento: impostazione admin `general.maxFilesPerTransfer` (1..5000, predefinito 1000, `MAX_FILES_PER_TRANSFER_DEFAULT`/`_CAP`), letta a runtime; tus rifiuta oltre il limite con `VALIDATION_ERROR` e `details.limit`; `GET /api/config` espone `limits.maxFilesPerTransfer` al form.

## Download

- Pagina pubblica `PUBLIC_URL/d/<token>`, token 32 byte base64url. Sblocco password: cookie `es_dl` = `exp.HMAC(transferId:exp:impronta password_hash)`, `Path=/api/downloads/<token>`, 1 ora; cambiare o togliere la password lo invalida.
- Conteggio: ogni richiesta (file o zip) dal byte 0; il primo fa partire la notifica. Un download di file conteggiato imposta `es_dlr` = `exp.HMAC(resume:transferId:fileId:exp)` (chiave `download-cookie`, `Path=/api/downloads/<token>/files/<fileId>`, Lax, 24 ore): un Range che non parte da 0 è gratis solo con quel cookie, altrimenti conta (`curl -C -` consuma un download a ogni ripresa).
- Limite stretto: raggiunto il limite si rifiutano anche i Range.
- Zip in streaming senza compressione (`yazl`, store, ZIP64 automatico) con `Content-Length` calcolato, un file aperto alla volta. Il primo file si apre prima di contare il download: storage irraggiungibile = 503 senza consumarlo. Selezione parziale nella query `selection` (`encodeFileSelection`: un bit per file nell'ordine di `downloads.info`, 834 caratteri per 5000 file); `fileIds` resta per liste corte.
- `transfers.notified_at` = solo "mittente avvisato del primo download"; se l'invio fallisce torna NULL e il download successivo riprova.
- Avvisi della pulizia (`jobs/notices.ts`), ultimi passi del job: `transfers.expiry_notified_at` = proprietario avvisato della scadenza (prenotato prima dell'invio, NULL se fallisce o se cambia la scadenza); setting `disk_alert` presente = admin già avvisati dello spazio. Nei test `diskSpace` è finto.
- Rate limit (`transfers/policy.ts`): creazione e reinvio 30/ora per utente, download 600/10 min per IP, password 10 errori/15 min per link+IP e 50/ora per link. "Per IP" vuol dire `ctx.limitKeyOf` (rete /64 per IPv6).

## Pulizia ed eliminazioni

- Job (`node-cron`) ogni ora e all'avvio, mai due in parallelo (`CLEANUP_CRON` non valido blocca l'avvio): trasferimenti scaduti/revocati e bozze inattive (poi `TRANSFER_NOT_FOUND`), upload scaduti, orfani (storage solo su disco locale, oltre 1 ora; tmp oltre il TTL), cancellazioni differite di `storage_deletions`, log oltre `LOG_RETENTION_DAYS`, token di reset e sessioni scadute, riallineamento di `used_bytes`, richieste di file scadute o revocate. Non tocca i `processing`; niente audit, una riga di log riassuntiva. Ogni riga scelta si ricontrolla nella transazione che la elimina (`stillDoomed`, `doomed`): può essere cambiata nel frattempo.
- Stati `deleted` ed `expired` dei trasferimenti riservati nell'enum, mai scritti (`expired` si calcola).
- Eliminazione file: prima le righe DB in transazione, poi cancellazione best effort tramite il driver del file (`storage` locale o S3); un fallimento va nella coda `storage_deletions` (riprovata dalla pulizia, dopo 10 tentativi una volta al giorno, mai scartata; vedi `storage.md`).

## Frontend dell'upload

- Tre file alla volta (`UPLOAD_CONCURRENCY` in `features/upload/runner.ts`: il browser apre al massimo 6 connessioni HTTP/1.1 per host), poi attesa della cifratura (polling) e `finalize`; bozza in localStorage `easysend-draft` (senza password) da riprendere riselezionando i file (quelli in `processing` contano come già sul server); blocco nel form oltre la quota residua.
- L'upload vive nella pagina: cambiarla mentre è in corso chiede conferma (`LeaveUploadGuard`, `useBlocker`), e allo smontaggio il runner si sospende (`suspend`) senza cancellare la bozza, che si riprende dal banner. Con tutti i file già inviati non chiede nulla e il trasferimento si completa da solo. Un gestore globale con indicatore resta una proposta.
- Le pagine con un upload mostrano l'errore a tutta pagina solo se non hanno dati (o se il link è davvero chiuso): un errore nel rileggere configurazione o richiesta non deve nascondere l'upload in corso.
- Il primo file che fallisce ferma gli altri senza cancellarli (il nuovo tentativo riprende dall'offset). La pausa non interrompe mai la richiesta di creazione tus: il server avrebbe una riga `in_progress` di cui il client non conosce l'URL, che blocca `finalize` fino alla scadenza. Con `INSUFFICIENT_DISK_SPACE` il file torna in coda e si prosegue con meno upload insieme; l'errore si mostra solo se non c'è spazio nemmeno da solo, a cifratura finita.
- Durante l'attesa della cifratura gli errori temporanei (rete, 429, 5xx) si riprovano con attese crescenti (8 tentativi, quasi due minuti). Se fallisce la cifratura di un file inviato in una visita precedente (`needsPick`), il pannello chiede di selezionarlo di nuovo invece di "Riprova".
- Trascinamento: ciò che il browser non riesce a leggere non si aggiunge e `Dropzone` lo elenca (`DropResult.unreadable`).
- Destinatari recenti: tabella `recent_recipients` (`users/recipients.ts`), scritta al `finalize` e mai dalle bozze, 50 per utente, eliminata con l'utente. Non si ricava da `transfer_recipients`, che la pulizia elimina con i trasferimenti. Solo il proprietario la legge (`me.recipients`); si toglie un indirizzo con un POST, così l'email non finisce in un URL.
