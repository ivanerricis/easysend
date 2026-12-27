import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

interface Part {
  field?: string;
  name?: string;
  type: string;
}
type ReadParts = (
  request: { headers: Headers; body: ReadableStream<Uint8Array> },
  open: (part: Part) => Promise<unknown>,
) => Promise<void>;

/** The parser of `public/sw.js`, which is a plain script: nothing in it can be imported. */
function loadParser(): ReadParts {
  const source = readFileSync(join(import.meta.dirname, '../../../public/sw.js'), 'utf8');
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- our own file, in a test
  const load = new Function('self', `${source}; return readParts;`) as (self: unknown) => ReadParts;
  return load({ addEventListener: () => undefined });
}

const BOUNDARY = '----WebKitFormBoundaryAbC';

function request(body: string, chunk: number) {
  const bytes = new TextEncoder().encode(body);
  let at = 0;
  return {
    headers: new Headers({ 'content-type': `multipart/form-data; boundary=${BOUNDARY}` }),
    body: new ReadableStream<Uint8Array>({
      pull(controller) {
        if (at >= bytes.length) return controller.close();
        controller.enqueue(bytes.slice(at, at + chunk));
        at += chunk;
      },
    }),
  };
}

async function parse(body: string, chunk: number) {
  const files: { part: Part; bytes: number[]; closed: boolean }[] = [];
  await loadParser()(request(body, chunk), (part) => {
    if (part.field !== 'files') return Promise.resolve(null);
    const file = { part, bytes: [] as number[], closed: false };
    files.push(file);
    return Promise.resolve({
      write: (data: Uint8Array) => void file.bytes.push(...data),
      close: () => void (file.closed = true),
      abort: () => Promise.resolve(),
    });
  });
  return files.map(({ part, bytes, closed }) => ({
    ...part,
    closed,
    text: new TextDecoder().decode(new Uint8Array(bytes)),
  }));
}

const part = (disposition: string, content: string, type = 'text/plain') =>
  `--${BOUNDARY}\r\nContent-Disposition: form-data; ${disposition}\r\nContent-Type: ${type}\r\n\r\n${content}\r\n`;
/** Looks like a delimiter at every step, and is not one. */
const TRICKY = `\r\n--\r\r\n\r\n--${BOUNDARY.slice(0, -1)}\r\n\r\nè\r`;
const BODY =
  part('name="title"', 'ignored') +
  part('name="files"; filename="foto è %22x%22.jpg"', TRICKY, 'image/jpeg') +
  part('name="files"; filename="empty.bin"', '') +
  `--${BOUNDARY}--\r\n`;

describe('multipart reader of the service worker', () => {
  it.each([1, 2, 7, 64, 10_000])('reads every file with chunks of %i bytes', async (chunk) => {
    expect(await parse(BODY, chunk)).toEqual([
      { field: 'files', name: 'foto è "x".jpg', type: 'image/jpeg', closed: true, text: TRICKY },
      { field: 'files', name: 'empty.bin', type: 'text/plain', closed: true, text: '' },
    ]);
  });

  it('refuses a body that ends early instead of keeping half a file', async () => {
    await expect(parse(BODY.slice(0, -40), 64)).rejects.toThrow('ended early');
  });
});
