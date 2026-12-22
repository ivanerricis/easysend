import { Upload, type DetailedError } from 'tus-js-client';
import { ensureCsrfToken, setCsrfToken } from '@/lib/api/client';
import { UploadCancelledError, isRetryableStatus, mapTusError, parseTusResponse } from './errors';

export const TUS_ENDPOINT = '/api/uploads';
export const RETRY_DELAYS = [0, 1000, 3000, 5000, 10000, 20000];

export interface FileUploadOptions {
  file: File;
  /** Folder of the file inside the transfer ("" for the root). */
  path?: string | undefined;
  transferId: string;
  chunkSize: number;
  /** Extra headers on every tus request (e.g. `X-Submission-Token` for public uploads). */
  headers?: Record<string, string> | undefined;
  onProgress: (bytesSent: number, bytesTotal: number) => void;
}

/** Control surface of one file upload. `promise` settles when the file is fully received. */
export interface FileUploadHandle {
  promise: Promise<void>;
  /**
   * Stops sending; the server keeps the offset so `resume` continues from it. Resolves once
   * nothing is in flight: a creation request is never interrupted, because the server could have
   * registered an upload whose URL we would not know (it would block `finalize`).
   */
  pause: () => Promise<void>;
  resume: () => void;
  /** Aborts and asks the server to delete the partial upload (tus termination). */
  cancel: () => Promise<void>;
}

/** Fingerprint bound to the draft: a file resumes only into the transfer it was started for. */
export function uploadFingerprint(file: File, transferId: string, path = ''): string {
  return ['easysend', transferId, path, file.name, file.type, file.size, file.lastModified].join(
    '-',
  );
}

/** Starts a resumable tus upload of `file` into the draft transfer `transferId`. */
export function createFileUpload(options: FileUploadOptions): FileUploadHandle {
  const { file, path = '', transferId, chunkSize, headers, onProgress } = options;
  let cancelled = false;
  let settled = false;
  let paused = false;
  /** The lookup of a previous upload is over: `begin` may run. */
  let ready = false;
  /** Started, but the upload URL is not confirmed yet: aborting now is not safe. */
  let connecting = false;
  let quietWaiters: (() => void)[] = [];
  let resolvePromise!: () => void;
  let rejectPromise!: (error: unknown) => void;
  const promise = new Promise<void>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });

  const settleQuiet = () => {
    const waiters = quietWaiters;
    quietWaiters = [];
    for (const resolve of waiters) resolve();
  };
  /** Runs the abort that `pause` had to postpone. */
  const stopIfPaused = () => {
    if (!paused || cancelled) return;
    void upload.abort(false);
    // An upload that turns out to be complete still reports success right after this.
    setTimeout(settleQuiet, 0);
  };
  const begin = () => {
    connecting = true;
    upload.start();
  };

  const upload = new Upload(file, {
    endpoint: TUS_ENDPOINT,
    chunkSize,
    retryDelays: RETRY_DELAYS,
    // Browsers report an empty type for unknown extensions (e.g. .iso on Windows): omit it.
    metadata: {
      transferId,
      filename: file.name,
      ...(path ? { relativePath: path } : {}),
      ...(file.type ? { filetype: file.type } : {}),
    },
    storeFingerprintForResuming: true,
    removeFingerprintOnSuccess: true,
    fingerprint: (f) => Promise.resolve(uploadFingerprint(f, transferId, path)),
    onBeforeRequest: async (request) => {
      // Also covers the creations that tus retries on its own.
      if (upload.url === null) connecting = true;
      request.setHeader('X-CSRF-Token', await ensureCsrfToken());
      for (const [name, value] of Object.entries(headers ?? {})) request.setHeader(name, value);
    },
    onUploadUrlAvailable: () => {
      connecting = false;
      stopIfPaused();
    },
    onShouldRetry: (error: DetailedError, retryAttempt) => {
      connecting = false;
      // tus arms its retry timer after this callback: abort right after, to clear it.
      if (paused) queueMicrotask(stopIfPaused);
      const response = error.originalResponse;
      const status = response ? response.getStatus() : 0;
      if (status === 403 && response && parseTusResponse(response).code === 'CSRF_INVALID') {
        // The token is stale: drop it so the next request fetches a fresh one, and retry once.
        setCsrfToken(null);
        return retryAttempt < 1;
      }
      // A full disk rarely clears within the retry delays: tell the runner soon, it sends fewer
      // files at a time. Two quick retries cover space that is just being freed.
      if (status === 507) return retryAttempt < 2;
      return isRetryableStatus(status);
    },
    onProgress: (sent, total) => onProgress(sent, total),
    onSuccess: () => {
      settled = true;
      connecting = false;
      resolvePromise();
      settleQuiet();
    },
    onError: (error) => {
      if (settled) return;
      settled = true;
      connecting = false;
      rejectPromise(cancelled ? new UploadCancelledError() : mapTusError(error));
      settleQuiet();
    },
  });

  void (async () => {
    try {
      const previous = await upload.findPreviousUploads();
      const latest = previous[0];
      if (latest) upload.resumeFromPreviousUpload(latest);
    } catch {
      // Storage unavailable: start from scratch.
    }
    ready = true;
    if (!cancelled && !paused) begin();
  })();

  return {
    promise,
    pause: () => {
      if (settled || cancelled) return Promise.resolve();
      paused = true;
      if (connecting) return new Promise<void>((resolve) => quietWaiters.push(resolve));
      if (ready) void upload.abort(false);
      return Promise.resolve();
    },
    resume: () => {
      if (!paused || settled || cancelled) return;
      paused = false;
      settleQuiet();
      // Still connecting: the postponed abort never ran, the upload simply goes on.
      if (ready && !connecting) begin();
    },
    cancel: async () => {
      cancelled = true;
      try {
        await upload.abort(true);
      } catch {
        // Termination is best effort: the cleanup job removes what is left.
      }
      if (!settled) {
        settled = true;
        rejectPromise(new UploadCancelledError());
      }
      settleQuiet();
    },
  };
}
