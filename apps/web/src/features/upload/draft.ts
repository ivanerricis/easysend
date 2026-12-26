import {
  expiryKeySchema,
  sanitizeFileName,
  sanitizePathSegments,
  transferModeSchema,
} from '@easysend/shared';
import { z } from 'zod';
import type { PickedFile } from './types';
import { readStorage, removeStorage, storageKeys, writeStorage } from '@/lib/storage';

/** Browser storage key of the interrupted-upload draft. */
export const DRAFT_STORAGE_KEY = 'easysend-draft';
/** Drafts sent through a request link: this prefix, then the token of the link. */
export const SUBMISSION_DRAFT_PREFIX = 'easysend-submission-';
/** Where tus-js-client keeps the upload URLs, followed by our fingerprint (`uploadFingerprint`). */
const TUS_KEY_PREFIX = 'tus::easysend-';

/** Drafts stored before folders existed have no path: they mean the root. */
export const draftFileSchema = z.object({
  name: z.string(),
  size: z.number(),
  lastModified: z.number(),
  path: z.string().default(''),
});

const draftSchema = z.object({
  /** Whose draft it is: on a shared computer nobody else may see it. */
  userId: z.string().min(1),
  transferId: z.string().min(1),
  /** Form values without the password (never stored). */
  values: z.object({
    mode: transferModeSchema,
    title: z.string(),
    message: z.string(),
    recipients: z.array(z.string()),
    expiresIn: expiryKeySchema,
    maxDownloads: z.string(),
  }),
  files: z.array(draftFileSchema),
  createdAt: z.number(),
});

export type DraftRecord = z.infer<typeof draftSchema>;
export type DraftFile = DraftRecord['files'][number];

/** The interrupted draft of `userId`. One that belongs to someone else (or to nobody) is removed. */
export function loadDraft(userId: string): DraftRecord | null {
  const raw = readStorage(DRAFT_STORAGE_KEY);
  if (!raw || !userId) return null;
  try {
    const parsed = draftSchema.safeParse(JSON.parse(raw));
    if (parsed.success && parsed.data.userId === userId) return parsed.data;
  } catch {
    // Not a draft: removed below.
  }
  clearDraft();
  return null;
}

export function saveDraft(draft: DraftRecord): void {
  writeStorage(DRAFT_STORAGE_KEY, JSON.stringify(draft));
}

export function clearDraft(): void {
  removeStorage(DRAFT_STORAGE_KEY);
}

/**
 * Logout: removes the draft and what tus stores to resume its uploads (keys with file names).
 * The uploads sent through a request link stay: they do not belong to the account.
 */
export function forgetUploads(): void {
  clearDraft();
  const keys = storageKeys();
  const guestTransfers = keys
    .filter((key) => key.startsWith(SUBMISSION_DRAFT_PREFIX))
    .map((key) => /"transferId":"([^"]+)"/.exec(readStorage(key) ?? '')?.[1])
    .filter((id) => id !== undefined);
  for (const key of keys) {
    if (!key.startsWith(TUS_KEY_PREFIX)) continue;
    if (!guestTransfers.some((id) => key.startsWith(`${TUS_KEY_PREFIX}${id}-`))) removeStorage(key);
  }
}

export interface FileRef {
  name: string;
  size: number;
  /** Folder inside the transfer (missing means the root). */
  path?: string | undefined;
}

const sameFile = (a: FileRef, b: FileRef) =>
  a.name === b.name && a.size === b.size && (a.path ?? '') === (b.path ?? '');

/** The file as the server stores it: it cleans names and folders, e.g. `a:b.txt` becomes `a_b.txt`. */
const asStored = (file: FileRef): FileRef => ({
  name: sanitizeFileName(file.name),
  size: file.size,
  path: sanitizePathSegments(file.path ?? '')?.join('/') ?? file.path,
});

/**
 * Splits the files of a draft into the ones the server already holds (matched by path, name and
 * size, each server file used once) and the ones still to send.
 */
export function splitDraftFiles<T extends FileRef>(
  draftFiles: T[],
  serverFiles: FileRef[],
): { item: T; done: boolean }[] {
  const pool = [...serverFiles];
  return draftFiles.map((item) => {
    const at = pool.findIndex((f) => sameFile(f, asStored(item)));
    if (at === -1) return { item, done: false };
    pool.splice(at, 1);
    return { item, done: true };
  });
}

/** Finds, for every wanted file, a picked file with the same path, name and size (used once). */
export function matchPickedFiles(
  wanted: FileRef[],
  picked: PickedFile[],
): { matches: (PickedFile | null)[]; missing: FileRef[] } {
  const pool = [...picked];
  const matches = wanted.map((ref) => {
    const at = pool.findIndex((p) =>
      sameFile(asStored({ name: p.file.name, size: p.file.size, path: p.path }), asStored(ref)),
    );
    if (at === -1) return null;
    return pool.splice(at, 1)[0] ?? null;
  });
  return { matches, missing: wanted.filter((_, index) => matches[index] === null) };
}
