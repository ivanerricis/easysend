import { and, eq, lte } from 'drizzle-orm';
import type { StorageDriverKind } from '@easysend/shared';
import { nowSeconds } from '../clock.js';
import type { AppContext } from '../context.js';
import type { Db } from '../db/client.js';
import { storageDeletions, transferFiles } from '../db/schema/index.js';
import { isStorageName } from './paths.js';
import { StorageObjectNotFoundError, type StorageDriver, type StorageReader } from './types.js';

/** An object being written is reserved for this long before the cleanup may treat it as abandoned. */
export const RESERVATION_SECONDS = 24 * 3600;

/** After this many failures a deletion is retried once a day instead of at every run. */
export const MAX_DELETION_ATTEMPTS = 10;

/** An encrypted object: which driver holds it and its name (`transfer_files.storage_name`). */
export interface StoredObjectRef {
  storage: StorageDriverKind;
  name: string;
}

/** Queues an object for deletion, not before `deleteAfter` (Unix seconds). */
export function enqueueDeletion(
  db: Pick<Db, 'insert'>,
  ref: StoredObjectRef,
  now: number,
  deleteAfter: number = now,
): void {
  db.insert(storageDeletions)
    .values({ storage: ref.storage, name: ref.name, deleteAfter, createdAt: now })
    .run();
}

/**
 * Announces that `ref` is about to be written (or reused) and has no file row yet. It is a queued
 * deletion far in the future: if the process dies before `releaseObject`, the cleanup removes the
 * leftover, which is the only way an unrecorded object on S3 is ever found again (the orphan
 * sweep never deletes there). It also replaces, and so defers, a deletion already queued.
 */
export function reserveObject(db: Db, ref: StoredObjectRef, now: number): void {
  db.transaction((tx) => {
    releaseObject(tx, ref);
    enqueueDeletion(tx, ref, now, now + RESERVATION_SECONDS);
  });
}

/** Drops every queued deletion of `ref`: call it in the transaction that makes a row point to it. */
export function releaseObject(db: Pick<Db, 'delete'>, ref: StoredObjectRef): void {
  db.delete(storageDeletions)
    .where(and(eq(storageDeletions.storage, ref.storage), eq(storageDeletions.name, ref.name)))
    .run();
}

/** Where the file with this object name lives now, undefined when no file uses the name. */
export function liveObject(
  db: Pick<Db, 'select'>,
  name: string,
): { storage: StorageDriverKind; storedSize: number } | undefined {
  return db
    .select({ storage: transferFiles.storage, storedSize: transferFiles.storedSizeBytes })
    .from(transferFiles)
    .where(eq(transferFiles.storageName, name))
    .get();
}

/** Size of an object on a driver, or null when it does not exist. */
export async function sizeOnDriver(driver: StorageDriver, name: string): Promise<number | null> {
  let reader: StorageReader;
  try {
    reader = await driver.openReader(name);
  } catch (error) {
    if (error instanceof StorageObjectNotFoundError) return null;
    throw error;
  }
  try {
    return reader.size;
  } finally {
    await reader.close();
  }
}

/** Deletions sent at the same time: S3 needs a request per object. */
const DELETION_CONCURRENCY = 8;

/** After this many failures in a row a storage is considered down and the rest is left queued. */
const MAX_CONSECUTIVE_FAILURES = 5;

/** A request waits this long for its deletions, then answers while they go on. */
const DELETION_WAIT_MS = 10_000;

/**
 * Runs `remove` on every item, a few at a time. When a storage fails several times in a row its
 * remaining items are not tried: they are returned.
 */
export async function runDeletions<T extends { storage: StorageDriverKind }>(
  items: readonly T[],
  remove: (item: T) => Promise<boolean>,
): Promise<T[]> {
  const failuresInARow = new Map<StorageDriverKind, number>();
  const queue = items.values();
  const skipped: T[] = [];
  const lane = async (): Promise<void> => {
    for (const item of queue) {
      if ((failuresInARow.get(item.storage) ?? 0) >= MAX_CONSECUTIVE_FAILURES) {
        skipped.push(item);
        continue;
      }
      const ok = await remove(item);
      failuresInARow.set(item.storage, ok ? 0 : (failuresInARow.get(item.storage) ?? 0) + 1);
    }
  };
  await Promise.all(Array.from({ length: DELETION_CONCURRENCY }, lane));
  return skipped;
}

/** Leaves `ref` to the cleanup job, unless a deletion already due is queued. */
function ensureQueued(db: Db, ref: StoredObjectRef, now: number): void {
  const due = db
    .select({ id: storageDeletions.id })
    .from(storageDeletions)
    .where(
      and(
        eq(storageDeletions.storage, ref.storage),
        eq(storageDeletions.name, ref.name),
        lte(storageDeletions.deleteAfter, now),
      ),
    )
    .get();
  if (!due) enqueueDeletion(db, ref, now);
}

/**
 * Deletes encrypted objects through their drivers, after the database rows are gone. Callers that
 * remove many rows queue the objects (`enqueueDeletion`) in the same transaction, so a crash in
 * between loses none; here a success takes them off the queue, and whatever fails or is not tried
 * stays there for the cleanup job. Nothing throws. Waits `waitMs` at most and goes on in the
 * background; returns how many objects are not deleted yet.
 */
export async function deleteStoredObjects(
  ctx: Pick<AppContext, 'db' | 'storage' | 'clock' | 'logger'>,
  refs: readonly StoredObjectRef[],
  waitMs: number = DELETION_WAIT_MS,
): Promise<number> {
  const objects = refs.filter((ref) => isStorageName(ref.name));
  if (objects.length === 0) return 0;
  let left = objects.length;

  const remove = async (ref: StoredObjectRef): Promise<boolean> => {
    let ok: boolean;
    try {
      ok = await ctx.storage.forFile(ref.storage).delete(ref.name);
    } catch {
      ok = false;
    }
    try {
      if (ok) releaseObject(ctx.db, ref);
      else ensureQueued(ctx.db, ref, nowSeconds(ctx.clock));
    } catch {
      ctx.logger.warn({ storage: ref.storage }, 'unable to update the queue of storage deletions');
    }
    if (ok) left -= 1;
    return ok;
  };

  const work = runDeletions(objects, remove).then((skipped) => {
    if (skipped.length > 0) {
      ctx.logger.warn(
        { objects: skipped.length },
        'storage not answering: deletions left to the cleanup',
      );
    }
  });
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, waitMs);
  });
  await Promise.race([work, limit]);
  clearTimeout(timer);
  return left;
}
