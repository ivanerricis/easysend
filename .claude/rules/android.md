---
paths:
  - 'apps/android/**'
  - 'apps/web/src/lib/native-app.ts'
  - 'apps/web/src/features/upload/useNativeUploadSession.ts'
---

# App Android

- Progetto Gradle in `apps/android`, fuori dal workspace pnpm: `:engine` (Kotlin JVM senza Android: bozza, tus, `finalize`; test con MockWebServer) e `:app` (Activity, WebView, ponte, lavoro in background). `applicationId` `io.github.ivanerricis.easysend`, `minSdk` 29, `compileSdk` 37, JDK 21 con bytecode 17. Solo AndroidX `activity` e `webkit`, più OkHttp; `org.json` è quello di Android (`compileOnly` nel motore).
- Il ponte è `apps/android/PROTOCOL.md` (versione 1): cambiarlo significa aggiornare insieme documento, app e `native-app.ts`. `easysendApp` è iniettato solo per l'origine del server e solo il frame principale è ascoltato. Un messaggio sconosciuto si ignora da entrambe le parti; nel browser il ponte non c'è.
- L'upload è dell'app (bozza, tus, attesa della cifratura, `finalize`), la pagina lo mostra soltanto: prosegue senza pagina, activity o processo. Senza rete aspetta (non è un errore).
- In background: da Android 14 un job di trasferimento avviato dall'utente, prima un servizio in primo piano `dataSync` con wake lock e Wi-Fi lock. I permessi di lettura temporanei viaggiano nella `ClipData`, quelli dei file scelti sono persistenti.
- I permessi dei file condivisi si perdono con il riavvio o l'arresto forzato: la pagina li fa scegliere di nuovo. Un file riscelto riprende dal suo offset solo con stesso nome, dimensione e data al secondo (selettore e menu Condividi danno precisioni diverse; data assente = si ricomincia da zero).
- `hello` porta l'utente: un upload di un altro account si elimina. Un upload finito si dimentica su `bye` o quando arrivano nuovi file condivisi.
- Un solo upload alla volta, dell'account o di una richiesta (`/r/<token>`, `UploadRequest.request`, senza account, `X-Submission-Token` su ogni chiamata). I comandi di una pagina e il logout non toccano l'upload dell'altra: `state.busy` fa mostrare l'avviso. `/r/` usa l'app solo se lo user agent ha la versione (la 0.9.0 cancellerebbe l'upload dell'account). A processo chiuso l'app riapre la pagina della richiesta.
- Link: App Links verificati impossibili con un server per utente (provato su Android 16: il filtro https con host jolly non si può nemmeno attivare a mano). Le pagine `/login`, `/d/`, `/r/` mostrano «Apri nell'app» (`OpenInAppLink`, `intent:` con il package); l'app apre solo il proprio server e mai `/api` (`PagePolicy.isLinkable`).
- La sessione è quella della WebView: `SessionCookieJar` la usa per OkHttp, e i cookie vanno scritti con `CookieManager.flush()` (pausa, fine pagina, avvio upload), altrimenti un processo chiuso perde l'accesso.
- Il server conta ogni GET di un download pubblico: prima una HEAD (non contata) per nome ed esito, poi una sola GET con `DownloadManager`.
- Solo HTTPS (`network_security_config`); solo le build di debug ammettono `http://localhost`. Le altre origini si aprono fuori dall'app. Nessun backup dei dati dell'app.
- Cambio del server: si dimentica tutto del precedente (upload, cookie, storage web, passkey).
- Passkey nell'app (`auth/`): l'app fa da autenticatore delle proprie pagine, con una chiave ES256 nel Keystore usabile solo dopo `BiometricPrompt` (`CryptoObject`); server invariato. Scartato Credential Manager: richiede `assetlinks.json` letto da Google su ogni server (niente server privati), l'origine `android:apk-key-hash` e due librerie. L'origine firmata è quella caricata dall'app, mai una detta dalla pagina. Una per account e server; il logout la conserva. Android 10: solo biometria forte, perché `CryptoObject` non accetta il PIN prima dell'API 30.
- Blocco dell'app (`AppLock`): stato nel processo (un processo nuovo è bloccato, un'activity ricreata no), richiesto dopo 1 minuto fuori dall'app. Si attiva e disattiva solo dopo la verifica nativa; senza blocco schermo sul telefono non vale. La visibilità di pagina, errore e blocco si decide solo in `showPanels`. Anteprima nascosta nelle app recenti (`FLAG_SECURE` prima di Android 13).
- `versionName` viene dal `package.json` di root (release-please); `versionCode` = major×10000 + minor×100 + patch (minor e patch sotto 100).
- Avviso di app nuova: l'app aggiunge `EasySendApp/<versione>` allo user agent delle pagine; il sito lo confronta con `APP_CHANGED_IN` (`native-app.ts`), cioè l'ultima versione in cui l'app è cambiata davvero. A ogni modifica dell'app portarla alla prossima release: così una release del solo sito non chiede di reinstallare l'APK.
- Firma: `ANDROID_KEYSTORE_FILE`, `ANDROID_KEYSTORE_PASSWORD` (una per store e chiave) e `ANDROID_KEY_ALIAS`; senza, l'APK di release esce non firmato. Il keystore non sta mai nel repository: perderlo impedisce di aggiornare le app installate.
- CI: `android.yml` (non obbligatorio) su `apps/android/**`; il job `android-apk` di `release-please.yml` firma dal tag, senza cache, e allega `easysend-X.Y.Z.apk` con il suo `.sha256` (non in `SHA256SUMS`, che serve a `deploy.sh`).
- Con un server precedente al ponte (prima della 0.9.0) valgono solo le pagine web: upload con pagina aperta, i file del menu Condividi non arrivano.
