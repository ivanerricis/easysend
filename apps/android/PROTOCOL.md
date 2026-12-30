# Bridge between the web app and the Android app

The app shows the pages of the server in a WebView. `WebViewCompat.addWebMessageListener` injects the
object `easysendApp` before any script runs, only for the origin of the server; messages that do not
come from the main frame are ignored. Every message is one JSON object in a string with a `type`.

The user agent of the pages ends with `EasySendApp/<version>` (from 0.10.0): the page compares it with
`APP_CHANGED_IN` and offers the download of a newer app.

Version 1. A page that does not know a message ignores it, and so does the app.

The app owns the whole upload: it creates the draft, sends the files with tus, waits for the
encryption and calls `finalize`. The page only shows it. It goes on when the page, the activity or
the process is gone.

## Data

```ts
/** A file the page cannot read, only name. `id` is opaque, given by the app. */
interface AppFile {
  id: string;
  name: string;
  size: number; // bytes
  type: string; // MIME type, "" when unknown
  lastModified: number; // ms, 0 when unknown
  path: string; // folder inside the transfer, "" for loose files, "/" as separator
}
/** Same fields as `ApiError`. No answer from the server: status 0, code SERVICE_UNAVAILABLE. */
interface AppError {
  status: number;
  code: string; // ErrorCode of packages/shared
  message: string;
  requestId?: string;
  details?: Record<string, unknown>;
}
```

`RunnerEvent` is the type of `apps/web/src/features/upload/types.ts`, with `error` as an `AppError`.
`done.result` is the `TransferDetail` answered by `finalize`.

## Page to app

| Message                                                                                      | Meaning                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `{type:"hello", v:1, user:string}`                                                           | The send page is on screen. `user` is the id of who is signed in: an upload of someone else is forgotten. Answered with `state`. From now on this page gets `event` and `shared`.                      |
| `{type:"hello", v:2, request:string}`                                                        | From 0.10.0. The page of the upload request `/r/<request>` is on screen; no account is involved. Then as above, without `shared`.                                                                      |
| `{type:"bye"}`                                                                               | The send page is gone: no more `event` or `shared` until the next `hello`. A finished upload is forgotten.                                                                                             |
| `{type:"pick", request:string, kind:"files"\|"folder"}`                                      | Opens the system picker. Always answered with `picked`.                                                                                                                                                |
| `{type:"start", create:object, files:string[], chunkSize:number}`                            | Starts an upload. `create` is the body of `POST /api/transfers`, `files` are ids, in order. Ignored while another upload exists.                                                                       |
| `{type:"start", submission:{request:string, body:object}, files:string[], chunkSize:number}` | From 0.10.0, after `hello` v 2. `body` is the one of `POST /api/r/<request>/submissions`.                                                                                                              |
| `{type:"pause"}` `{type:"resume"}`                                                           | As in the web runner.                                                                                                                                                                                  |
| `{type:"retry", files?:string[]}`                                                            | After an error: sends what is missing. `files` replace, in order, the files with `needsPick` that are not uploaded.                                                                                    |
| `{type:"cancel"}`                                                                            | Stops, deletes the draft from the server, forgets the upload.                                                                                                                                          |
| `{type:"dismiss"}`                                                                           | The result (or an error without a draft) was seen: forget the upload. Pending shared files follow.                                                                                                     |
| `{type:"share", url:string, title?:string}`                                                  | Opens the system share sheet.                                                                                                                                                                          |
| `{type:"theme", background:string, dark:boolean}`                                            | `background` is `#rrggbb`: colours of the system bars.                                                                                                                                                 |
| `{type:"logout"}`                                                                            | The session is over: stop the upload, delete everything the app keeps about it.                                                                                                                        |
| `{type:"changeServer"}`                                                                      | Opens the screen that asks for the address.                                                                                                                                                            |
| `{type:"saveText", name:string, text:string}`                                                | Writes a `text/plain` file in Downloads. `text` of at most 100 KB; a longer one is ignored.                                                                                                            |
| `{type:"passkeyCreate", request:string, options:object}`                                     | From 0.11.0. Makes a passkey in the app; `options` as in `PublicKeyCredentialCreationOptionsJSON`. Always answered with `passkey`.                                                                     |
| `{type:"passkeyGet", request:string, options:object}`                                        | From 0.11.0. Signs in with a passkey of the app; `options` as in `PublicKeyCredentialRequestOptionsJSON`. Always answered with `passkey`.                                                              |
| `{type:"passkeyForget", credentialId:string}`                                                | From 0.11.0. The passkey was removed from the account, or the server refused to register it: delete its key. Never after a refused sign in, which has other causes too.                                |
| `{type:"lock", enable?:boolean}`                                                             | From 0.11.0. Asks for the state of the app lock; `enable` changes it first, after the app has checked who is holding the phone. Answered with `lock`.                                                  |
| `{type:"wifi", enable?:boolean}`                                                             | From 0.12.0. Asks for the state of "only over Wi-Fi", now and at every change until the page is gone; `enable` changes it first. Answered with `wifi`.                                                 |
| `{type:"update"}`                                                                            | From 0.12.0. Downloads the latest release of the project and opens the installer. Nothing else is read from the message: the app knows where the releases are. Answered with `update`, more than once. |

## App to page

| Message                                                                 | Meaning                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{type:"state", v:1, events:RunnerEvent[], shared:AppFile[]}`           | Answer to `hello`. `events`, applied to the initial state, give the upload as it is now; empty when there is none. `shared`: files that arrived from the Share menu, handed over once.                                     |
| `busy` in `state`: `{request: string \| null}`                          | From 0.10.0. The upload that exists is of the other page (an upload request, or the send page when null): `events` is empty and `start` is ignored. A new `state` follows when it is over.                                 |
| `{type:"event", event:RunnerEvent}`                                     | Something happened. `progress` at most every 100 ms per file.                                                                                                                                                              |
| `{type:"picked", request:string, files:AppFile[], unreadable:string[]}` | Answer to `pick`. Both empty when the person closed the picker.                                                                                                                                                            |
| `{type:"shared", files:AppFile[]}`                                      | Files shared while the send page is on screen and no upload exists.                                                                                                                                                        |
| `{type:"passkey", request:string, credential?:object, error?:string}`   | Answer to `passkeyCreate` and `passkeyGet`: the credential in the JSON form of WebAuthn, or `error`: `cancelled`, `duplicate`, `address`, `none` (no passkey for this server), `unavailable` (no screen lock), `other`.    |
| `{type:"lock", available:boolean, enabled:boolean}`                     | State of the app lock. Not `available` without a screen lock on the phone.                                                                                                                                                 |
| `{type:"wifi", enabled:boolean, waiting:boolean}`                       | `waiting`: enabled, and the network is metered. The bytes of the files wait; the phase of the upload does not change.                                                                                                      |
| `{type:"update", state:string}`                                         | `downloading`, then `confirming` (the system asks the person) or an end: `cancelled`, `busy` (an upload is not over), `permission` (the settings to allow it are open), `current` (no newer release), `network`, `failed`. |

## Upload requests

There is one upload at a time, of the account or for an upload request (`/r/<token>`).

- 0.9.0 does not know these messages and would clear the upload of the account, so the page uses them
  only when the user agent has the version. They are made to be refused by 0.9.0: another `v`, no
  `create`. Without them the page uploads by itself.
- `submissions.create` answers a token good for 12 hours, sent as `X-Submission-Token` on every call,
  tus included. When it is over the upload ends with `TRANSFER_NOT_FOUND` and has to start again.
- `done.result` is the answer of `submissions.finalize`: `{transferId, fileCount, totalBytes}`.
- `pause`, `resume`, `retry`, `cancel`, `dismiss` and `bye` only touch the upload of the page that
  sends them. `hello` of another user and `logout` do not touch an upload for a request.

## Passkeys

The WebView has no WebAuthn, and the one Android can add needs every server to be public and known to Google. So the app is the authenticator of its own pages: an ES256 key in the Android Keystore, unlocked by fingerprint, face or PIN for each signature, and answers in the format of WebAuthn (no attestation, counter 0). The server treats them as any other passkey.

- The origin in the signed data is the one the app has loaded, never one sent by the page; an `rp.id` other than its host is refused with `address`.
- One passkey for each account of a server. The logout keeps them, a change of server deletes them.

## Links

`easysend://open?u=<address>` opens a page of the server in the app. Pages reached from a link show it
in the browsers of Android as an `intent:` address with the package of the app, and the release page
as a fallback. The app opens only addresses of its own server, never under `/api`. Android App Links
cannot do this: they need the host in the manifest, and every person has their own server.

`u` can also be a path (`easysend://open?u=/transfers`): a page of the server the app is connected to.
The shortcuts of the icon use it.

## Rules

- The events are those of `runner.ts`, in the same order: `files`, `phase creating`, `transfer`,
  `phase uploading`, `fileStatus`/`progress`, `phase processing`, `phase finalizing`, `done`.
- A file the app cannot open any more makes its `fileStatus` `error`, and the `files` event of the
  next `state` marks it `needsPick`; the error has code `UPLOAD_FAILED`, status 0 and
  `details: { needsPick: number[] }` (indexes). The page marks those files itself on a live `event`.
- Without a network the app waits and tries again: it is not an error, and the phase does not change.
- `UNAUTHENTICATED` stops the upload with an error. After the login the page finds it with `hello`
  and offers "Retry".
- The ids of the files stay valid until `logout` or the end of the process: after `cancel` the form
  still has the files and can start again.
- Files shared while an upload exists wait until it is over. If it is already done, its result makes
  room for them: a page on screen gets a new `state`, which replaces what it shows.
