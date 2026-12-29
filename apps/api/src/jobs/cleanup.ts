import { opendir, stat } from 'node:fs/promises';
import path from 'node:path';
import { and, eq, isNotNull, lte, or, sql } from 'drizzle-orm';
import { schedule, validate } from 'node-cron';
import { nowSeconds } from '../clock.js';
import type { AppContext } from '../context.js';
import { checkDiskSpace, sendExpiryNotices } from './notices.js';
import { STORAGE_DRIVERS, type StorageDriverKind } from '@easysend/shared';
import {
  auditLog,
  downloadLogs,
  passwordResetTokens,
  storageDeletions,
  transferFiles,
  transfers,
  uploadRequests,
  uploads,
} from '../db/schema/index.js';
import {
  liveObject,
  MAX_DELETION_ATTEMPTS,
  runDeletions,
  sizeOnDriver,
} from '../storage/deletions.js';
import { isStorageName } from '../storage/paths.js';
import { removeFileQuietly, removeTusFiles } from '../storage/remove.js';
import type { StorageDriver } from '../storage/types.js';
import { deleteTransfer, recomputeUsedBytes } from '../transfers/service.js';

/** Counters of one cleanup run, one entry per step. */
export interface CleanupReport {
  /** Expired, revoked and abandoned-draft transfers removed (rows and files). */
  deletedTransfers: number;
  /** Expired and revoked upload requests removed (their received transfers stay). */
  deletedRequests: number;
  /** `in_progress` uploads past their expiry and old `aborted` uploads removed. */
  abortedUploads: number;
  /** Files in `TMP_UPLOAD_DIR` with no `uploads` row, removed. */
  orphanTmpFiles: number;
  /** Local encrypted files not referenced by any transfer file, removed. */
  orphanFiles: number;
  /** Objects in the bucket this instance does not know: only counted, never deleted. */
  unknownRemoteObjects: number;
  /** Encrypted files deleted through the queue (storage_deletions), those of `deletedTransfers` included. */
  deletedQueued: number;
  /** Queued storage deletions that failed and stay queued for the next run. */
  retriedDeletions: number;
  /** Queued storage deletions that keep failing, now retried once a day. */
  postponedDeletions: number;
  /** `download_logs` and `audit_log` rows past the retention. */
  purgedLogRows: number;
  /** Expired sessions plus expired or used password reset tokens. */
  purgedAuthRows: number;
  /** Users whose `used_bytes` was wrong and has been realigned. */
  usedBytesFixed: number;
  /** Owners told that an unused transfer expires soon. */
  expiryNotices: number;
  /** Whether the admins were told that the disk is almost full. */
  lowSpaceAlert: boolean;
  /** Names of the steps that threw (the others still ran). */
  failedSteps: string[];
}

/** An encrypted file this young may still be between "renamed" and "row inserted": never swept. */
const ORPHAN_GRACE_SECONDS = 3600;

const errorId = (error: unknown): string => {
  const e = error as { code?: unknown; name?: unknown };
  return typeof e.code === 'string' ? e.code : typeof e.name === 'string' ? e.name : 'Error';
};

/** Streams the regular files of a directory; a missing directory is an empty one. */
async function* listFiles(dir: string): AsyncGenerator<{ name: string; full: string }> {
  let handle;
  try {
    handle = await opendir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  for await (const entry of handle) {
    if (entry.isFile()) yield { name: entry.name, full: path.join(dir, entry.name) };
  }
}

const mtimeSeconds = async (file: string): Promise<number | undefined> => {
  try {
    return Math.floor((await stat(file)).mtimeMs / 1000);
  } catch {
    return undefined;
  }
};

/**
 * Transfers to delete: expired `active` ones, `revoked` ones, and drafts
 * (`uploading`) idle for longer than the TTL. Draft activity is the latest of the transfer's
 * creation and its uploads' `last_activity_at`; a draft with an upload still `processing` is
 * never touched (the worker is encrypting its file). With `id`, only that transfer is checked.
 */
function selectDoomedTransfers(
  ctx: AppContext,
  now: number,
  id?: string,
): { id: string; reason: 'expired' | 'revoked' | 'draft_abandoned' }[] {
  const { db } = ctx;
  const draftCutoff = now - ctx.config.incompleteUploadTtlHours * 3600;

  const finished = db
    .select({ id: transfers.id, status: transfers.status, expiresAt: transfers.expiresAt })
    .from(transfers)
    .where(
      and(
        id === undefined ? undefined : eq(transfers.id, id),
        or(
          and(eq(transfers.status, 'active'), lte(transfers.expiresAt, now)),
          eq(transfers.status, 'revoked'),
        ),
      ),
    )
    .all()
    .map((row) => ({
      id: row.id,
      reason: row.status === 'revoked' ? ('revoked' as const) : ('expired' as const),
    }));

  const drafts = db
    .all<{ id: string }>(
      sql`SELECT t.id AS id FROM transfers t
          WHERE t.status = 'uploading'
            AND (${id ?? null} IS NULL OR t.id = ${id ?? null})
            AND max(t.created_at, COALESCE((SELECT max(u.last_activity_at) FROM uploads u WHERE u.transfer_id = t.id), 0)) <= ${draftCutoff}
            AND NOT EXISTS (SELECT 1 FROM uploads u WHERE u.transfer_id = t.id AND u.status = 'processing')`,
    )
    .map((row) => ({ id: row.id, reason: 'draft_abandoned' as const }));

  return [...finished, ...drafts];
}

async function cleanTransfers(ctx: AppContext, now: number): Promise<number> {
  let deleted = 0;
  for (const { id, reason } of selectDoomedTransfers(ctx, now)) {
    // The list was read before the previous deletions: a draft may have been completed since.
    const stillDoomed = () => selectDoomedTransfers(ctx, now, id).length > 0;
    const context = { actorId: null, reason, queueOnly: true, stillDoomed };
    if (await deleteTransfer(ctx, id, context)) deleted += 1;
  }
  return deleted;
}

/**
 * `in_progress` uploads past their expiry and `aborted` ones idle past the TTL: tus files and
 * row go. While its draft is alive the row stays, as `aborted` (an expired one becomes so, which
 * frees the quota): it stops `finalize` from activating a transfer that misses a file. `processing` rows and their files are never touched.
 * (@tus/server's own `cleanUpExpiredUploads` is deliberately not used: it would not know about
 * `processing`.)
 */
async function cleanUploads(ctx: AppContext, now: number): Promise<number> {
  const { db } = ctx;
  const abortedCutoff = now - ctx.config.incompleteUploadTtlHours * 3600;
  const doomed = or(
    and(eq(uploads.status, 'in_progress'), lte(uploads.expiresAt, now)),
    and(
      eq(uploads.status, 'aborted'),
      lte(uploads.lastActivityAt, abortedCutoff),
      sql`NOT EXISTS (SELECT 1 FROM transfers t WHERE t.id = ${uploads.transferId} AND t.status = 'uploading')`,
    ),
  );
  const rows = db.select({ id: uploads.id }).from(uploads).where(doomed).all();
  let removed = 0;
  for (const { id } of rows) {
    // Checked again, and the row changed, before touching the files: the last bytes may have
    // arrived since the list was read, and the worker needs them.
    const taken = db.transaction((tx) => {
      const row = tx
        .select({ draft: transfers.status })
        .from(uploads)
        .leftJoin(transfers, eq(transfers.id, uploads.transferId))
        .where(and(eq(uploads.id, id), doomed))
        .get();
      if (!row) return false;
      // `last_activity_at` is left alone: it decides how long the draft lives.
      if (row.draft === 'uploading') {
        tx.update(uploads).set({ status: 'aborted' }).where(eq(uploads.id, id)).run();
      } else {
        tx.delete(uploads).where(eq(uploads.id, id)).run();
      }
      return true;
    });
    if (!taken) continue;
    await removeTusFiles(ctx.config, id, ctx.logger);
    removed += 1;
  }
  return removed;
}

/**
 * Files in `TMP_UPLOAD_DIR` (`<uuid>` or `<uuid>.json`) with no `uploads` row and untouched for
 * longer than the TTL. The set of upload ids is loaded in memory (one short string per upload:
 * fine at this scale).
 */
async function cleanTmpOrphans(ctx: AppContext, now: number): Promise<number> {
  const known = new Set(
    ctx.db
      .select({ id: uploads.id })
      .from(uploads)
      .all()
      .map((r) => r.id),
  );
  const cutoff = now - ctx.config.incompleteUploadTtlHours * 3600;
  let removed = 0;
  for await (const { name, full } of listFiles(ctx.config.tmpUploadDir)) {
    const id = name.endsWith('.json') ? name.slice(0, -'.json'.length) : name;
    if (!isStorageName(id) || known.has(id)) continue;
    const mtime = await mtimeSeconds(full);
    if (mtime === undefined || mtime > cutoff) continue;
    if (await removeFileQuietly(full, ctx.logger)) removed += 1;
  }
  return removed;
}

/**
 * Encrypted objects no `transfer_files` row points to. Only the local disk is swept: it belongs to
 * this instance. A bucket may be shared with another one (a restored backup carries the production
 * credentials), so unknown objects there are counted and never deleted; the ones this instance
 * leaves behind are always in `storage_deletions` (see `reserveObject`). Leftovers (`.part`), names
 * that are not UUIDs and objects younger than an hour are skipped. Names used by a row of any
 * driver are kept: a migration may be about to reuse that copy. A driver that cannot be reached
 * (S3 down or not configured) is skipped: this step counts as failed only when the local sweep
 * itself fails.
 */
async function cleanStorageOrphans(
  ctx: AppContext,
  now: number,
): Promise<{ removed: number; unknownRemote: number }> {
  const cutoff = now - ORPHAN_GRACE_SECONDS;
  const outcome = { removed: 0, unknownRemote: 0 };
  for (const kind of STORAGE_DRIVERS) {
    const rows = ctx.db.select({ name: transferFiles.storageName }).from(transferFiles).all();
    const queued = ctx.db
      .select({ name: storageDeletions.name })
      .from(storageDeletions)
      .where(eq(storageDeletions.storage, kind))
      .all();
    const referenced = new Set([...rows, ...queued].map((r) => r.name));

    let driver: StorageDriver;
    try {
      driver = ctx.storage.forFile(kind);
    } catch {
      continue; // Not available (for example S3 never configured): nothing to sweep.
    }
    try {
      for await (const { name, mtimeSeconds } of driver.list()) {
        if (!isStorageName(name) || referenced.has(name) || mtimeSeconds > cutoff) continue;
        // The set is as old as the listing: ask the database again right before deleting.
        if (liveObject(ctx.db, name) || queuedDeletion(ctx, kind, name)) continue;
        if (kind !== 'local') outcome.unknownRemote += 1;
        else if (await driver.delete(name)) outcome.removed += 1;
      }
    } catch (error) {
      // The local disk failing is a real failure; a remote driver being down is not.
      if (kind === 'local') throw error;
      ctx.logger.warn({ storage: kind, err: errorId(error) }, 'orphan sweep skipped');
    }
  }
  if (outcome.unknownRemote > 0) {
    ctx.logger.warn(
      { objects: outcome.unknownRemote },
      'the bucket holds objects this instance does not know: left untouched',
    );
  }
  return outcome;
}

function queuedDeletion(ctx: AppContext, storage: StorageDriverKind, name: string): boolean {
  return (
    ctx.db
      .select({ id: storageDeletions.id })
      .from(storageDeletions)
      .where(and(eq(storageDeletions.storage, storage), eq(storageDeletions.name, name)))
      .get() !== undefined
  );
}

const SLOW_RETRY_SECONDS = 86_400;

interface DeletionsOutcome {
  deleted: number;
  retried: number;
  postponed: number;
}

/**
 * One delete through the driver of storage; a driver that cannot be built counts as a failure.
 * When a file uses the same name on another driver (a migrated source), its copy there must exist
 * with the right size first: the last copy of a file is never deleted.
 */
async function tryDelete(
  ctx: AppContext,
  storage: StorageDriverKind,
  name: string,
): Promise<boolean> {
  if (!isStorageName(name)) return true;
  try {
    const live = liveObject(ctx.db, name);
    if (live) {
      const size = await sizeOnDriver(ctx.storage.forFile(live.storage), name);
      if (size !== live.storedSize) {
        ctx.logger.error(
          { storage, name, liveStorage: live.storage },
          'storage deletion refused: the copy in use is missing or damaged',
        );
        return false;
      }
      // The check took time: the file may have moved back here meanwhile.
      if (liveObject(ctx.db, name)?.storage === storage) return false;
    }
    return await ctx.storage.forFile(storage).delete(name);
  } catch {
    return false;
  }
}

/**
 * Processes the `storage_deletions` queue: rows whose `delete_after` has passed are deleted
 * through their driver. Each row is read again right before its turn, because a migration may have
 * deferred it or put the object back in use; a row naming the live copy of a file is dropped and
 * the object stays. Success removes the row; a failure increments `attempts` and the row stays,
 * retried at every run and, after `MAX_DELETION_ATTEMPTS`, once a day. It is never given up:
 * nothing else would find an object left on S3.
 */
async function processDeletionQueue(ctx: AppContext, now: number): Promise<DeletionsOutcome> {
  const outcome: DeletionsOutcome = { deleted: 0, retried: 0, postponed: 0 };
  const isDue = lte(storageDeletions.deleteAfter, now);

  /** The row as it is now; undefined when there is nothing left to delete for it. */
  const stillDue = (id: string) => {
    const byId = eq(storageDeletions.id, id);
    const row = ctx.db.select().from(storageDeletions).where(and(byId, isDue)).get();
    if (!row || liveObject(ctx.db, row.name)?.storage !== row.storage) return row;
    ctx.db.delete(storageDeletions).where(byId).run();
    return undefined;
  };

  const recordFailure = (row: typeof storageDeletions.$inferSelect): void => {
    const attempts = row.attempts + 1;
    const slow = attempts >= MAX_DELETION_ATTEMPTS;
    ctx.db
      .update(storageDeletions)
      .set({ attempts, ...(slow ? { deleteAfter: now + SLOW_RETRY_SECONDS } : {}) })
      .where(and(eq(storageDeletions.id, row.id), isDue))
      .run();
    if (slow) {
      outcome.postponed += 1;
      ctx.logger.warn(
        { storage: row.storage, name: row.name, attempts },
        'storage deletion keeps failing: next attempt in a day',
      );
    } else {
      outcome.retried += 1;
    }
  };

  // The ones that failed least first: objects that always fail must not keep the others waiting.
  const due = ctx.db
    .select({ id: storageDeletions.id, storage: storageDeletions.storage })
    .from(storageDeletions)
    .where(isDue)
    .orderBy(storageDeletions.attempts)
    .all();
  const skipped = await runDeletions(due, async ({ id }) => {
    const row = stillDue(id);
    if (!row) return true;
    if (!(await tryDelete(ctx, row.storage, row.name))) {
      recordFailure(row);
      return false;
    }
    ctx.db.delete(storageDeletions).where(eq(storageDeletions.id, id)).run();
    outcome.deleted += 1;
    return true;
  });
  // Their storage is down: a failed attempt for them too, or a lost bucket could not be replaced
  // for weeks (its deletions stop blocking the change after `MAX_DELETION_ATTEMPTS`).
  for (const { id } of skipped) {
    const row = stillDue(id);
    if (row) recordFailure(row);
  }
  if (skipped.length > 0) {
    ctx.logger.warn({ objects: skipped.length }, 'storage not answering: deletions not tried');
  }
  return outcome;
}

/**
 * Housekeeping of remote drivers (closes stale S3 multipart uploads). The local driver is left
 * out on purpose: its `recover()` removes every `*.part` file, which is only safe at startup
 * (the upload worker does it), not while an encryption may be writing one.
 */
async function recoverRemoteStorage(ctx: AppContext): Promise<void> {
  for (const kind of STORAGE_DRIVERS) {
    if (kind === 'local') continue;
    let driver: StorageDriver;
    try {
      driver = ctx.storage.forFile(kind);
    } catch {
      continue;
    }
    await driver.recover();
  }
}
function purgeOldLogs(ctx: AppContext, now: number): number {
  const cutoff = now - ctx.config.logRetentionDays * 86_400;
  const downloads = ctx.db.delete(downloadLogs).where(lte(downloadLogs.createdAt, cutoff - 1));
  const audits = ctx.db.delete(auditLog).where(lte(auditLog.createdAt, cutoff - 1));
  return downloads.run().changes + audits.run().changes;
}

function purgeAuthRows(ctx: AppContext, now: number): number {
  const tokens = ctx.db
    .delete(passwordResetTokens)
    .where(or(lte(passwordResetTokens.expiresAt, now), isNotNull(passwordResetTokens.usedAt)))
    .run().changes;
  return tokens + ctx.sessions.purgeExpired();
}

/**
 * One pass of the periodic cleanup. Each step is isolated: a failure is logged (error name or
 * code only) and the other steps still run. The job writes no audit rows (it is the system, not
 * a user): the summary log line is the record.
 */
export async function runCleanup(ctx: AppContext): Promise<CleanupReport> {
  const now = nowSeconds(ctx.clock);
  const report: CleanupReport = {
    deletedTransfers: 0,
    deletedRequests: 0,
    abortedUploads: 0,
    orphanTmpFiles: 0,
    orphanFiles: 0,
    unknownRemoteObjects: 0,
    deletedQueued: 0,
    retriedDeletions: 0,
    postponedDeletions: 0,
    purgedLogRows: 0,
    purgedAuthRows: 0,
    usedBytesFixed: 0,
    expiryNotices: 0,
    lowSpaceAlert: false,
    failedSteps: [],
  };

  const step = async (name: string, fn: () => Promise<void> | void): Promise<void> => {
    try {
      await fn();
    } catch (error) {
      report.failedSteps.push(name);
      ctx.logger.error({ step: name, err: errorId(error) }, 'cleanup step failed');
    }
  };

  await step('transfers', async () => {
    report.deletedTransfers = await cleanTransfers(ctx, now);
  });
  await step('requests', () => {
    // Received transfers keep existing: their `upload_request_id` becomes NULL (FK set null).
    report.deletedRequests = ctx.db
      .delete(uploadRequests)
      .where(
        or(
          eq(uploadRequests.status, 'revoked'),
          and(eq(uploadRequests.status, 'active'), lte(uploadRequests.expiresAt, now)),
        ),
      )
      .run().changes;
  });
  await step('uploads', async () => {
    report.abortedUploads = await cleanUploads(ctx, now);
  });
  await step('tmp-orphans', async () => {
    report.orphanTmpFiles = await cleanTmpOrphans(ctx, now);
  });
  await step('storage-orphans', async () => {
    const result = await cleanStorageOrphans(ctx, now);
    report.orphanFiles = result.removed;
    report.unknownRemoteObjects = result.unknownRemote;
  });
  await step('storage-deletions', async () => {
    const result = await processDeletionQueue(ctx, now);
    report.deletedQueued = result.deleted;
    report.retriedDeletions = result.retried;
    report.postponedDeletions = result.postponed;
  });
  await step('storage-recover', () => recoverRemoteStorage(ctx));
  await step('logs', () => {
    report.purgedLogRows = purgeOldLogs(ctx, now);
  });
  await step('auth-rows', () => {
    report.purgedAuthRows = purgeAuthRows(ctx, now);
  });
  await step('used-bytes', () => {
    report.usedBytesFixed = recomputeUsedBytes(ctx.db);
  });
  // Last: they wait for the SMTP server, and the space is read after the files are gone.
  await step('expiry-notices', async () => {
    report.expiryNotices = await sendExpiryNotices(ctx, now);
  });
  await step('disk-space', async () => {
    report.lowSpaceAlert = await checkDiskSpace(ctx, now);
  });

  ctx.logger.info({ ...report }, 'cleanup finished');
  return report;
}

export interface CleanupSchedule {
  stop(): void;
  /** Resolves when the run started at scheduling time has finished (tests await it). */
  initialRun: Promise<void>;
}

/**
 * Runs `runCleanup` once right away (in the background, startup is not delayed) and then on
 * `CLEANUP_CRON` in `TZ`. A run still in progress makes the next trigger skip. An invalid
 * expression throws at once, so a bad `CLEANUP_CRON` stops the startup with a clear message.
 */
export function scheduleCleanup(ctx: AppContext): CleanupSchedule {
  const expression = ctx.config.cleanupCron;
  if (!validate(expression)) {
    throw new Error(`Invalid CLEANUP_CRON expression: "${expression}"`);
  }

  let running = false;
  let stopped = false;
  const run = async (): Promise<void> => {
    if (running || stopped) return;
    running = true;
    try {
      await runCleanup(ctx);
    } catch (error) {
      ctx.logger.error({ err: errorId(error) }, 'cleanup run failed');
    } finally {
      running = false;
    }
  };

  const task = schedule(expression, run, { timezone: ctx.config.timezone, name: 'cleanup' });
  const initialRun = run();
  return {
    initialRun,
    stop() {
      stopped = true;
      void task.destroy();
    },
  };
}
