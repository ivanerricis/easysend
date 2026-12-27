/**
 * Files shared to the installed app from Android's Share menu. `public/sw.js` writes them to the
 * private storage of the site, one folder per share, and opens the send page with `?shared=<id>`
 * (or `?shared=failed`). They are read from there while they upload, so the page that uses them
 * holds a lock; folders without one are leftovers and are deleted.
 * Must stay in sync with `public/sw.js` (folder, index file and lock names).
 */
import { z } from 'zod';

const FOLDER = 'shared-files';
const INDEX = 'index.json';
const lockName = (id: string) => `easysend-share-${id}`;

const indexSchema = z.array(z.object({ name: z.string(), type: z.string() }));

/** Query parameter of the send page after a share. */
export const SHARED_PARAM = 'shared';

export interface SharedFiles {
  files: File[];
  /** Deletes the copies: the files cannot be read any more. */
  discard: () => void;
}

async function openFolder(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(FOLDER);
}

/** Holds the lock of a share until the returned function is called (or the page goes away). */
function hold(id: string): Promise<() => void> {
  return new Promise((resolve, reject) => {
    navigator.locks
      .request(lockName(id), () => new Promise<void>((release) => resolve(release)))
      .catch(reject);
  });
}

/** The files of the share `id`, or null when they are not there. */
export async function takeSharedFiles(id: string): Promise<SharedFiles | null> {
  try {
    const shares = await openFolder();
    const folder = await shares.getDirectoryHandle(id);
    const release = await hold(id);
    const read = async (name: string) => (await folder.getFileHandle(name)).getFile();
    const index = indexSchema.parse(JSON.parse(await (await read(INDEX)).text()));
    const files = await Promise.all(
      // Only the name changes: the new `File` refers to the same data.
      index.map(async ({ name, type }, at) => new File([await read(String(at))], name, { type })),
    );
    return {
      files,
      discard: () => {
        void shares
          .removeEntry(id, { recursive: true })
          .catch(() => undefined)
          .finally(release);
      },
    };
  } catch {
    return null;
  }
}

/** Deletes the shared files that no page uses, e.g. after the app was closed or nobody logged in. */
export async function clearSharedFiles(): Promise<void> {
  try {
    const shares = await openFolder();
    for await (const id of shares.keys()) {
      await navigator.locks.request(lockName(id), { ifAvailable: true }, async (lock) => {
        if (lock) await shares.removeEntry(id, { recursive: true });
      });
    }
  } catch {
    // Nothing was ever shared, or the browser has no such storage.
  }
}

/** Production only: Vite's dev server has nothing to share to. */
export function registerShareWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  // Without it the app works the same, it only cannot receive files from the Share menu.
  navigator.serviceWorker.register('/sw.js').catch(() => undefined);
}
