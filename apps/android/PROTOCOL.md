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

| Message                                                           | Meaning                                                                                                                                                                           |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{type:"hello", v:1, user:string}`                                | The send page is on screen. `user` is the id of who is signed in: an upload of someone else is forgotten. Answered with `state`. From now on this page gets `event` and `shared`. |
| `{type:"bye"}`                                                    | The send page is gone: no more `event` or `shared` until the next `hello`. A finished upload is forgotten.                                                                        |
| `{type:"pick", request:string, kind:"files"\|"folder"}`           | Opens the system picker. Always answered with `picked`.                                                                                                                           |
| `{type:"start", create:object, files:string[], chunkSize:number}` | Starts an upload. `create` is the body of `POST /api/transfers`, `files` are ids, in order. Ignored while another upload exists.                                                  |
| `{type:"pause"}` `{type:"resume"}`                                | As in the web runner.                                                                                                                                                             |
| `{type:"retry", files?:string[]}`                                 | After an error: sends what is missing. `files` replace, in order, the files with `needsPick` that are not uploaded.                                                               |
| `{type:"cancel"}`                                                 | Stops, deletes the draft from the server, forgets the upload.                                                                                                                     |
| `{type:"dismiss"}`                                                | The result (or an error without a draft) was seen: forget the upload. Pending shared files follow.                                                                                |
| `{type:"share", url:string, title?:string}`                       | Opens the system share sheet.                                                                                                                                                     |
| `{type:"theme", background:string, dark:boolean}`                 | `background` is `#rrggbb`: colours of the system bars.                                                                                                                            |
| `{type:"logout"}`                                                 | The session is over: stop the upload, delete everything the app keeps about it.                                                                                                   |
| `{type:"changeServer"}`                                           | Opens the screen that asks for the address.                                                                                                                                       |
| `{type:"saveText", name:string, text:string}`                     | Writes a `text/plain` file in Downloads. `text` of at most 100 KB; a longer one is ignored.                                                                                       |

## App to page

| Message                                                                 | Meaning                                                                                                                                                                                |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{type:"state", v:1, events:RunnerEvent[], shared:AppFile[]}`           | Answer to `hello`. `events`, applied to the initial state, give the upload as it is now; empty when there is none. `shared`: files that arrived from the Share menu, handed over once. |
| `{type:"event", event:RunnerEvent}`                                     | Something happened. `progress` at most every 100 ms per file.                                                                                                                          |
| `{type:"picked", request:string, files:AppFile[], unreadable:string[]}` | Answer to `pick`. Both empty when the person closed the picker.                                                                                                                        |
| `{type:"shared", files:AppFile[]}`                                      | Files shared while the send page is on screen and no upload exists.                                                                                                                    |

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
