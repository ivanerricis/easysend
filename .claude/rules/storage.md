---
paths:
  - 'apps/api/src/storage/**'
  - 'apps/api/src/routes/admin-storage.ts'
  - 'apps/api/src/cli/storage-migrate.ts'
  - 'apps/web/src/pages/settings-forms/Storage*'
  - 'apps/web/src/pages/admin/settings/{StorageSettingsPage,MigrationCard}.tsx'
  - 'apps/web/src/pages/setup/StorageStep.tsx'
  - 'docker/docker-compose.test.yml'
---

# Archiviazione dei file (fase 9, S3 facoltativo)

## Driver e dati

- Client S3 nostro su `aws4fetch` (firma SigV4, niente `@aws-sdk`): `storage/s3/client.ts` (timeout 30 s per le chiamate di controllo, 300 s per quelle che muovono una parte; errori mappati su motivi sicuri `ACCESS_DENIED`, `NO_SUCH_BUCKET`, `SIGNATURE`, `TIMEOUT`, `NETWORK`, `ENDPOINT`, mai il messaggio del provider) e `storage/s3/driver.ts`.
- Interfaccia `StorageDriver` (`storage/types.ts`): `put(name, stream, size)` tutto o niente, `openReader` (letture a intervalli, `read(offset, length)`), `delete` (non lancia, `false` se fallisce), `list`, `recover`, `capacity`. I driver vedono solo byte cifrati con nome UUID (`transfer_files.storage_name`); la cifratura sta sopra (`crypto/segments.ts`). Locale: `<name>.part`, fsync, rename atomico. S3: PutObject fino a una parte, altrimenti multipart da 16 MB (`S3_PART_SIZE_BYTES`), 3 tentativi con backoff lineare sui guasti transitori; `recover` (chiamato dalla pulizia oraria) annulla i multipart più vecchi di 24 ore.
- Colonna `transfer_files.storage` (`local|s3`, default `local`): ogni file ricorda dove sta; cambiare driver riguarda solo i nuovi file. `ctx.storage.forFile(kind)` per leggere, `current()` per scrivere.
- Tabelle `storage_migrations` (stato del job) e `storage_deletions` (cancellazioni differite: `storage`, `name`, `delete_after`, `attempts`).
- Impostazione `storage` (`driver`, `s3`, `source: env|panel`) cifrata per intero con la chiave HKDF `storage` (da `APP_SECRET_KEY`, ricifrata dalla CLI di rotazione). La secret key non esce mai dalle API (`hasSecret`).

## Configurazione

- Il `.env` (`STORAGE_DRIVER`, `S3_*`, `S3_SECRET_ACCESS_KEY` o `S3_SECRET_ACCESS_KEY_FILE` relativo a `secretsDir`) si importa solo al primo avvio, quando l'impostazione non esiste (`importStorageEnv`); poi la verità è il DB. Configurazione non valida = `ConfigError` con i nomi delle variabili. `envDiffers` (solo booleano) segnala nella pagina che il `.env` non coincide più.
- Prova prima di salvare: `POST` di prova scrive, legge ed elimina un oggetto; l'impronta SHA-256 della configurazione effettiva (secret compresa) provata con successo resta in memoria 30 minuti (`storage/verification.ts`, un solo slot); il salvataggio di dati S3 nuovi o modificati, o che attivano `s3`, senza prova risponde `STORAGE_NOT_VERIFIED`. Passare a `local` non richiede prova e conserva la configurazione S3. `STORAGE_TEST_FAILED` espone solo `details.reason`. Rate limit della prova: 10/ora (`setupLimiters.storageTest`).
- `STORAGE_IN_USE`: finché esistono file con `storage = 's3'`, voci S3 in `storage_deletions` (anche le prenotazioni degli upload in corso; motivo `s3_deletions_pending`) o una migrazione attiva, endpoint, bucket e prefisso non si cambiano (nel form sono bloccati); regione, path-style e chiavi sì, dopo una prova. Le cancellazioni già fallite `MAX_DELETION_ATTEMPTS` volte non bloccano (bucket perso) e si scartano al cambio di bucket, con un warning.
- Il wizard ha il passo facoltativo "Dove salvare i file" tra Cloudflare e Impostazioni generali (`StorageStep`, stesso `StorageForm` del pannello); lo stato del setup lo riporta in `steps.storage` (vero con il disco locale o con S3 salvato) e non blocca mai `setup.complete`.

## Spazio

- Locale: `libero(STORAGE_DIR) − riserva ≥ 2 × dimensione` (file tus più copia cifrata). S3: `libero(TMP_UPLOAD_DIR) − riserva ≥ 1 × dimensione` (la copia cifrata esce dal server); sul bucket non si controlla nulla (`storage/disk.ts`, `uploadRoom` e `uploadFits`). Si aggiunge ciò che gli altri upload non finiti devono ancora scrivere: tutti quelli dello stesso trasferimento; degli altri solo quelli in cifratura o attivi negli ultimi 15 minuti (`ACTIVITY_WINDOW_SECONDS` in `uploads/tus.ts`), altrimenti le bozze abbandonate bloccherebbero spazio per 24 ore. La pagina Spazio mostra la cartella che gli upload consumano davvero (`spaceProbeDir`).

## Eliminazioni

- Le righe DB si cancellano in transazione, che mette anche ogni oggetto in `storage_deletions` (`enqueueDeletion`: senza, un crash perderebbe oggetti su S3 per sempre); poi `deleteStoredObjects` chiama i driver, 8 alla volta, e toglie dalla coda ciò che riesce. Dopo 5 errori di fila su uno storage il resto non si tenta (nella pulizia conta comunque come tentativo fallito, altrimenti un bucket perso bloccherebbe il cambio di bucket per settimane). Una richiesta attende al massimo 10 s, poi continua in background. La pulizia mette solo in coda (`queueOnly`) ed elimina tutto nel passo `storage-deletions`, stesse regole, prima chi ha fallito meno. La pulizia oraria riprova gli errori; dopo `MAX_DELETION_ATTEMPTS` (10) una volta al giorno, mai scartati.
- La scansione degli orfani elimina solo dal disco locale. Nel bucket gli oggetti sconosciuti si contano (`unknownRemoteObjects`, un warning) e non si toccano: un'istanza ripristinata da un backup ha le credenziali del bucket di produzione. Un identificativo di istanza non basterebbe, perché finisce anche nei cloni.
- Per questo ogni oggetto scritto prima della sua riga è annunciato con `reserveObject` (una cancellazione in coda a 24 ore) e liberato con `releaseObject` nella transazione che crea o sposta la riga: dopo un crash la coda sa cosa eliminare. Chi aggiunge una scrittura su un driver deve fare lo stesso.
- Subito prima di ogni cancellazione in coda si rilegge il database: se il nome è la copia in uso, la voce si scarta e l'oggetto resta; se il file sta su un altro driver, la copia lì deve esistere con la dimensione giusta (mai cancellare l'ultima copia).
- La pulizia chiude i multipart vecchi, solo quelli con nome UUID (senza prefisso il bucket può servire anche altre applicazioni). La chiusura di un multipart si riprova e, se la risposta si è persa, vale l'oggetto già presente con la dimensione giusta. Oltre 10.000 parti (circa 156 GiB) le parti si ingrandiscono, e con loro la memoria usata.

## Migrazione

- Copia i byte cifrati così come sono (nessuna ricifratura, chiavi invariate), un file alla volta in blocchi da 4 MiB (RAM costante). Il file passa a `storage = nuovo` solo a copia completa e verificata sulla dimensione; la sorgente va in `storage_deletions` con attesa `SOURCE_GRACE_SECONDS` (1 ora) così i download in corso finiscono. Per `local` si controlla lo spazio per tutti i byte; per `s3` serve la configurazione salvata.
- Una sola migrazione alla volta (transazione immediata, vale anche contro la CLI): `MIGRATION_RUNNING`. La riga ha un lease (`lease_owner`, `lease_expires_at`, 60 s, rinnovato ogni 15 s da un timer): solo chi lo possiede sposta file e chiude la riga; se scade, `watchMigrations` dell'API (ogni minuto) riprende o chiude il job, e annullare o avviarne un altro funziona subito. Annullabile: si ferma dopo il file in corso (`cancelling`, poi `cancelled`). Un file che fallisce incrementa `failed_files` e si prosegue; `MAX_CONSECUTIVE_UNAVAILABLE` (5) storage irraggiungibili di fila fanno fallire il job. Allo spegnimento il ciclo si ferma tra due file e la riga resta `running`: al riavvio riprende da sola.
- Pannello: `MigrationCard` (polling ogni 2 s mentre è attiva, conferma, avanzamento con `Progress`, esito). Endpoint `storage.migration*` solo admin, con CSRF e audit.
- CLI: `pnpm storage:migrate -- --to s3|local [--dry-run]`; in produzione `docker compose exec api node dist/cli/storage-migrate.js --to s3|local [--dry-run]` (entry `cli/storage-migrate` in `tsdown.config.ts`). Avanzamento a terminale, Ctrl+C ferma dopo il file in corso; la cancellazione delle sorgenti la fa il job di pulizia dell'API.

## Cosa resta in locale

- Database, `secrets/`, branding e i file temporanei tus (`TMP_UPLOAD_DIR`: il file in chiaro arriva lì, viene cifrato e inviato al bucket, poi cancellato). Il download passa sempre dall'API (letture a intervalli e decifratura al volo), mai redirect al bucket.
- Il backup (`scripts/backup.sh`) non include gli oggetti S3: il bucket si salva a parte; DB (chiavi wrapped, impostazione `storage` cifrata) e chiave master nell'archivio bastano a decifrarli.

## Test

- Unitari e API con driver S3 simulato (`apps/api/test`). E2E `80-storage-s3.spec.ts` contro MinIO nel compose di test: immagine `bitnamilegacy/minio:2025.7.23-debian-12-r5` (le immagini `minio/minio` ufficiali non sono più pubblicate su Docker Hub né Quay; è la copia congelata di Bitnami), bucket `easysend` creato da `MINIO_DEFAULT_BUCKETS`, credenziali usa e getta nel compose, raggiungibile solo come `http://minio:9000` (path-style), 256m, senza porta sull'host; il bucket si ispeziona con `mc` dentro il container (`composeExec('minio', …)`). Se serve una versione nuova, cambia solo il tag.
- La spec lascia l'istanza su disco locale, così le spec successive e gli screenshot non cambiano.

## Misure

- File da 1 GB su MinIO (stack locale, `scripts/measure-transfer.mjs --storage s3`, SHA-256 verificato su upload, download e zip), stessa macchina del confronto col disco locale. S3: RSS massimo del processo node 287 MB (durante la cifratura, che ora include l'invio a parti da 16 MB), container massimo 315 MB (cgroup senza page cache); upload 29 MB/s, cifratura+invio 15 MB/s, download 16 MB/s, zip 17 MB/s. Disco locale: RSS massimo 213 MB, container massimo 376 MB (la page cache del disco pesa nello zip); 27, 26, 30 e 26 MB/s. L'uso di RAM resta costante rispetto alla dimensione: i picchi dipendono dalle parti da 16 MB tenute in memoria e dal baseline di Node, non dal file. Il download da S3 è più lento (un GET a intervalli per blocco verso il bucket). Nelle misure della fase 6 sul disco locale: RSS 156 MB, container 482 MB.
