import type { TransferDetail } from '@easysend/shared';
import type { CreateTransferInput } from '@/lib/api/transfers';
import { hasErrorCode } from '@/lib/errors';
import { UploadCancelledError, isCancelled } from './errors';
import { SpeedTracker } from './metrics';
import type { FileUploadHandle, FileUploadOptions } from './tus-file';
import type { RunnerEvent, RunResult } from './types';

/**
 * Operations the runner needs. `C` is the body that creates the draft: a transfer for signed-in
 * users, a submission for people who upload through a request link (see `submission-deps.ts`).
 */
export interface RunnerDeps<C = CreateTransferInput> {
  createTransfer: (body: C) => Promise<Pick<TransferDetail, 'id'>>;
  /** Only the uploads are read: the runner waits until none is `in_progress` or `processing`. */
  getTransfer: (
    id: string,
  ) => Promise<{ uploads: Pick<TransferDetail['uploads'][number], 'status'>[] }>;
  finalizeTransfer: (id: string) => Promise<RunResult>;
  deleteTransfer: (id: string) => Promise<void>;
  createUpload: (options: FileUploadOptions) => FileUploadHandle;
  now?: () => number;
  /** Delay between polls of the draft while the server encrypts (default 1500 ms). */
  pollIntervalMs?: number;
  /** Minimum interval between progress events of one file (default 100 ms). */
  progressIntervalMs?: number;
  /** Files sent at the same time (default `UPLOAD_CONCURRENCY`). */
  concurrency?: number;
}

/** A file of the transfer: `file` is null when the server already has it (resumed drafts). */
export interface UploadItem {
  name: string;
  size: number;
  /** Folder inside the transfer ("" for the root). */
  path: string;
  file: File | null;
}

export interface RunParams<C = CreateTransferInput> {
  /** Draft to continue; when missing a new draft is created with `create`. */
  transferId?: string | undefined;
  create?: C | undefined;
  /** Every file of the transfer, in order; items with `file: null` are skipped. */
  files: UploadItem[];
  chunkSize: number;
}

/**
 * Files uploaded in parallel. Browsers open at most 6 HTTP/1.1 connections per host: 3 uploads
 * leave room for the API calls, and keep the load predictable on a small server.
 */
export const UPLOAD_CONCURRENCY = 3;

const MAX_FINALIZE_ATTEMPTS = 20;
/** Longest wait for the other uploads to stop before an error is shown. */
const STOP_TIMEOUT_MS = 5000;

function isBusy(detail: { uploads: { status: string }[] }): boolean {
  return detail.uploads.some((u) => u.status === 'in_progress' || u.status === 'processing');
}

/**
 * Upload orchestration: create the draft, send the files with tus (`UPLOAD_CONCURRENCY` at a
 * time), wait until the server finished encrypting, finalize. Emits `RunnerEvent`s consumed by
 * `sessionReducer`.
 * Framework independent so it can be unit tested with fake dependencies.
 */
export class TransferRunner<C = CreateTransferInput> {
  /** Uploads in flight, by file index. */
  private readonly active = new Map<number, FileUploadHandle>();
  /** A file failed: no new file starts and the others are being stopped. */
  private stopped = false;
  private paused = false;
  private cancelled = false;
  private gate: { promise: Promise<void>; open: () => void } | null = null;
  private transferId: string | null = null;
  private readonly tracker = new SpeedTracker();
  private readonly deps: RunnerDeps<C>;
  private readonly emit: (event: RunnerEvent) => void;

  constructor(deps: RunnerDeps<C>, emit: (event: RunnerEvent) => void) {
    this.deps = deps;
    this.emit = emit;
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  get isPaused(): boolean {
    return this.paused;
  }

  pause(): void {
    if (this.paused || this.cancelled || this.stopped) return;
    this.paused = true;
    for (const handle of this.active.values()) void handle.pause();
    this.tracker.reset();
    this.emit({ type: 'phase', phase: 'paused' });
  }

  resume(): void {
    if (!this.paused || this.stopped) return;
    this.paused = false;
    this.emit({ type: 'phase', phase: 'uploading' });
    for (const handle of this.active.values()) handle.resume();
    this.gate?.open();
    this.gate = null;
  }

  /** Cancels the running uploads and deletes the draft (best effort). */
  async cancel(): Promise<void> {
    this.cancelled = true;
    this.paused = false;
    this.gate?.open();
    this.gate = null;
    await Promise.all([...this.active.values()].map((handle) => handle.cancel()));
    if (this.transferId) {
      try {
        await this.deps.deleteTransfer(this.transferId);
      } catch {
        // The cleanup job removes abandoned drafts.
      }
    }
  }

  async run(params: RunParams<C>): Promise<void> {
    try {
      await this.execute(params);
    } catch (error) {
      if (this.cancelled || isCancelled(error)) return;
      this.emit({ type: 'error', error });
    }
  }

  private async waitWhilePaused(): Promise<void> {
    while (this.paused && !this.cancelled) {
      if (!this.gate) {
        let open!: () => void;
        const promise = new Promise<void>((resolve) => {
          open = resolve;
        });
        this.gate = { promise, open };
      }
      await this.gate.promise;
    }
  }

  /** Sends every file that has one, a few at a time; the first failure stops them all. */
  private async uploadFiles(
    files: UploadItem[],
    transferId: string,
    chunkSize: number,
  ): Promise<void> {
    const queue = files.flatMap((item, index) => (item.file ? [index] : []));
    const completed = files.map((item) => (item.file ? 0 : item.size));
    /** Files that already waited for the server to free disk space. */
    const waitedForSpace = new Set<number>();
    let failedIndex: number | undefined;

    const send = async (index: number, item: UploadItem, file: File): Promise<void> => {
      let lastEmit = Number.NEGATIVE_INFINITY;
      this.emit({ type: 'fileStatus', index, status: 'uploading' });
      const handle = this.deps.createUpload({
        file,
        path: item.path,
        transferId,
        chunkSize,
        onProgress: (sent) => {
          if (this.stopped) return;
          completed[index] = sent;
          const now = this.now();
          const speed = this.tracker.add(
            now,
            completed.reduce((a, b) => a + b, 0),
          );
          if (now - lastEmit >= (this.deps.progressIntervalMs ?? 100) || sent >= file.size) {
            lastEmit = now;
            this.emit({ type: 'progress', index, sent, speed });
          }
        },
      });
      this.active.set(index, handle);
      try {
        await handle.promise;
      } finally {
        this.active.delete(index);
      }
      completed[index] = file.size;
      this.emit({ type: 'fileStatus', index, status: 'uploaded' });
    };

    const lane = async (): Promise<void> => {
      for (;;) {
        await this.waitWhilePaused();
        if (this.cancelled) throw new UploadCancelledError();
        if (this.stopped) return;
        const index = queue.shift();
        if (index === undefined) return;
        const item = files[index];
        if (!item?.file) continue;
        try {
          await send(index, item, item.file);
        } catch (error) {
          const alone = this.active.size === 0;
          if (
            !this.stopped &&
            hasErrorCode(error, 'INSUFFICIENT_DISK_SPACE') &&
            !(alone && waitedForSpace.has(index))
          ) {
            // Files sent together need more temporary space than one by one: put this one back
            // and go on with fewer uploads. The last lane waits for the encryption to free space.
            queue.unshift(index);
            completed[index] = 0;
            this.emit({ type: 'fileStatus', index, status: 'queued' });
            if (!alone) return;
            waitedForSpace.add(index);
            await this.waitForEncryption(transferId);
            continue;
          }
          if (!this.stopped) failedIndex = index;
          this.stopped = true;
          throw error;
        }
      }
    };

    const lanes = Math.min(this.deps.concurrency ?? UPLOAD_CONCURRENCY, queue.length);
    try {
      await Promise.all(Array.from({ length: lanes }, lane));
    } catch (error) {
      this.stopped = true;
      if (this.cancelled || isCancelled(error)) throw error;
      // Paused, not deleted: a retry continues them. Wait until they are quiet, so that the retry
      // does not race a request still in flight.
      await Promise.race([
        Promise.all([...this.active.values()].map((handle) => handle.pause())),
        this.sleep(STOP_TIMEOUT_MS),
      ]);
      if (!this.cancelled) this.emit({ type: 'error', error, index: failedIndex });
      throw error;
    }
  }

  /** Waits until the server has no received file left to encrypt. */
  private async waitForEncryption(transferId: string): Promise<void> {
    for (;;) {
      const detail = await this.deps.getTransfer(transferId);
      if (this.cancelled || !detail.uploads.some((u) => u.status === 'processing')) return;
      await this.sleep(this.deps.pollIntervalMs ?? 1500);
    }
  }

  private async execute(params: RunParams<C>): Promise<void> {
    const { files, chunkSize } = params;
    this.emit({
      type: 'files',
      files: files.map((item) => ({ name: item.name, size: item.size, path: item.path })),
    });
    for (const [index, item] of files.entries()) {
      if (!item.file) this.emit({ type: 'fileStatus', index, status: 'uploaded' });
    }

    this.transferId = params.transferId ?? null;
    if (!this.transferId) {
      if (!params.create) throw new Error('Missing transfer options');
      this.emit({ type: 'phase', phase: 'creating' });
      const draft = await this.deps.createTransfer(params.create);
      this.transferId = draft.id;
    }
    const transferId = this.transferId;
    if (this.cancelled) {
      await this.cancel();
      return;
    }
    this.emit({ type: 'transfer', transferId });
    this.emit({ type: 'phase', phase: 'uploading' });

    await this.uploadFiles(files, transferId, chunkSize);

    // The server encrypts one file at a time after the last byte: wait for it.
    this.emit({ type: 'phase', phase: 'processing' });
    const interval = this.deps.pollIntervalMs ?? 1500;
    for (;;) {
      const detail = await this.deps.getTransfer(transferId);
      if (this.cancelled) return;
      if (!isBusy(detail)) break;
      await this.sleep(interval);
    }

    this.emit({ type: 'phase', phase: 'finalizing' });
    for (let attempt = 1; ; attempt += 1) {
      try {
        const result = await this.deps.finalizeTransfer(transferId);
        this.emit({ type: 'done', result });
        return;
      } catch (error) {
        if (hasErrorCode(error, 'UPLOAD_INCOMPLETE') && attempt < MAX_FINALIZE_ATTEMPTS) {
          await this.sleep(interval);
          continue;
        }
        throw error;
      }
    }
  }
}
