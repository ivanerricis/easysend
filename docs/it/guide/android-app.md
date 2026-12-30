# App Android

Una piccola app per Android mostra le pagine del tuo server EasySend e si occupa lei dell'upload, che così continua mentre usi altre app o a schermo spento.

Servono:

- **Android 10 o successivo**, con **Android System WebView** (o Chrome) aggiornato dal Play Store: è ciò che mostra le pagine.
- Un server raggiungibile in **HTTPS** con un certificato valido. L'app non si collega in HTTP semplice.
- **EasySend 0.9.0 o successivo** sul server, per l'upload in background e il menu Condividi. Vedi [Server meno recenti](#server-meno-recenti).

## Installazione

1. Sul telefono apri la [pagina della release](https://github.com/ivanerricis/easysend/releases/latest) e scarica `easysend-X.Y.Z.apk`.
2. Apri il file scaricato. La prima volta Android chiede di consentire al browser di installare app: consentilo, poi conferma l'installazione.

Il file `easysend-X.Y.Z.apk.sha256`, accanto all'APK, ne contiene il checksum, se vuoi verificare il download.

## Primo avvio

Scrivi l'indirizzo del tuo server, lo stesso che usi nel browser (per esempio `send.example.com`), tocca **Collega** e accedi come al solito.

## Inviare file

In **Invia file** scegli i file o una cartella e crea il link. L'upload procede in background con una notifica che ne mostra l'avanzamento; da Android 13 l'app chiede di mostrare le notifiche al primo upload, e carica anche se rifiuti. Senza rete aspetta e poi riprende. Se Android chiude l'app, l'upload riparte da solo. Dopo un riavvio del telefono, o se forzi l'arresto dell'app, riaprila: l'upload riprende dal punto in cui era. I file arrivati dal menu Condividi vanno però scelti di nuovo, perché Android ritira il permesso di leggerli.

### Solo con il Wi-Fi

Attiva **Altro → Profilo → Upload solo con il Wi-Fi** per non consumare i dati mobili (dalla versione 0.12.0 di server e app). Su rete mobile l'upload aspetta, la notifica e la pagina lo dicono, e riprende da solo quando torna il Wi-Fi. Per non aspettare, tocca **Usa anche la rete mobile** nella pagina dell'upload: spegne l'opzione. Un hotspot che Android considera a consumo vale come rete mobile. I download e le pagine non sono limitati.

### Richieste di file

L'upload in background vale anche per chi apre nell'app il link di una [richiesta di file](./receiving-files): l'invio prosegue in background, ma va finito entro 12 ore. L'app fa un invio alla volta.

## Aprire i link nell'app

I link del server si aprono nel browser. In fondo alle pagine di download, di «Ricevi file» e di accesso c'è **Apri nell'app EasySend**: tocca lì per continuare nell'app. Funziona solo con i link del server a cui l'app è collegata. Android non permette di farlo in automatico, perché ognuno ha il proprio server.

## Menu Condividi

Da qualsiasi app (galleria, file, registratore) seleziona i file, tocca **Condividi** e scegli **EasySend**: si apre **Invia file** con i file già in elenco. Se non hai effettuato l'accesso, fallo prima.

Potresti avere anche EasySend [installata da Chrome](./sending-files#dal-menu-condividi-di-android). Quella è l'app web, un'altra cosa: durante l'upload la sua pagina deve restare aperta, e nel menu Condividi compaiono due voci di nome EasySend. Tienine una sola.

## Scorciatoie dall'icona

Tieni premuta l'icona dell'app per andare subito a **Invia file**, **Ricevi file**, **Trasferimenti** o **Cambia server**. Trascina una voce sulla schermata Home per averla come icona a parte. Dalla versione 0.12.0 dell'app; prima c'era solo **Cambia server**.

## Impronta

Servono server e app alla versione 0.11.0 o successiva e un blocco schermo sul telefono.

**Accesso.** Dopo il primo accesso con la password apri **Altro → Profilo → Passkey** e aggiungine una. Da quel momento "Accedi con una passkey" chiede solo l'impronta, il volto o il PIN del telefono (su Android 10 solo impronta o volto). Il server può essere privato, ma gli serve un nome di dominio (non un indirizzo IP) e l'app deve essere collegata al suo indirizzo pubblico. La passkey:

- resta nell'app su quel telefono: non è condivisa con il browser né con altri telefoni, che ne vogliono una propria;
- si conserva quando esci dall'account e si elimina se disinstalli l'app o cambi server. In quel caso rimuovila dal profilo e aggiungine una nuova;
- può essere annullata da Android quando aggiungi una nuova impronta o togli il blocco schermo: accedi con la password e aggiungila di nuovo.

**Blocco dell'app.** Attiva **Altro → Profilo → Blocco dell'app** per farti chiedere impronta, volto o PIN del telefono quando apri l'app o ci torni dopo un minuto. Gli upload in corso continuano e la pagina è nascosta nelle app recenti. Su Android 12 e precedenti, con il blocco attivo, non si possono fare screenshot dell'app. Senza un blocco schermo sul telefono l'app si apre normalmente.

## Cambiare server

In uno di questi modi:

- **Altro → Cambia server**;
- **Cambia server** nella pagina di accesso;
- una pressione prolungata sull'icona dell'app, poi **Cambia server**.

Se c'è un upload in corso l'app chiede conferma, perché viene interrotto e dimenticato. Sul nuovo server devi accedere di nuovo.

## Aggiornamenti

Quando esce una nuova app, dopo l'aggiornamento del server compaiono un avviso in **Invia** e una voce in **Altro**. Indirizzo e sessione restano sempre.

**Dalla versione 0.12.0 dell'app** tocca **Aggiorna l'app**: scarica l'APK dalla pagina della release su GitHub, ne controlla checksum e firma e apre la conferma di Android. A fine installazione l'app si chiude: riaprila dall'icona. La prima volta Android ti chiede di consentire a EasySend di installare app: consentilo, torna indietro e tocca di nuovo **Aggiorna l'app**. Con un upload non finito l'aggiornamento non parte, perché lo interromperebbe.

**Con un'app precedente** l'avviso apre la pagina della release: scarica il nuovo APK e installalo sopra il vecchio. Fai così anche se l'aggiornamento dall'app non riesce.

## Server meno recenti

Con un server precedente alla 0.9.0 l'app si comporta come un browser: puoi caricare file, ma la pagina deve restare aperta. EasySend compare comunque nel menu Condividi, ma i file non arrivano: sceglili in **Invia file**. Mancano anche i pulsanti **Cambia server** dentro le pagine: usa la pressione prolungata sull'icona.

## Cosa non c'è

Niente Play Store, niente app per iOS, nessun aggiornamento senza la tua conferma.
