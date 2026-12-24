import { z } from 'zod';
import { FILENAME_MAX_LENGTH } from '../constants.js';
import {
  byteSizeSchema,
  currentPasswordSchema,
  filePathSchema,
  idSchema,
  unixSecondsSchema,
} from './common.js';
import { maxDownloadsSchema } from './transfers.js';
import { displayNameSchema } from './users.js';

/** Random, long and non-guessable link token. */
export const downloadTokenSchema = z.string().min(20).max(128);

export const downloadTokenParamsSchema = z.object({ token: downloadTokenSchema });
export const downloadFileParamsSchema = z.object({
  token: downloadTokenSchema,
  fileId: idSchema,
});

export const downloadFileSchema = z.object({
  id: idSchema,
  name: z.string().min(1).max(FILENAME_MAX_LENGTH),
  /** Folder inside the transfer ("" for the root). */
  path: filePathSchema,
  sizeBytes: byteSizeSchema,
});
export type DownloadFile = z.infer<typeof downloadFileSchema>;

/**
 * Public view of a transfer. When the link is protected and not yet unlocked only the
 * minimal `locked` variant is returned, without any file information.
 */
export const downloadInfoResponseSchema = z.discriminatedUnion('locked', [
  z.object({
    locked: z.literal(true),
    /** `null`: the link never expires. */
    expiresAt: unixSecondsSchema.nullable(),
  }),
  z.object({
    locked: z.literal(false),
    title: z.string().nullable(),
    message: z.string().nullable(),
    /** The owner's display name; `null` when not set (the client shows the instance name). */
    senderName: displayNameSchema.nullable(),
    files: z.array(downloadFileSchema),
    totalBytes: byteSizeSchema,
    expiresAt: unixSecondsSchema.nullable(),
    downloadCount: z.number().int().nonnegative(),
    maxDownloads: maxDownloadsSchema.nullable(),
  }),
]);
export type DownloadInfoResponse = z.infer<typeof downloadInfoResponseSchema>;

export const unlockRequestSchema = z.object({
  password: currentPasswordSchema,
});
export type UnlockRequest = z.infer<typeof unlockRequestSchema>;

/**
 * Zip download of every file, or of a part of them: `selection` (made by `encodeFileSelection`,
 * wins over the other) holds one bit per file in the order of `downloads.info`; `fileIds` is a
 * comma-separated list of ids, for short lists.
 */
export const zipQuerySchema = z.object({
  selection: z.string().min(1).max(1024).optional(),
  fileIds: z.string().min(1).max(4096).optional(),
});
export type ZipQuery = z.infer<typeof zipQuerySchema>;
