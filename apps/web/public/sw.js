/* global self, indexedDB */
// Service worker with a single job: Android's Share menu (`share_target` in site.webmanifest) sends
// the files with a POST to /share-target. They are kept in IndexedDB, because the user may have to
// log in first, and the send page takes them. No page, asset or API call goes through here: there
// is no offline copy of the app that could get old.
// Must stay in sync with src/features/upload/shared-files.ts (database, store and key).
const DB_NAME = 'easysend-share';
const STORE = 'files';
const KEY = 'latest';

self.addEventListener('install', (event) => {
  // Browsers that can do it skip this worker for reads, so it never delays a page.
  if (event.addRoutes) {
    event.waitUntil(
      event
        .addRoutes({ condition: { requestMethod: 'get' }, source: 'network' })
        .catch(() => undefined),
    );
  }
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const { method, url } = event.request;
  if (method !== 'POST') return;
  const { origin, pathname } = new URL(url);
  if (origin !== self.location.origin || pathname !== '/share-target') return;
  event.respondWith(receive(event.request));
});

async function receive(request) {
  let result = 'failed';
  try {
    const form = await request.formData();
    const files = form.getAll('files').filter((item) => item instanceof File);
    if (files.length > 0) {
      await keep(files);
      result = 'files';
    }
  } catch {
    // Not enough space on the device, or a file that cannot be read: the send page says so.
  }
  return Response.redirect(`/?shared=${result}`, 303);
}

/** Replaces what an earlier share left behind. */
function keep(files) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const done = (settle) => () => {
        db.close();
        settle(tx.error);
      };
      const tx = db.transaction(STORE, 'readwrite');
      tx.oncomplete = done(resolve);
      tx.onabort = done(reject);
      tx.objectStore(STORE).put(files, KEY);
    };
  });
}
