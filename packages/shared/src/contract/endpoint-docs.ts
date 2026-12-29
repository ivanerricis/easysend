/** Text of an endpoint in `docs/api.md`. */
export interface EndpointDoc {
  summary: string;
  notes?: string;
}

const OWNER_NOTE =
  'Available to the owner and to admins; any other user receives 404 `TRANSFER_NOT_FOUND`.';

const REQUEST_OWNER_NOTE =
  'Available to the owner only; any other user (admins included) receives 404 `REQUEST_NOT_FOUND`.';

/**
 * Documentation of every endpoint, by id (a test keeps it complete). Apart from `endpoints`,
 * which the web app bundles: only the renderer of `docs/api.md` may import this file.
 */
export const ENDPOINT_DOCS: Readonly<Record<string, EndpointDoc>> = {
  'health.check': {
    summary: 'Liveness and readiness probe',
    notes:
      'Answers 503 when the database check fails; the body is then the same health body with `db` set to the failure. nginx also exposes the alias `/health`.',
  },
  'setup.status': { summary: 'Setup progress (resumable wizard)' },
  'setup.code': {
    summary: 'Verify the one-time setup code printed in the API logs',
    notes:
      'The code is printed in the logs at startup (also in local mode) and is valid for `SETUP_CODE_TTL_MINUTES`. On success the `es_setup` cookie authorises the other setup endpoints.',
  },
  'setup.admin': {
    summary: 'Start admin creation: returns the TOTP secret to enrol',
    notes:
      'Nothing is created yet: email, password hash and TOTP secret are kept as a pending enrolment (secret stored encrypted). The QR code is rendered by the client from `otpauthUri`; `secret` is the plain-text alternative. Calling it again replaces the pending enrolment. `displayName` is optional and trimmed. `CONFLICT` when an admin already exists (for example one created locally with the CLI): the step is already done.',
  },
  'setup.adminVerify': {
    summary: 'Confirm the first TOTP code: creates the admin and opens a session',
    notes:
      'Recovery codes are returned only here and never again. `CONFLICT` means there is no pending enrolment (call `POST /api/setup/admin` first) or the admin already exists.',
  },
  'setup.smtpGet': {
    summary: 'Suggested SMTP values and verification state',
    notes:
      'In local mode the suggestion is Mailpit (host `mailpit`, port 1025, no TLS, no authentication). The password is never returned.',
  },
  'setup.smtpTest': {
    summary: 'Send a test email to the admin address',
    notes:
      'Requires the admin to exist (`CONFLICT` otherwise). On success the exact settings are remembered as verified until saved with `PUT /api/setup/smtp`.',
  },
  'setup.smtpSave': {
    summary: 'Save the verified SMTP settings',
    notes:
      'Fails with `SMTP_NOT_VERIFIED` unless the same settings passed a test. The password is stored encrypted.',
  },
  'setup.cloudflare': {
    summary: 'Create the Cloudflare tunnel and DNS record',
    notes:
      'The API token is used for this request only and is never stored or logged. The tunnel token is written to `SHARED_DIR/tunnel-token` for the cloudflared container. The step can be retried after an error. In local mode it answers 409 `NOT_APPLICABLE_IN_LOCAL_MODE` and the wizard skips it.',
  },
  'setup.storage': {
    summary: 'Current file storage configuration',
    notes:
      'Optional wizard step. The first start imports the S3 variables of the `.env` file, if any, otherwise the driver is `local`. The secret key is never returned (`hasSecret` only). `usage` is all zeros and `locked` is empty during the setup.',
  },
  'setup.storageTest': {
    summary: 'Test an S3 configuration (write, read a range, delete a probe object)',
    notes:
      'On success the exact settings are remembered as verified (30 minutes) until saved with `PUT /api/setup/storage`. `secretAccessKey` omitted = use the stored one. At most 10 per hour.',
  },
  'setup.storageSave': {
    summary: 'Save the file storage configuration',
    notes:
      'Driver `local` needs no test. Driver `s3` fails with `STORAGE_NOT_VERIFIED` unless the same settings passed a test. The secret key is stored encrypted. Audited as `setup.storage_saved`. The step never blocks `POST /api/setup/complete` (it counts as done with the local driver).',
  },
  'setup.general': {
    summary: 'Save the general settings',
    notes:
      'Writes the general settings (disk reserve, chunk size, default language) and the instance name and default theme of the appearance settings.',
  },
  'setup.complete': {
    summary: 'Complete the setup (one time only)',
    notes:
      '`CONFLICT` with `details.missing` (list of step names) when a required step is not done: `admin`, `smtp`, `cloudflare` (production only), `general`. After completion every setup endpoint answers 409 `SETUP_ALREADY_COMPLETED` and the `es_setup` cookie is cleared.',
  },
  'auth.csrf': { summary: 'Get a CSRF token (works before login)' },
  'auth.session': {
    summary: 'Current session state',
    notes: 'Never an error for anonymous callers: returns `{ authenticated: false }`.',
  },
  'auth.login': {
    summary: 'Log in with email and password',
    notes:
      '`status: "ok"` opens a full session. `mfa_required` opens an `mfa-pending` session: continue with `POST /api/auth/login/2fa` or `/recovery`. `mfa_setup_required` (admin whose 2FA was reset) opens an `mfa-pending` session: continue with `POST /api/auth/login/2fa-setup`. Failed logins are rate limited and block the account temporarily (`ACCOUNT_LOCKED`).',
  },
  'auth.login2fa': {
    summary: 'Second step: verify a TOTP code',
    notes: 'Promotes the `mfa-pending` session to a full session (new session id, new CSRF token).',
  },
  'auth.loginRecovery': {
    summary: 'Second step: use a one-time recovery code',
    notes: 'The code is consumed. `recoveryCodesLeft` tells how many remain.',
  },
  'auth.login2faSetup': {
    summary: 'Forced enrolment: get a new TOTP secret',
    notes:
      'Only for sessions opened with `status: "mfa_setup_required"` (admin whose 2FA was reset by another admin).',
  },
  'auth.login2faSetupVerify': {
    summary: 'Forced enrolment: confirm the first code and finish the login',
    notes: 'Enables 2FA, returns the recovery codes once and promotes the session to a full one.',
  },
  'auth.passkeyOptions': {
    summary: 'Start a login with a passkey',
    notes: 'Challenge valid for 5 minutes, bound to the `es_passkey` cookie. Names no account.',
  },
  'auth.passkeyLogin': {
    summary: 'Log in with a passkey',
    notes:
      'Replaces the password and the second factor: the device must verify the person (fingerprint, face, PIN).',
  },
  'auth.logout': {
    summary: 'Log out and destroy the session',
    notes: 'Also ends a pending (mfa-pending) login.',
  },
  'auth.passwordResetRequest': {
    summary: 'Ask for a password reset link by email',
    notes:
      'Always 202, whether or not the email exists. The link is one-time and valid `PASSWORD_RESET_TTL_MINUTES` (default 30); only its hash is stored.',
  },
  'auth.passwordResetConfirm': {
    summary: 'Set a new password with the emailed token',
    notes:
      'Invalidates every session of the user. 2FA stays enabled: the user still needs the second factor at the next login.',
  },
  'me.get': { summary: 'Current user with quota and usage' },
  'me.update': {
    summary: 'Update display name, language and theme preference',
    notes:
      'At least one field is required. `displayName` is trimmed (1 to 80 characters); `null` clears it.',
  },
  'me.password': {
    summary: 'Change password',
    notes: 'Invalidates all the other sessions of the user.',
  },
  'me.2faSetup': {
    summary: 'Start TOTP enrolment: returns the secret',
    notes:
      'Requires the password. `CONFLICT` when 2FA is already enabled. The secret becomes active only after `enable`.',
  },
  'me.2faEnable': {
    summary: 'Confirm the first code and enable 2FA',
    notes: 'Returns the recovery codes once. `CONFLICT` when there is no pending enrolment.',
  },
  'me.2faDisable': {
    summary: 'Disable 2FA (not allowed for admins)',
    notes: 'Requires the password and a current TOTP code.',
  },
  'me.recoveryCodes': {
    summary: 'Regenerate the recovery codes',
    notes: 'Replaces all the previous codes. `CONFLICT` when 2FA is not enabled.',
  },
  'me.passkeys': { summary: 'List the own passkeys' },
  'me.passkeyOptions': {
    summary: 'Start adding a passkey',
    notes: 'Requires the password, and a current TOTP code when 2FA is on.',
  },
  'me.createPasskey': {
    summary: 'Add a passkey',
    notes: 'At most 10 for each user. Same session and within 5 minutes of `me.passkeyOptions`.',
  },
  'me.deletePasskey': { summary: 'Remove a passkey' },
  'me.recipients': {
    summary: 'Addresses the user sent files to, most recent first',
    notes: 'At most 50. An address is added when a transfer is sent to it by email.',
  },
  'me.forgetRecipient': {
    summary: 'Stop suggesting an address',
    notes: 'Not an error when it is not in the list.',
  },
  'me.config': { summary: 'Upload limits and options for the transfer form' },
  'users.list': {
    summary: 'List users',
    notes: '`q` matches the email (substring, case-insensitive).',
  },
  'users.create': {
    summary: 'Create a user',
    notes:
      'If `password` is omitted the user receives a welcome email with a one-time link to set it. `displayName` is optional and trimmed. There is no public registration.',
  },
  'users.get': { summary: 'Get one user' },
  'users.update': {
    summary: 'Change role, quota, disabled flag, language or display name',
    notes:
      'The quota is changed only here: `quotaBytes: null` removes it. Demoting or disabling the last active admin answers `LAST_ADMIN`. Disabling a user destroys their sessions. `displayName` is trimmed; `null` clears it. At least one field is required.',
  },
  'users.reset2fa': {
    summary: 'Reset the 2FA of a user (lost device)',
    notes:
      'Removes the TOTP secret and recovery codes and destroys the sessions. A regular user can log in with the password only (and enable 2FA again); an admin must enrol 2FA again at the next login (`mfa_setup_required`). Resetting your own 2FA is not allowed (`CONFLICT`).',
  },
  'users.delete': {
    summary: 'Delete a user and delete or reassign their transfers',
    notes:
      '`transfers=delete` removes every transfer and file of the user; `transfers=reassign` moves them to `reassignTo` (required in that case, must be an existing user other than the deleted one, otherwise `USER_NOT_FOUND`). Deleting yourself is not allowed (`CONFLICT`); deleting the last admin answers `LAST_ADMIN`.',
  },
  'transfers.create': {
    summary: 'Create a draft transfer',
    notes:
      'Creates the transfer in status `uploading` (a draft). Next: upload the files with tus passing `transferId` in the metadata, then call `finalize`. Rules: `mode=email` needs 1..20 unique `recipients`; `mode=link` forbids recipients. `expiresIn` is one of `3d`, `1w`, `1m`. The password is stored only as a strong hash. Drafts left without activity for `INCOMPLETE_UPLOAD_TTL_HOURS` (default 24) are removed with their incomplete uploads by the cleanup job. Expired and revoked transfers are deleted (files and rows) by the hourly cleanup, after which the link answers `TRANSFER_NOT_FOUND`.',
  },
  'transfers.finalize': {
    summary: 'Activate a draft: make the link valid and send the emails',
    notes: `Needs at least one completed file, no upload in progress and no \`aborted\` one. The expiry is counted from the moment of finalization. In email mode the recipients are notified (see \`recipients[].notifiedAt\`); the answer waits at most 10 seconds for the emails, which then go on in the background. Idempotent: on an active transfer it returns the transfer and sends nothing. ${OWNER_NOTE}`,
  },
  'transfers.list': {
    summary: 'List your transfers',
    notes:
      'Newest first. `q` matches title and recipient emails. An `active` transfer whose expiry has passed is reported as `expired` even before the cleanup job runs.',
  },
  'transfers.get': {
    summary: 'Transfer details with files, recipients and uploads',
    notes: OWNER_NOTE,
  },
  'transfers.update': {
    summary: 'Edit title, message, expiry, download limit or password',
    notes: `\`expiresIn\` is counted from now. \`password\` sets or replaces the password, \`removePassword: true\` removes it (mutually exclusive). \`maxDownloads: null\` removes the limit. At least one field is required. ${OWNER_NOTE}`,
  },
  'transfers.revoke': {
    summary: 'Revoke the link',
    notes: `The link stops working immediately; files are removed by the cleanup job. Idempotent for already revoked transfers; a draft cannot be revoked (\`TRANSFER_NOT_UPLOADABLE\`): delete it instead. ${OWNER_NOTE}`,
  },
  'transfers.resend': {
    summary: 'Send the notification email again (email mode)',
    notes: `\`CONFLICT\` when the transfer is in link mode or still a draft. The answer waits at most 10 seconds for the emails, which then go on in the background. ${OWNER_NOTE}`,
  },
  'transfers.delete': {
    summary: 'Delete a transfer (or abort a draft)',
    notes: `Removes files, recipients and logs; aborts pending uploads of a draft; releases the quota. Files on disk are deleted by code with retry. ${OWNER_NOTE}`,
  },
  'transfers.deleteFile': {
    summary: 'Remove a file from a draft',
    notes: `Only while the transfer is a draft. ${OWNER_NOTE}`,
  },
  'transfers.downloads': {
    summary: 'Download log of a transfer',
    notes: `Newest first. IP addresses are stored only as hashes and never returned. Entries are kept \`LOG_RETENTION_DAYS\` (90). ${OWNER_NOTE}`,
  },
  'transfers.adminList': {
    summary: 'List the transfers of all users',
    notes:
      'Admins manage a transfer of another user with the regular `/api/transfers/:id` endpoints (edit expiry, revoke, delete).',
  },
  'requests.list': {
    summary: 'List your upload requests',
    notes:
      'Newest first. `q` matches the title. An `active` request whose expiry has passed is reported as `expired` even before the cleanup job runs.',
  },
  'requests.create': {
    summary: 'Create an upload request',
    notes:
      'Returns the link `shareUrl` (`<PUBLIC_URL>/r/<token>`), through which anyone can send files to the owner without an account. `expiresIn` (`3d`, `1w`, `1m`) is the validity of the link and also the lifetime of each received transfer, counted from the moment its submission is finalized. `maxTotalBytes` and `maxSubmissions` are optional limits (`null` or omitted for none). `requireName` and `requireEmail` default to false. The password is stored only as a strong hash.',
  },
  'requests.get': {
    summary: 'Upload request details with the received transfers',
    notes: REQUEST_OWNER_NOTE,
  },
  'requests.update': {
    summary: 'Edit title, instructions, expiry, password, limits or required fields',
    notes: `\`expiresIn\` is counted from now. \`password\` sets or replaces the password, \`removePassword: true\` removes it (mutually exclusive). \`maxTotalBytes\` and \`maxSubmissions\` accept \`null\` to remove the limit. At least one field is required. ${REQUEST_OWNER_NOTE}`,
  },
  'requests.revoke': {
    summary: 'Revoke the link',
    notes: `The link stops accepting uploads immediately; submissions in progress are deleted, which frees the space they had reserved, and new ones are refused with \`REQUEST_REVOKED\`. Transfers already received are kept. Idempotent. ${REQUEST_OWNER_NOTE}`,
  },
  'requests.delete': {
    summary: 'Delete an upload request',
    notes: `Transfers already received are kept (their \`uploadRequestId\` becomes null); drafts of submissions in progress are removed. ${REQUEST_OWNER_NOTE}`,
  },
  'submissions.info': {
    summary: 'Public information of an upload request',
    notes:
      'No account is needed. Password-protected requests answer `{ locked: true }` (no title or instructions) until unlocked with a valid `es_ru` cookie. When `ownerName` is null the client shows the instance name (from `GET /api/public/settings`). The owner email is never exposed. `remainingBytes` is null when the request has no total limit.',
  },
  'submissions.unlock': {
    summary: 'Unlock a password-protected upload request',
    notes:
      'Wrong attempts are rate limited per request and IP. On a request without password it answers 204 without a cookie. Needs the pre-login CSRF token (`GET /api/auth/csrf`).',
  },
  'submissions.create': {
    summary: 'Start a submission (creates a draft transfer for the owner)',
    notes:
      '`name` and `email` are mandatory when the request says so (`VALIDATION_ERROR` otherwise). Counts toward `maxSubmissions` only when finalized, but is refused with `REQUEST_FULL` once the limit is reached. The draft belongs to the request owner (quota, cleanup). Next: upload the files with tus passing `transferId` in the metadata and the `X-Submission-Token` header (no session needed), then call `finalize`. Needs the pre-login CSRF token.',
  },
  'submissions.get': {
    summary: 'State of a submission (polled while files are processed)',
    notes:
      'Authorized by the `X-Submission-Token` header, which must belong to this transfer and request; anything else answers 404.',
  },
  'submissions.finalize': {
    summary: 'Complete the submission and notify the owner',
    notes:
      'Needs at least one completed file, no upload in progress and no `aborted` one. Activates the received transfer (its expiry is the request duration counted from now), updates the request counters and emails the owner. Needs the pre-login CSRF token.',
  },
  'submissions.cancel': {
    summary: 'Cancel a submission that is not finalized',
    notes:
      'Removes the draft and its uploads. A finalized submission cannot be cancelled by the uploader (`TRANSFER_NOT_UPLOADABLE`). Needs the pre-login CSRF token.',
  },
  'uploads.options': {
    summary: 'tus: server capabilities',
    notes: 'See the tus protocol section.',
  },
  'uploads.create': {
    summary: 'tus: create an upload for a file of a draft transfer',
    notes: 'See the tus protocol section for the metadata schema and the hook error mapping.',
  },
  'uploads.head': { summary: 'tus: read the current offset (resume)' },
  'uploads.patch': {
    summary: 'tus: send a chunk',
    notes:
      'The PATCH carrying the last byte answers 204 immediately; hashing and encryption run afterwards (upload status `processing`, see the tus protocol section).',
  },
  'uploads.delete': { summary: 'tus: abort an upload (termination)' },
  'downloads.info': {
    summary: 'Public information of a transfer',
    notes:
      'No account is needed. Password-protected links answer `{ locked: true }` (no file names, sizes or sender) until unlocked with a valid `es_dl` cookie. Expiry is checked on every request. When `senderName` is null the client shows the instance name (from `GET /api/public/settings`). The owner email is never exposed.',
  },
  'downloads.unlock': {
    summary: 'Unlock a password-protected link',
    notes:
      'Wrong attempts are rate limited per link and IP. On a link without password it answers 204 without a cookie. Because the cookie is scoped to the link path, plain `<a href>` links to the file and zip endpoints work.',
  },
  'downloads.file': {
    summary: 'Download one file (streamed, Range supported)',
    notes:
      'Answers 200 for a full response and 206 for a satisfiable `Range`. The file is decrypted on the fly in streaming with constant memory. Counting: a request starting at byte 0 counts as one download (see decisions); a request starting later is a free resume only with a valid `es_dlr` cookie for this file, otherwise it counts too. When the download limit is reached every request is refused, including Range requests (`DOWNLOAD_LIMIT_REACHED`). Files are always served as attachments with `application/octet-stream`.',
  },
  'downloads.zip': {
    summary: 'Download all files (or a selection) as a zip stream',
    notes:
      'The zip is generated on the fly (decryption in streaming, nothing written to disk, constant memory). Entries are stored without compression (ZIP64 when needed), so the total size is known in advance. To take only some files use `selection`: one bit per file in the order of `downloads.info` (lowest bit of the first byte = first file), as unpadded base64url. `fileIds`, a comma-separated list of file ids, suits short lists only. An unknown id, or a selection made for another number of files, answers `FILE_NOT_FOUND`. `Content-Length` is sent; `Range` is still not supported. One zip request counts as one download.',
  },
  'admin.storage': {
    summary: 'Disk usage and per-user storage',
    notes:
      'In local mode the free space is the one of the Docker Desktop virtual disk, not of the PC. `disk` is the filesystem that holds the storage folder (with DATA_PATH set, the disk of that host folder). `dataLocation.hostPath` is the host folder configured with DATA_PATH, or null for the default Docker volume.',
  },
  'admin.tunnelGet': { summary: 'Domain and Cloudflare tunnel status' },
  'admin.tunnelSet': {
    summary: 'Configure or change the domain and tunnel',
    notes:
      'Same logic and schema as `POST /api/setup/cloudflare`, usable after the setup. The API token is not stored. In local mode it answers 409 `NOT_APPLICABLE_IN_LOCAL_MODE`.',
  },
  'admin.updates': {
    summary: 'Is a newer release available?',
    notes:
      'Asks the GitHub releases API for the latest published release, only when an admin calls this endpoint (no background job) and only when the `updateCheck` setting is on. A success is cached for 24 hours and a failure for 1 hour; `refresh=true` skips the success cache (at most 10 per hour). The request carries no data of the instance, only a `User-Agent` with the running version. The list endpoint of the GitHub releases API is read (30 releases); drafts, pre-releases and tags that are not `X.Y.Z` are ignored. `availableVersions` lists the releases newer than the running version, newest first (at most 30, `releaseUrl` always https); it is `[]` when the check is disabled, when GitHub was never read or when the running version is not a release number. A network error or an invalid answer is not an HTTP error: the response is 200 with `status: "unavailable"` and the releases of the last check that worked, if any (`checkedAt` is the time of the failed one). When the running version is not a release number (e.g. `0.0.0-dev`), `updateAvailable` is always false.',
  },
  'admin.updateRun': {
    summary: 'State of the one-click update',
    notes:
      'Reads the file protocol shared with the host update runner (folder `UPDATE_DIR`, default `/updates`, a bind mount of `$EASYSEND_DIR/updates`). `runner` is `installed` when `runner.json` is valid, `missing` otherwise and `local` when `APP_MODE=local` (the update is not available there). `pending` is the request file written by the API and not yet taken over by the runner; it is `stale` after 2 minutes without a `status.json` of the same id (the runner is not picking it up). `run` is the validated `status.json` written by the runner (`state`: running, succeeded, rolled_back, failed; `step`; `error`), or null when it is missing, larger than 4 KiB or invalid. Only validated fields are returned. After a successful update the API restarts: the client should poll this endpoint until it answers again.',
  },
  'admin.updateStart': {
    summary: 'Start the one-click update',
    notes:
      'Does not update anything itself: it writes the file `request` (atomic rename, mode 640) in `UPDATE_DIR` with exactly `id=<32 hex>\\nversion=<X.Y.Z>\\nrequestedAt=<unix seconds>\\n`, which a systemd unit on the host picks up. There is no Docker socket in any container. Checks in this order: local mode (409 `NOT_APPLICABLE_IN_LOCAL_MODE`), runner not installed (409 `UPDATE_RUNNER_MISSING`), a request younger than 2 minutes still waiting or a `status.json` in state `running` updated in the last 45 minutes (409 `UPDATE_IN_PROGRESS`; an older pending request is replaced), and `version` not being a published release newer than the running one (422 `UPDATE_VERSION_NOT_AVAILABLE`, GitHub is asked again once if the version is not in the cached list). Downgrades and the current version are refused. Answers 202 with the request. The runner validates the request again before touching anything. At most 5 per hour. Audited as `system.update_requested`.',
  },
  'settings.public': {
    summary: 'Public settings: appearance, branding images, setup state',
    notes:
      'Used by every page (including login and download) to apply the theme, colours, radius, font and logos.',
  },
  'settings.asset': {
    summary: 'Branding image',
    notes: '`NOT_FOUND` when the image is not set: the client uses its built-in default.',
  },
  'settings.adminGet': {
    summary: 'General and SMTP settings',
    notes: 'The SMTP password is never returned (`hasPassword` only).',
  },
  'settings.adminUpdate': {
    summary: 'Update general settings (disk reserve, chunk size, default language, update check)',
    notes: 'At least one field is required. Chunk size is capped at 50 MB.',
  },
  'settings.smtpSave': {
    summary: 'Change the SMTP settings',
    notes:
      'Same rule as the setup: the exact settings must have passed `POST /api/admin/settings/smtp/test` first. If `password` is omitted the stored password is kept (and used by the test).',
  },
  'settings.smtpTest': { summary: 'Send a test email to the current admin' },
  'settings.storage': {
    summary: 'File storage configuration, usage per driver and locked fields',
    notes:
      'The secret key is never returned (`hasSecret` only). `source` says who wrote the configuration (`env`: imported from the `.env` file at the first start, `panel`: saved here or in the wizard); after the first start the database is the source of truth and `envDiffers` is true when the `.env` S3 variables no longer match it. `usage` counts the stored files per driver. `locked.fields` lists the S3 fields that cannot change while files live on S3.',
  },
  'settings.storageTest': {
    summary: 'Test an S3 configuration (write, read a range, delete a probe object)',
    notes:
      'Writes, reads a byte range and deletes the object `<prefix>/.easysend-probe-<uuid>`. `STORAGE_TEST_FAILED` carries a safe `details.reason` (ACCESS_DENIED, NO_SUCH_BUCKET, SIGNATURE, TIMEOUT, NETWORK, ENDPOINT), never the provider message. On success the exact settings are remembered as verified for 30 minutes. `secretAccessKey` omitted = use the stored one. At most 10 per hour.',
  },
  'settings.storageUpdate': {
    summary: 'Change the file storage driver or the S3 configuration',
    notes:
      'Takes effect immediately for NEW files, without restart; existing files stay where they are and remain readable. Driver `s3` requires a successful test of the same settings (`STORAGE_NOT_VERIFIED`). While files are stored on S3, endpoint, bucket and prefix cannot change and the S3 configuration cannot be removed (`STORAGE_IN_USE`: migrate the files to the local disk first); the same holds while objects removed or migrated away are still being deleted from the bucket (`locked.reason` `s3_deletions_pending`, up to about two hours); access keys can always be rotated after a test. Audited as `settings.storage_updated`.',
  },
  'settings.appearanceUpdate': {
    summary: 'Replace the appearance settings',
    notes:
      'Colours are `#rrggbb`; the radius is in rem; `font` is one of the fonts bundled with the app. Contrast warnings (WCAG AA) are computed by the client; the server accepts any valid colour. Also applied to the email templates.',
  },
  'settings.appearanceReset': {
    summary: 'Restore the default appearance',
    notes: 'Restores the default values and removes the uploaded branding images.',
  },
  'settings.assetUpload': {
    summary: 'Upload a branding image (raw body)',
    notes:
      'Send the file as the request body with `Content-Type` set to the image type. The server verifies the real type from the magic bytes, resizes the image and stores it in `BRANDING_DIR`. Replaces any existing image of the same kind.',
  },
  'settings.assetDelete': {
    summary: 'Remove a branding image',
    notes: 'Idempotent: removing an image that is not set also answers 204.',
  },
  'storage.migration': {
    summary: 'Status of the latest storage migration',
    notes:
      '`migration` is null when no migration ever ran. Polled by the admin page while `running` or `cancelling`.',
  },
  'storage.migrationStart': {
    summary: 'Start moving the stored files to the target driver',
    notes:
      'Background job, one file at a time: the encrypted bytes are copied as they are (no decryption, keys unchanged), the size is verified, the file row is switched to the target and the source object is deleted after a 1 hour grace period (downloads in progress). It resumes after an API restart. `target` `s3` needs a saved S3 configuration (`CONFLICT` otherwise); `target` `local` checks the free space first (`INSUFFICIENT_DISK_SPACE`) and again before each file. `MIGRATION_RUNNING` when one is already running (also when started from the CLI). Audited as `storage.migration_started` and `storage.migration_finished`.',
  },
  'storage.migrationCancel': {
    summary: 'Stop the running migration after the current file',
    notes:
      'Sets the status to `cancelling`; the job stops between two files and becomes `cancelled`. Files already moved stay on the target. `CONFLICT` when no migration is running. Audited as `storage.migration_cancelled`.',
  },
};
