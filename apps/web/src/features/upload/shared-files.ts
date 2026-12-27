/**
 * Files shared to the installed app from Android's Share menu. `public/sw.js` receives them, keeps
 * them in IndexedDB and opens the send page with `?shared=files` (or `?shared=failed`).
 * Must stay in sync with `public/sw.js` (database, store and key).
 */
const DB_NAME = 'easysend-share';
const STORE = 'files';
const KEY = 'latest';

/** Query parameter of the send page after a share. */
export const SHARED_PARAM = 'shared';

/** Reads the shared files and removes them. The `File`s stay usable while the page is open. */
function readAndRemove(): Promise<File[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error ?? new Error('IndexedDB not available'));
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const read = store.get(KEY);
      store.delete(KEY);
      tx.oncomplete = () => {
        db.close();
        const value: unknown = read.result;
        resolve(Array.isArray(value) ? value.filter((item) => item instanceof File) : []);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error ?? new Error('Transaction aborted'));
      };
    };
  });
}

/** The files of the last share, once: empty when there are none or they cannot be read. */
export async function takeSharedFiles(): Promise<File[]> {
  try {
    return await readAndRemove();
  } catch {
    return [];
  }
}

/** Drops files that were shared and never used (e.g. the user did not log in). */
export async function clearSharedFiles(): Promise<void> {
  await takeSharedFiles();
}

/** Production only: Vite's dev server has nothing to share to. */
export function registerShareWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  // Without it the app works the same, it only cannot receive files from the Share menu.
  navigator.serviceWorker.register('/sw.js').catch(() => undefined);
}
