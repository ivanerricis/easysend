/* global self */
// Service worker with a single job: Android's Share menu (`share_target` in site.webmanifest) sends
// the files with a POST to /share-target. They are written to the private storage of the site (OPFS),
// because the user may have to log in first, and the send page takes them. No page, asset or API
// call goes through here: there is no offline copy of the app that could get old.
//
// The body is read as a stream and not with `request.formData()`: with a file over 2 GB Chromium
// returns an empty file from there, without any error.
//
// Must stay in sync with src/features/upload/shared-files.ts (folder, index file and lock names).
const FOLDER = 'shared-files';
const INDEX = 'index.json';
const lockName = (id) => `easysend-share-${id}`;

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
  const id = crypto.randomUUID();
  let shared = 'failed';
  try {
    // The lock tells the pages that these files are in use (they delete the forgotten ones).
    await navigator.locks.request(lockName(id), () => store(request, id));
    shared = id;
  } catch {
    // Not enough space on the device, or a file that cannot be read: the send page says so.
  }
  return Response.redirect(`/?shared=${shared}`, 303);
}

/** Writes the files to `<FOLDER>/<id>/0, 1, …`, then the index with their names. */
async function store(request, id) {
  const root = await navigator.storage.getDirectory();
  const all = await root.getDirectoryHandle(FOLDER, { create: true });
  const folder = await all.getDirectoryHandle(id, { create: true });
  const create = async (name) =>
    (await folder.getFileHandle(name, { create: true })).createWritable();
  try {
    const files = [];
    await readParts(request, async (part) => {
      if (part.field !== 'files' || !part.name) return null;
      files.push({ name: part.name, type: part.type });
      return create(String(files.length - 1));
    });
    if (files.length === 0) throw new Error('No files');
    const index = await create(INDEX);
    await index.write(JSON.stringify(files));
    await index.close();
  } catch (error) {
    await all.removeEntry(id, { recursive: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Reads a multipart body in constant memory. `open` gets the field, file name and type of each part
 * and returns where to write it (a `WritableStream` of a file), or null to skip it. Throws when the
 * body ends early.
 */
async function readParts(request, open) {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(request.headers.get('content-type'));
  if (!boundary) throw new Error('Not a multipart body');
  const encoder = new TextEncoder();
  const delimiter = encoder.encode(`\r\n--${boundary[1] ?? boundary[2]}`);
  const headersEnd = encoder.encode('\r\n\r\n');
  const reader = request.body.getReader();
  // The first delimiter has no line break before it.
  let buffer = encoder.encode('\r\n');

  const readMore = async () => {
    const { done, value } = await reader.read();
    if (done) throw new Error('The body ended early');
    const joined = new Uint8Array(buffer.length + value.length);
    joined.set(buffer);
    joined.set(value, buffer.length);
    buffer = joined;
  };
  /** Passes on everything up to `mark` and moves past it. */
  const readUntil = async (mark, write) => {
    for (;;) {
      const at = indexOf(buffer, mark);
      // Without a match, the end of the buffer may still be the start of the mark.
      const ready = at === -1 ? buffer.length - mark.length + 1 : at;
      if (ready > 0) await write(buffer.subarray(0, ready));
      if (at !== -1) {
        buffer = buffer.subarray(at + mark.length);
        return;
      }
      if (ready > 0) buffer = buffer.subarray(ready);
      await readMore();
    }
  };
  const skip = () => undefined;

  await readUntil(delimiter, skip);
  for (;;) {
    while (buffer.length < 2) await readMore();
    if (buffer[0] === 0x2d && buffer[1] === 0x2d) return; // "--" after the last delimiter
    const decoder = new TextDecoder();
    let headers = '';
    await readUntil(headersEnd, (bytes) => {
      headers += decoder.decode(bytes, { stream: true });
    });
    const target = await open(describe(headers));
    try {
      await readUntil(delimiter, target ? (bytes) => target.write(bytes) : skip);
    } catch (error) {
      await target?.abort().catch(() => undefined);
      throw error;
    }
    await target?.close();
  }
}

function describe(headers) {
  // Browsers escape only these three characters in a file name.
  const unescape = (text) =>
    text?.replace(/%22|%0D|%0A/gi, (code) => String.fromCharCode(parseInt(code.slice(1), 16)));
  return {
    field: unescape(/[; ]name="([^"]*)"/i.exec(headers)?.[1]),
    name: unescape(/filename="([^"]*)"/i.exec(headers)?.[1]),
    type: /^content-type: *(.+?) *$/im.exec(headers)?.[1] ?? '',
  };
}

function indexOf(bytes, mark) {
  const last = bytes.length - mark.length;
  for (let at = bytes.indexOf(mark[0]); at !== -1 && at <= last;) {
    let same = 1;
    while (same < mark.length && bytes[at + same] === mark[same]) same += 1;
    if (same === mark.length) return at;
    at = bytes.indexOf(mark[0], at + 1);
  }
  return -1;
}
