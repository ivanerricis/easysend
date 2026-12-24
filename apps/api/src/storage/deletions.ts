import { and, eq } from 'drizzle-orm';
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

/**
 * Deletes encrypted objects through their drivers, after the database rows are gone. A delete
 * that fails (or a driver that cannot be built, e.g. S3 unreachable) goes into the
 * `storage_deletions` queue, which the cleanup job retries; nothing here throws. Returns how many
 * objects could not be deleted right away.
 */
export async function deleteStoredObjects(
  ctx: Pick<AppContext, 'db' | 'storage' | 'clock' | 'logger'>,
  refs: readonly StoredObjectRef[],
): Promise<number> {
  let failures = 0;
  for (const ref of refs) {
    if (!isStorageName(ref.name)) continue;
    let ok: boolean;
    try {
      ok = await ctx.storage.forFile(ref.storage).delete(ref.name);
    } catch {
      ok = false;
    }
    if (!ok) {
      failures += 1;
      try {
        enqueueDeletion(ctx.db, ref, nowSeconds(ctx.clock));
      } catch {
        ctx.logger.warn({ storage: ref.storage }, 'unable to queue a storage deletion');
      }
    }
  }
  return failures;
}
