import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildFiles, createVersionCheck } from './new-version';

const page = (entry: string, extra = '') =>
  `<!doctype html><html><head><script src="/theme-init.js"></script>${extra}
   <script type="module" crossorigin src="/assets/${entry}.js"></script>
   <link rel="stylesheet" href="/assets/${entry}.css"></head><body></body></html>`;
const files = (html: string) => buildFiles(new DOMParser().parseFromString(html, 'text/html'));

function serve(html: string, status = 200) {
  const fetchMock = vi.fn(() => Promise.resolve(new Response(html, { status })));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => window.sessionStorage.clear());

describe('createVersionCheck', () => {
  it('reloads once when the server has another build', async () => {
    const reload = vi.fn();
    const check = createVersionCheck(files(page('old')), reload);
    serve(page('new'));
    await check();
    await check();
    expect(reload).toHaveBeenCalledTimes(1);
    serve(page('newer'));
    await check();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('stays on the page with the same build, whatever a proxy adds to it', async () => {
    const reload = vi.fn();
    serve(page('old', '<script src="/cdn-cgi/x.js"></script>'));
    await createVersionCheck(files(page('old')), reload)();
    expect(reload).not.toHaveBeenCalled();
  });

  it('stays on the page when the server does not answer with the site', async () => {
    const reload = vi.fn();
    const check = createVersionCheck(files(page('old')), reload);
    serve('Bad gateway', 502);
    await check();
    serve('<html><body>Hotel Wi-Fi: sign in</body></html>');
    await check();
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
    await check();
    expect(reload).not.toHaveBeenCalled();
  });

  it('asks whether it is safe after the answer', async () => {
    const reload = vi.fn();
    const check = createVersionCheck(files(page('old')), reload);
    serve(page('new'));
    await check(() => false);
    expect(reload).not.toHaveBeenCalled();
    await check(() => true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does nothing in development', async () => {
    const fetchMock = serve(page('new'));
    await createVersionCheck('', vi.fn())();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
