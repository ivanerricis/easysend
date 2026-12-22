import { statfs } from 'node:fs/promises';
import { BYTES_PER_MB } from '@easysend/shared';
import type { AppContext } from '../context.js';

export interface DiskSpaceInfo {
  totalBytes: number;
  /** Space available to unprivileged processes (`bavail`), not the raw free blocks. */
  freeBytes: number;
}

/** Reads the capacity of the filesystem holding `dir`. Injectable so tests can fake a full disk. */
export type DiskSpace = (dir: string) => Promise<DiskSpaceInfo>;

export const statfsDiskSpace: DiskSpace = async (dir) => {
  const stats = await statfs(dir);
  return { totalBytes: stats.blocks * stats.bsize, freeBytes: stats.bavail * stats.bsize };
};

/** Bytes that must stay free: `general.diskReserveMb` setting or the `DEFAULT_DISK_RESERVE_MB` default. */
export function reserveBytes(ctx: Pick<AppContext, 'settings' | 'config'>): number {
  const megabytes = ctx.settings.get('general')?.diskReserveMb ?? ctx.config.defaultDiskReserveMb;
  return megabytes * BYTES_PER_MB;
}

/** Disk space that uploads may use, and how many copies of each file need it. */
export interface UploadRoom {
  /** Free space minus the reserve. */
  availableBytes: number;
  copies: 1 | 2;
}

/**
 * Room for new uploads. With the local driver the encrypted copy is written next to the tus file,
 * so 2 copies must fit in `STORAGE_DIR`. With any other driver the ciphertext leaves the server
 * and only the tus file stays on disk: 1 copy in `TMP_UPLOAD_DIR`.
 */
export async function uploadRoom(
  ctx: Pick<AppContext, 'settings' | 'config' | 'storage' | 'diskSpace'>,
): Promise<UploadRoom> {
  const driver = ctx.storage.current();
  const capacity = driver.kind === 'local' ? await driver.capacity() : null;
  if (capacity) return { availableBytes: capacity.freeBytes - reserveBytes(ctx), copies: 2 };
  const { freeBytes } = await ctx.diskSpace(ctx.config.tmpUploadDir);
  return { availableBytes: freeBytes - reserveBytes(ctx), copies: 1 };
}

/** An unfinished upload and the bytes of it already on disk. */
export interface PendingUpload {
  totalSize: number;
  receivedBytes: number;
}

/**
 * Whether an upload of `size` plaintext bytes fits next to the `pending` ones, which still have
 * to write the rest of their copies.
 */
export function uploadFits(
  room: UploadRoom,
  size: number,
  pending: readonly PendingUpload[] = [],
): boolean {
  const outstanding = pending.reduce(
    (sum, upload) => sum + Math.max(0, room.copies * upload.totalSize - upload.receivedBytes),
    0,
  );
  return room.availableBytes >= room.copies * size + outstanding;
}

/** Directory whose free space the admin storage page shows: the one uploads actually consume. */
export function spaceProbeDir(ctx: Pick<AppContext, 'config' | 'storage'>): string {
  return ctx.storage.currentKind() === 'local' ? ctx.config.storageDir : ctx.config.tmpUploadDir;
}
